// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';
import { networkOf } from '../../../src/lib/dataset';
import { analyzerWorker } from '../../../src/pages/capture/analyzer_worker';
import { keyFiles, type NetworkKey } from '../../../src/pages/capture/keys';
import {
  combine,
  type FilterLine,
  packetFilters,
  type RadioAddresses,
  radioAddresses,
  valueFilter,
} from '../../../src/pages/capture/packet_filters';
import { CAPTURE_LIST, captureFile, join, type RealAnalyzer, startReal } from './real_analyzer';

const { thread, zigbee } = CAPTURE_LIST;
const keysOf = (kind: 'thread' | 'zigbee', hexes: string[]): NetworkKey[] =>
  hexes.map((hex) => ({ id: hex, kind, name: 'test', hex, remembered: false }));

let onThread: RealAnalyzer;
let onZigbee: RealAnalyzer;
beforeAll(async () => {
  const prefix = networkOf(thread.dataset)?.meshLocalPrefix ?? null;
  [onThread, onZigbee] = await Promise.all([
    startReal(analyzerWorker, keyFiles('ab'.repeat(16), keysOf('thread', thread.keys)), prefix),
    startReal(analyzerWorker, keyFiles('ab'.repeat(16), keysOf('zigbee', zigbee.keys))),
  ]);
  await Promise.all([
    onThread.replace(captureFile('thread').bytes),
    onZigbee.replace(captureFile('zigbee').bytes),
  ]);
});

/** The lines for a frame, by name. */
async function linesOf(a: RealAnalyzer, number: number, learned?: RadioAddresses) {
  const { fields } = await a.frame(number);
  const lines = packetFilters(fields, learned ?? radioAddresses(fields));
  return Object.fromEntries(lines.map((line) => [line.name, line])) as Record<string, FilterLine>;
}
const values = (lines: Record<string, FilterLine>) =>
  Object.fromEntries(Object.entries(lines).map(([name, line]) => [name, line.value]));
const numbers = async (a: RealAnalyzer, filter: string) =>
  (await a.rows(filter)).rows.map((r) => r.number);

describe('packet_filters', () => {
  describe('packetFilters', () => {
    it('On a ping reply names its devices, type and protocol', async () => {
      expect(values(await linesOf(onThread, 34))).toEqual({
        Sender: '0x0400 · 02:00:00:00:00:00:0a:01',
        Receiver: '0x0800',
        Type: 'Ping reply',
        Protocol: 'ICMPv6',
        'Between these two devices': '0x0400 and 0x0800',
        'To or from the sender': '0x0400 · 02:00:00:00:00:00:0a:01',
        'To or from the receiver': '0x0800',
      });
    });

    it.each([
      [1, 'MLE Advertisement', 'MLE'],
      [5, 'MLE Child ID Response', 'MLE'],
      [7, 'Ack', undefined],
      [16, 'CoAP POST /a/aq', 'CoAP'],
      [18, 'DNS query', 'DNS'],
      [20, undefined, 'UDP'],
      [21, 'Data Request', undefined],
      [24, 'Beacon Request', undefined],
      [25, 'Beacon', undefined],
      [26, undefined, undefined],
    ])('On Thread frame %i the type is %s and the protocol %s', async (number, type, protocol) => {
      const lines = values(await linesOf(onThread, number));
      expect(lines.Type).toBe(type);
      expect(lines.Protocol).toBe(protocol);
    });

    it.each([
      [3, 'Zigbee Transport Key', 'Zigbee APS'],
      [7, 'Zigbee Toggle', 'Zigbee ZCL'],
      [9, 'Zigbee Report Attributes', 'Zigbee ZCL'],
      [17, 'Zigbee Link Status', 'Zigbee NWK'],
    ])('On Zigbee frame %i the type is %s and the protocol %s', async (number, type, protocol) => {
      const lines = values(await linesOf(onZigbee, number));
      expect(lines.Type).toBe(type);
      expect(lines.Protocol).toBe(protocol);
    });

    it('On every frame of both captures each line is a valid filter that finds the frame', async () => {
      for (const [a, count] of [
        [onThread, thread.frames.length],
        [onZigbee, zigbee.frames.length],
      ] as const) {
        const tried = new Map<string, number[]>();
        for (let number = 1; number <= count; number++) {
          for (const { name, expression } of Object.values(await linesOf(a, number))) {
            let found = tried.get(expression);
            if (!found) {
              expect(await a.checkFilter(expression), expression).toBeNull();
              found = await numbers(a, expression);
              tried.set(expression, found);
            }
            expect(found, `${name}: ${expression}`).toContain(number);
          }
        }
      }
    });

    it('The sender is found by its RLOC and by its EUI64', async () => {
      const { Sender } = await linesOf(onThread, 34);
      const found = await numbers(onThread, Sender?.expression ?? '');
      // An advertisement, which has the EUI64 alone, and a frame that could not be decrypted.
      expect(found).toEqual(expect.arrayContaining([1, 26, 34]));
      expect(found).not.toContain(31);
    });

    it('leaves out a device of another network with the same RLOC, but not the same device', async () => {
      const { header, records } = captureFile('thread');
      const lines = await linesOf(onThread, 34);
      const pan = radioAddresses((await onThread.frame(34)).fields).pan;
      // The frame once more, as if sent in another network: its PAN ID follows the frame control and sequence number.
      const other = (records[33] as Uint8Array).slice();
      const id = [Number(pan) & 0xff, Number(pan) >> 8];
      const at = other.findIndex((b, i) => i > 16 && b === id[0] && other[i + 1] === id[1]);
      other[at] = (id[0] as number) ^ 0x55;
      try {
        await onThread.replace(join(header, ...records, other));
        const copy = records.length + 1;
        expect(await numbers(onThread, 'wpan.src16 == 0x0400')).toContain(copy);
        for (const name of ['Sender', 'Receiver', 'To or from the receiver']) {
          const found = await numbers(onThread, lines[name]?.expression ?? '');
          expect(found, name).toContain(34);
          if (name !== 'Sender') expect(found, name).not.toContain(copy);
        }
        // Without an EUI64, only the RLOC and the network tell who it is.
        const { fields } = await onThread.frame(34);
        const own = radioAddresses(fields);
        const [sender] = packetFilters(fields, { ...own, sender: { ...own.sender, long: null } });
        const found = await numbers(onThread, sender?.expression ?? '');
        expect(found).toContain(34);
        expect(found).not.toContain(copy);
      } finally {
        await onThread.replace(captureFile('thread').bytes);
      }
    });

    it('On a frame that a Zigbee router passed on names the original sender, and finds its frames only', async () => {
      const last = zigbee.frames.length;
      const lines = await linesOf(onZigbee, last);
      expect(lines.Sender?.value).toBe('0x5678 · 00:12:4b:00:00:00:56:78');
      expect(lines['Original sender']?.value).toBe('0x1234 · 00:12:4b:00:00:00:12:34');
      const found = await numbers(onZigbee, lines['Original sender']?.expression ?? '');
      expect(found).toContain(last);
      const { fields } = await onZigbee.frame(last - 1);
      expect(packetFilters(fields, radioAddresses(fields))[0]?.value).toContain('0x1234');
      expect(found).toContain(last - 1);
    });

    it("On such a frame alone does not take the router's EUI64 for that of the original sender", async () => {
      const { header, records } = captureFile('zigbee');
      try {
        // Wireshark does not know the original sender yet, and gives the router's for it.
        await onZigbee.replace(join(header, records.at(-1) as Uint8Array));
        const lines = await linesOf(onZigbee, 1);
        expect(lines['Original sender']?.value).toBe('0x1234');
        expect(lines['Original sender']?.expression).not.toContain('56:78');
      } finally {
        await onZigbee.replace(captureFile('zigbee').bytes);
      }
    });

    it('With a learned EUI64 the receiver is found by both', async () => {
      const { fields } = await onThread.frame(4);
      const own = radioAddresses(fields);
      const { Receiver } = await linesOf(onThread, 4, {
        ...own,
        receiver: { ...own.receiver, short: '0x0401' },
      });
      expect(Receiver?.value).toBe('0x0401 · 02:00:00:00:00:00:0c:03');
      expect(await numbers(onThread, Receiver?.expression ?? '')).toEqual(
        expect.arrayContaining([4, 5, 37]),
      );
    });

    it('Between these two finds both directions and no other device', async () => {
      const lines = await linesOf(onThread, 34);
      const found = await numbers(onThread, lines['Between these two devices']?.expression ?? '');
      expect(found).toEqual(expect.arrayContaining([31, 34]));
      expect(found).not.toContain(35);
      expect(found).not.toContain(1);
    });

    it('On a broadcast there is no pair, and the receiver is all devices', async () => {
      const lines = await linesOf(onThread, 1);
      expect(lines.Receiver?.value).toBe('All devices (0xffff)');
      expect(lines['Between these two devices']).toBeUndefined();
      expect(lines['To or from the receiver']).toBeUndefined();
    });

    it('On an ack there is only its type', async () => {
      expect(Object.keys(await linesOf(onThread, 7))).toEqual(['Type']);
    });

    describe('The original sender', () => {
      const field = (filter: string) => ({ label: filter, filter, children: [] });
      const names = (...filters: string[]) => {
        const fields = filters.map(field);
        return values(
          Object.fromEntries(
            packetFilters(fields, radioAddresses(fields)).map((line) => [line.name, line]),
          ),
        );
      };
      const RADIO = ['wpan.src16 == 0x0400', 'wpan.dst16 == 0x0800'];

      it('shows when a Zigbee router passed the frame on', () => {
        const lines = names(
          ...RADIO,
          'zbee_nwk.src == 0x1234',
          'zbee_nwk.src64 == 00:12:4b:00:00:00:12:34',
          'zbee_nwk.dst == 0x0000',
        );
        expect(lines['Original sender']).toBe('0x1234 · 00:12:4b:00:00:00:12:34');
        expect(lines['Final receiver']).toBe('0x0000');
      });

      it('shows when a Thread router passed the frame on', () => {
        const lines = names(
          ...RADIO,
          '6lowpan.mesh.orig16 == 0x0c01',
          '6lowpan.mesh.dest16 == 0x1000',
        );
        expect(lines['Original sender']).toBe('0x0c01');
        expect(lines['Final receiver']).toBe('0x1000');
      });

      it('does not show when it is the sender itself', () => {
        const lines = names(...RADIO, 'zbee_nwk.src == 0x0400', 'zbee_nwk.dst == 0x0800');
        expect(lines['Original sender']).toBeUndefined();
        expect(lines['Final receiver']).toBeUndefined();
      });

      it('shows IPv6 addresses that are not made from the radio addresses', () => {
        const lines = names(
          'wpan.src16 == 0x0400',
          'wpan.src64 == 02:00:00:00:00:00:0a:01',
          'wpan.dst16 == 0x0800',
          'ipv6.src == fd11:2233:4455:0:1:2:3:4',
          'ipv6.dst == fd11:2233:4455::ff:fe00:800',
        );
        expect(lines['IPv6 source']).toBe('fd11:2233:4455:0:1:2:3:4');
        expect(lines['IPv6 destination']).toBeUndefined();
        expect(
          names('wpan.src64 == 02:00:00:00:00:00:0a:01', 'ipv6.src == fe80::a01')['IPv6 source'],
        ).toBeUndefined();
      });
    });
  });

  describe('valueFilter', () => {
    it('gives the line for a field, and none for one without a filter', () => {
      expect(valueFilter({ label: 'Hop Limit: 64', filter: 'ipv6.hlim == 64' })).toEqual({
        slot: 'field ipv6.hlim',
        name: 'Selected field',
        value: 'Hop Limit: 64',
        expression: 'ipv6.hlim == 64',
      });
      expect(valueFilter({ label: 'Padding', filter: '' })).toBeNull();
    });
  });

  describe('combine', () => {
    const type = (expression: string) => ({ slot: 'what', expression });
    const sender = (expression: string) => ({ slot: 'sender', expression });
    let made: Map<string, string>;
    const start = () => {
      made = new Map();
    };
    const add = (text: string, line: { slot: string; expression: string }, include = true) =>
      combine(text, line, include ? 'include' : 'exclude', made);

    it('starts an empty filter', () => {
      start();
      expect(add('', type('mle'))).toBe('mle');
      expect(add(' ', type('mle'), false)).toBe('not (mle)');
    });

    it('adds to what is there with "and"', () => {
      start();
      expect(add('udp', type('mle.cmd == 4'), false)).toBe('udp and not (mle.cmd == 4)');
      expect(add('udp', sender('wpan.src16 == 1 or wpan.src64 == 2'))).toBe(
        'udp and (wpan.src16 == 1 or wpan.src64 == 2)',
      );
    });

    it('keeps a typed "or" together', () => {
      start();
      expect(add('mle or coap', type('udp'))).toBe('(mle or coap) and udp');
      expect(add('mle||coap', type('udp'))).toBe('(mle||coap) and udp');
      expect(add('(mle or coap) && dns', type('udp'))).toBe('(mle or coap) and dns and udp');
      expect(add('dns.qry.name == "this or that"', type('udp'))).toBe(
        'dns.qry.name == "this or that" and udp',
      );
    });

    it('replaces an earlier "Include" of the same kind, and nothing else', () => {
      start();
      let text = add('udp', sender('a'));
      text = add(text, type('mle'));
      text = add(text, sender('b'));
      expect(text).toBe('udp and mle and b');
    });

    it('replaces an "Include" of several conditions as a whole', () => {
      start();
      const text = add('udp', type('coap.code == 1 and coap.opt.uri_path_recon == "/a"'));
      expect(text).toBe('udp and (coap.code == 1 and coap.opt.uri_path_recon == "/a")');
      expect(add(text, type('mle'))).toBe('udp and mle');
    });

    it('keeps every "Exclude"', () => {
      start();
      const text = add(add('', type('mle'), false), type('coap'), false);
      expect(text).toBe('not (mle) and not (coap)');
    });

    it('does not add the same twice', () => {
      start();
      expect(add(add('', type('mle'), false), type('mle'), false)).toBe('not (mle)');
      expect(add(add('', type('mle')), type('mle'))).toBe('mle');
    });

    it('takes back the opposite', () => {
      start();
      expect(add(add('udp', type('mle'), false), type('mle'))).toBe('udp and mle');
      expect(add(add('udp', type('a or b')), type('a or b'), false)).toBe('udp and not (a or b)');
    });

    it('gives filters the analyzer takes', async () => {
      start();
      const { Sender, Type } = await linesOf(onThread, 34);
      if (!Sender || !Type) throw new Error('lines are missing');
      const text = add(add('icmpv6 or coap', Sender), Type, false);
      expect(await onThread.checkFilter(text)).toBeNull();
      const found = await numbers(onThread, text);
      expect(found).toContain(29);
      expect(found).not.toContain(34);
    });
  });
});
