// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';
import { networkOf } from '../../../src/lib/dataset';
import type { FrameField, WorkerScope } from '../../../src/pages/capture/analyzer_types';
import { analyzerWorker } from '../../../src/pages/capture/analyzer_worker';
import {
  FILTER_EXAMPLES,
  QUICK_FILTERS,
  type QuickFilter,
} from '../../../src/pages/capture/filters';
import { keyFiles, type NetworkKey } from '../../../src/pages/capture/keys';
import { CAPTURE_LIST, captureFile, join, type RealAnalyzer, startReal } from './real_analyzer';

const { thread, zigbee } = CAPTURE_LIST;
const threadFile = captureFile('thread');
const zigbeeFile = captureFile('zigbee');
const crashFile = captureFile('crash');
const WRONG = 'ab'.repeat(16);

const key = (kind: 'thread' | 'zigbee', hex: string): NetworkKey => ({
  id: `${kind}:${hex}`,
  kind,
  name: 'test',
  hex,
  remembered: false,
});
const FILES = keyFiles(WRONG, [
  key('thread', thread.keys[0] as string),
  // The capture has a join, which hands over the right one.
  key('zigbee', WRONG),
]);
const PREFIX = networkOf(thread.dataset)?.meshLocalPrefix ?? null;
// The worker as the frame gets it: its source text, evaluated where nothing of this module exists.
const fromText = new Function(`return (${analyzerWorker.toString()})`)() as (
  scope: WorkerScope,
) => void;

const expression = (id: QuickFilter) => QUICK_FILTERS.find((f) => f.id === id)?.expression ?? '';
const NOT_DECRYPTED = expression('not_decrypted');
/** The numbers of the listed frames that fit. */
const listed = (list: typeof thread, fits: (kind: string, readable: boolean) => boolean) =>
  list.frames.flatMap((f, i) => (fits(f.kind, f.readable) ? [i + 1] : []));
const numbers = async (a: RealAnalyzer, filter: string) =>
  (await a.rows(filter)).rows.map((r) => r.number);
const flat = (fields: FrameField[]): FrameField[] =>
  fields.flatMap((f) => [f, ...flat(f.children)]);

let withKeys: RealAnalyzer;
let withoutKeys: RealAnalyzer;
beforeAll(async () => {
  [withKeys, withoutKeys] = await Promise.all([
    startReal(fromText, FILES, PREFIX),
    startReal(analyzerWorker, {}),
  ]);
});

describe('analyzer_worker', () => {
  describe('start', () => {
    describe('On a Thread key after a wrong one, and a wrong Zigbee key', () => {
      it('decodes the encrypted frames of both captures', async () => {
        await withKeys.replace(threadFile.bytes);
        expect(await numbers(withKeys, 'icmpv6')).toEqual(
          // Of the split ping (10 to 14) the last piece shows the whole.
          listed(thread, (k, ok) => ok && /^(ping|data-2015)/.test(k)).filter(
            (n) => n < 10 || n > 13,
          ),
        );
        await withKeys.replace(zigbeeFile.bytes);
        expect(await numbers(withKeys, 'zbee_zcl_general.onoff.cmd.srv_rx.id')).toEqual(
          listed(zigbee, (k) => k === 'on-off'),
        );
      });
    });

    describe('On the Zigbee network key alone', () => {
      it('decodes a join too, which is encrypted with the key all networks join with', async () => {
        const a = await startReal(
          analyzerWorker,
          keyFiles(null, [key('zigbee', zigbee.keys[0] ?? '')]),
        );
        await a.replace(zigbeeFile.bytes);
        expect(await numbers(a, NOT_DECRYPTED)).toEqual(listed(zigbee, (_, ok) => !ok));
      });

      it('decodes a capture that began after the join, but for what has a key of its own', async () => {
        const a = await startReal(
          analyzerWorker,
          keyFiles(null, [key('zigbee', zigbee.keys[0] ?? '')]),
        );
        const before = zigbee.split - 1;
        await a.replace(join(zigbeeFile.header, ...zigbeeFile.records.slice(before)));
        expect((await numbers(a, NOT_DECRYPTED)).map((n) => n + before)).toEqual(
          listed(zigbee, (k) => k === 'aps-secured'),
        );
      });
    });

    describe("On the function's text evaluated on its own", () => {
      it('starts, so it depends on nothing outside itself', () => {
        expect(withKeys.version).toMatch(/^\d+\.\d+/);
      });
    });
  });

  describe('replace', () => {
    describe('On a file with a header and no frame', () => {
      it('gives 0', async () => {
        expect(await withKeys.replace(threadFile.header)).toBe(0);
      });

      it('has no rows for any valid filter', async () => {
        await withKeys.replace(threadFile.header);
        for (const filter of ['', 'coap', NOT_DECRYPTED])
          expect(await withKeys.rows(filter, 'end')).toEqual({ matched: 0, from: 0, rows: [] });
      });
    });
  });

  describe('append', () => {
    describe('On the second half of a capture after the first', () => {
      const cut = thread.split - 1;

      it('gives the number of frames in the file now', async () => {
        const { header, records } = threadFile;
        expect(await withKeys.replace(join(header, ...records.slice(0, cut)))).toBe(cut);
        expect(await withKeys.append(join(...records.slice(cut)))).toBe(records.length);
      });

      it('gives the same rows as the whole file', async () => {
        const { header, records } = threadFile;
        await withKeys.replace(threadFile.bytes);
        const whole = await withKeys.rows('');
        await withKeys.replace(join(header, ...records.slice(0, cut)));
        await withKeys.append(join(...records.slice(cut)));
        expect(await withKeys.rows('')).toEqual(whole);
      });
    });
  });

  describe('rows', () => {
    describe('On each quick filter', () => {
      const KINDS: Record<Exclude<QuickFilter, 'not_decrypted'>, RegExp> = {
        hide_acks: /^(ack|enhanced-ack.*)$/,
        hide_beacons: /^beacon/,
        thread_control: /^(mle-.*|coap-management)$/,
        coap: /^coap/,
        dns: /^(dns|srp)$/,
      };

      it.each(Object.entries(KINDS))('%s matches exactly the listed frames', async (id, kinds) => {
        await withKeys.replace(threadFile.bytes);
        // The first piece of a split packet is only a piece; its last one shows the message.
        const pieces = [4, 10, 11, 12, 13];
        expect(await numbers(withKeys, expression(id as QuickFilter))).toEqual(
          listed(thread, (k) => kinds.test(k)).filter((n) => !pieces.includes(n)),
        );
        await withKeys.replace(zigbeeFile.bytes);
        expect(await numbers(withKeys, expression(id as QuickFilter))).toEqual(
          listed(zigbee, (k) => kinds.test(k)),
        );
      });
    });

    describe('On "Not decrypted" with the keys', () => {
      it('matches only the frames listed as not readable', async () => {
        await withKeys.replace(threadFile.bytes);
        expect(await numbers(withKeys, NOT_DECRYPTED)).toEqual(listed(thread, (_, ok) => !ok));
        await withKeys.replace(zigbeeFile.bytes);
        expect(await numbers(withKeys, NOT_DECRYPTED)).toEqual(listed(zigbee, (_, ok) => !ok));
      });
    });

    describe('On frames of any kind', () => {
      it('marks as encrypted exactly those that "Not decrypted" shows', async () => {
        for (const a of [withKeys, withoutKeys])
          for (const { bytes } of [threadFile, zigbeeFile]) {
            await a.replace(bytes);
            const { rows } = await a.rows('');
            expect(rows.filter((r) => r.encrypted).map((r) => r.number)).toEqual(
              await numbers(a, NOT_DECRYPTED),
            );
          }
      });
    });

    describe('On "Not decrypted" without the keys', () => {
      it('matches every encrypted frame', async () => {
        const plain = /^(ack|enhanced-ack.*|beacon.*)$/;
        await withoutKeys.replace(threadFile.bytes);
        // Frame 4 is the first piece of an MLE message: nothing in it says that the message is encrypted.
        expect(await numbers(withoutKeys, NOT_DECRYPTED)).toEqual(
          listed(thread, (k) => !plain.test(k)).filter((n) => n !== 4),
        );
        await withoutKeys.replace(zigbeeFile.bytes);
        expect(await numbers(withoutKeys, NOT_DECRYPTED)).toEqual(
          listed(zigbee, (k) => !plain.test(k)),
        );
      });
    });

    describe('On rows from "end"', () => {
      it('gives the last matching rows and where they start', async () => {
        await withKeys.replace(threadFile.bytes);
        const all = await withKeys.rows('icmpv6');
        const end = await withKeys.rows('icmpv6', 'end', 3);
        expect(end.matched).toBe(all.matched);
        expect(end.from).toBe(all.matched - 3);
        expect(end.rows).toEqual(all.rows.slice(-3));
      });
    });

    describe('On a count of 0', () => {
      it('gives the matches and no rows', async () => {
        await withKeys.replace(threadFile.bytes);
        expect(await withKeys.rows('', 0, 0)).toEqual({
          matched: thread.frames.length,
          from: 0,
          rows: [],
        });
      });
    });

    describe('On a Thread frame', () => {
      it('has the RSSI of the capture', async () => {
        await withKeys.replace(threadFile.bytes);
        expect((await withKeys.rows('')).rows.map((r) => r.rssi)).toEqual(
          thread.frames.map((f) => `${f.rssi} dBm`),
        );
      });

      it("shows mesh-local addresses with the board's prefix", async () => {
        await withKeys.replace(threadFile.bytes);
        expect((await withKeys.rows('frame.number == 6')).rows).toEqual([
          {
            number: 6,
            source: 'fd11:2233:4455::ff:fe00:400',
            destination: 'fd11:2233:4455::ff:fe00:800',
            protocol: 'ICMPv6',
            rssi: '-48 dBm',
            info: expect.stringContaining('Echo (ping) request'),
            encrypted: false,
          },
        ]);
      });
    });

    describe('On an SRP update', () => {
      it('is shown as DNS', async () => {
        await withKeys.replace(threadFile.bytes);
        const number = listed(thread, (k) => k === 'srp')[0];
        const { rows } = await withKeys.rows(`frame.number == ${number}`);
        expect(rows[0]?.protocol).toBe('DNS');
        expect(rows[0]?.info).toContain('Dynamic update');
      });
    });
  });

  describe('origins', () => {
    const cut = thread.split - 1;

    describe('On the first half of the Thread capture', () => {
      it('names the frames that taught the sender addresses, with both pieces of the split one', async () => {
        await withKeys.replace(threadFile.bytes);
        const origins = await withKeys.origins(cut);
        expect(origins).toEqual([...origins].sort((a, b) => a - b));
        expect(origins).toEqual([1, 2, 4, 5]);
      });
    });

    describe('On a Zigbee join', () => {
      it('names the Transport Key frames', async () => {
        await withKeys.replace(zigbeeFile.bytes);
        expect(await withKeys.origins(zigbee.split - 1)).toEqual(
          expect.arrayContaining(listed(zigbee, (k) => k === 'transport-key')),
        );
      });
    });

    describe('On a limit before all of them', () => {
      it('names none after it', async () => {
        await withKeys.replace(threadFile.bytes);
        expect(await withKeys.origins(1)).toEqual([1]);
      });
    });

    describe('On many calls on a large file', () => {
      // Lists that are not freed show from this size and the 9th call on: before, they fit into the memory it starts
      // with. The time limit is for a busy computer.
      it("does not make the analyzer's memory grow", { timeout: 120_000 }, async () => {
        const { header, records } = threadFile;
        const many = Array.from({ length: 300 }, () => records).flat();
        await withKeys.replace(join(header, ...many));
        const before = withKeys.memory();
        expect(before).toBeGreaterThan(0);
        for (let i = 0; i < 10; i++) await withKeys.origins(cut);
        expect(withKeys.memory()).toBe(before);
      });
    });

    describe.each([
      ['Thread', threadFile, thread],
      ['Zigbee', zigbeeFile, zigbee],
    ] as const)('On the second half of the %s capture', (_, file, list) => {
      const first = list.split - 1;
      /** The unread frames under their numbers in the whole capture, with `kept` in front of the second half. */
      async function unread(kept: number[]) {
        const front = kept.map((n) => file.records[n - 1] as Uint8Array);
        await withKeys.replace(join(file.header, ...front, ...file.records.slice(first)));
        const found = await numbers(withKeys, NOT_DECRYPTED);
        return found.filter((n) => n > kept.length).map((n) => n - kept.length + first);
      }

      it('behind those frames, leaves nothing unread that the whole capture can read', async () => {
        await withKeys.replace(file.bytes);
        expect(await unread(await withKeys.origins(first))).toEqual(
          listed(list, (_k, ok) => !ok).filter((n) => n > first),
        );
      });

      it('alone, leaves some unread', async () => {
        expect((await unread([])).length).toBeGreaterThan(5);
      });
    });
  });

  describe('frame', () => {
    describe('On an encrypted frame that could be read', () => {
      it('gives every byte view with its name, raw first', async () => {
        await withKeys.replace(threadFile.bytes);
        const { number, views } = await withKeys.frame(8);
        expect(number).toBe(8);
        expect(views.map((v) => v.name.replace(/ \(.*/, ''))).toEqual([
          'Packet',
          'IEEE 802.15.4 Data',
          'Decrypted IEEE 802.15.4 payload',
          'Decompressed 6LoWPAN IPHC',
        ]);
        expect(views[0]?.bytes).toEqual(threadFile.records[7]?.slice(16));
      });

      it('tells for each field its view and position, inside that view', async () => {
        await withKeys.replace(threadFile.bytes);
        const { views, fields } = await withKeys.frame(8);
        for (const f of flat(fields)) {
          expect(f.view, f.label).toBeLessThan(views.length);
          expect(f.start + f.length, f.label).toBeLessThanOrEqual(
            views[f.view]?.bytes.length as number,
          );
        }
        const type = flat(fields).find((f) => f.label.startsWith('Type: Echo (ping) reply'));
        expect(type).toMatchObject({ view: 3, start: 40, length: 1 });
        expect(views[3]?.bytes[40]).toBe(129);
      });
    });

    describe('On views of keys that did not fit', () => {
      it.each([
        ['Thread', threadFile, thread],
        ['Zigbee', zigbeeFile, zigbee],
      ] as const)('leaves them out of every %s frame', async (_, file, list) => {
        await withKeys.replace(file.bytes);
        for (let n = 1; n <= list.frames.length; n++) {
          const { views, fields } = await withKeys.frame(n);
          const used = new Set(flat(fields).map((f) => f.view));
          expect([...used].sort(), `frame ${n}`).toEqual(views.map((_v, i) => i));
        }
      });
    });

    describe('On a frame with one view', () => {
      it('gives its fields and the raw bytes', async () => {
        const wpan = threadFile.header.slice();
        new DataView(wpan.buffer).setUint32(20, 230, true); // IEEE 802.15.4 without the radio's header
        const ack = new Uint8Array([2, 0, 7]);
        const record = new Uint8Array(16);
        new DataView(record.buffer).setUint32(8, ack.length, true);
        new DataView(record.buffer).setUint32(12, ack.length, true);
        await withKeys.replace(join(wpan, record, ack));
        const { views, fields } = await withKeys.frame(1);
        expect(views.map((v) => v.bytes)).toEqual([ack]);
        expect(fields.map((f) => f.label.split(' ')[0])).toEqual(['Frame', 'IEEE']);
      });
    });

    describe('On a reply to a ping and on a reassembled packet', () => {
      it.each([
        [8, 6, 'Response To'],
        [14, 10, 'Frame: 10'],
      ])('frame %i has a field that refers to frame %i', async (number, other, label) => {
        await withKeys.replace(threadFile.bytes);
        const fields = flat((await withKeys.frame(number)).fields);
        expect(fields.find((f) => f.label.startsWith(label))?.reference).toBe(other);
        expect(fields.find((f) => f.label.startsWith('Hop Limit'))?.reference).toBeNull();
      });
    });
  });

  describe('crash capture', () => {
    const { header, records } = crashFile;

    describe('On the capture as it is', () => {
      it('reports a crash', async () => {
        const doomed = await startReal(analyzerWorker, {});
        await expect(doomed.replace(crashFile.bytes)).rejects.toThrow(/stack|memory|unreachable/i);
      });
    });

    describe('On a new analyzer, with the records of the last batch emptied', () => {
      it('lists all frames under their numbers and decodes the one after them', async () => {
        const emptied = records.slice(1, -1).map((r) => {
          const head = r.slice(0, 16);
          new DataView(head.buffer).setUint32(8, 0, true);
          return head;
        });
        const fresh = await startReal(analyzerWorker, {});
        await fresh.replace(join(header, records[0] as Uint8Array, ...emptied));
        expect(await fresh.append(records.at(-1) as Uint8Array)).toBe(records.length);
        const { rows } = await fresh.rows('');
        expect(rows.map((r) => r.number)).toEqual(records.map((_, i) => i + 1));
        expect(rows.at(-1)?.info).toContain('Echo (ping)');
      });
    });
  });

  describe('checkFilter', () => {
    describe('On "mle.cmd = = 4"', () => {
      it("gives Wireshark's reason", async () => {
        expect(await withKeys.checkFilter('mle.cmd = = 4')).toBe(
          '"=" was unexpected in this context.',
        );
      });
    });

    describe('On the examples of the filter help', () => {
      it.each(FILTER_EXAMPLES)('takes "$expression", which finds a frame', async (example) => {
        expect(await withKeys.checkFilter(example.expression)).toBeNull();
        let found = 0;
        for (const file of [threadFile, zigbeeFile]) {
          await withKeys.replace(file.bytes);
          found += (await numbers(withKeys, example.expression)).length;
        }
        expect(found).toBeGreaterThan(0);
      });
    });

    describe('On a valid or an empty filter', () => {
      it('gives null', async () => {
        expect(await withKeys.checkFilter('mle.cmd == 4')).toBeNull();
        expect(await withKeys.checkFilter('')).toBeNull();
      });
    });
  });
});
