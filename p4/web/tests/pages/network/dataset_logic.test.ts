import { describe, expect, it } from 'vitest';
import {
  describeNetwork,
  joinErrorMessage,
  parseDatasetTlvs,
} from '../../../src/pages/network/dataset_logic';

const hex = (bytes: number[]) => bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
const tlv = (type: number, bytes: number[]) => hex([type, bytes.length, ...bytes]);
const fill = (n: number, v = 0x11) => Array.from({ length: n }, () => v);
const text = (s: string) => [...new TextEncoder().encode(s)];

/** The ten TLVs of a complete active dataset, by type. */
const PARTS: Record<number, string> = {
  14: tlv(14, [0, 0, 0, 0, 0, 1, 0, 0]),
  0: tlv(0, [0, 0, 15]),
  53: tlv(53, [0, 4, 0x00, 0x1f, 0xff, 0xe0]),
  2: tlv(2, [0x59, 0x65, 0xb5, 0x7e, 0x30, 0xc0, 0xde, 0xf4]),
  7: tlv(7, [0xfd, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77]),
  5: tlv(5, fill(16, 0xaa)),
  3: tlv(3, text('ha-thread-bbc1')),
  1: tlv(1, [0xbb, 0xc1]),
  4: tlv(4, fill(16, 0xcc)),
  12: tlv(12, [0x02, 0xa0, 0xf7]),
};
const dataset = (parts: Record<number, string> = PARTS) => Object.values(parts).join('');
const without = (...types: number[]) =>
  dataset(Object.fromEntries(Object.entries(PARTS).filter(([t]) => !types.includes(Number(t)))));

describe('dataset_logic', () => {
  describe('parseDatasetTlvs', () => {
    describe('On a complete dataset', () => {
      it('gives the compact hex and the network', () => {
        const r = parseDatasetTlvs(dataset());
        expect(r).toEqual({
          ok: true,
          hex: dataset(),
          network: {
            name: 'ha-thread-bbc1',
            channel: 15,
            panId: '0xbbc1',
            extPanId: '5965b57e30c0def4',
          },
        });
      });

      it('accepts upper case and whitespace, and keeps unknown TLVs', () => {
        const extra = dataset() + tlv(74, [1, 2, 3]);
        const spaced = `  ${extra.toUpperCase().replace(/(.{32})/g, '$1\n')} `;
        const r = parseDatasetTlvs(spaced);
        expect(r.ok && r.hex).toBe(extra);
      });

      it('keeps the last value of a type seen twice', () => {
        const r = parseDatasetTlvs(dataset() + tlv(0, [0, 0, 26]));
        expect(r.ok && r.network.channel).toBe(26);
      });
    });

    describe('On nothing', () => {
      it.each(['', '  \n '])('asks to paste the TLVs for %j', (input) => {
        expect(parseDatasetTlvs(input)).toEqual({
          ok: false,
          problem: 'Paste the dataset TLVs (hex)',
        });
      });
    });

    describe('On text that is no hex', () => {
      it.each(['xyz', 'abc', `0x${'00'.repeat(4)}`])('says so for %j', (input) => {
        expect(parseDatasetTlvs(input)).toEqual({ ok: false, problem: 'Not a hex string' });
      });
    });

    describe('On more than 254 bytes', () => {
      it('says it is too long', () => {
        expect(parseDatasetTlvs('00'.repeat(255))).toEqual({
          ok: false,
          problem: 'Dataset too long (max 254 bytes)',
        });
      });
    });

    describe('On a TLV running past the end', () => {
      it('says malformed', () => {
        expect(parseDatasetTlvs(`${dataset()}0305aa`)).toEqual({
          ok: false,
          problem: 'Malformed TLVs',
        });
      });
    });

    describe('On missing TLVs', () => {
      it('names them in the fixed order', () => {
        expect(parseDatasetTlvs(without(5, 14, 1))).toEqual({
          ok: false,
          problem: 'Not a complete active dataset: missing Active Timestamp, Network Key, PAN ID',
        });
      });

      it.each([
        [14, 'Active Timestamp'],
        [0, 'Channel'],
        [53, 'Channel Mask'],
        [2, 'Ext PAN ID'],
        [7, 'Mesh-Local Prefix'],
        [5, 'Network Key'],
        [3, 'Network Name'],
        [1, 'PAN ID'],
        [4, 'PSKc'],
        [12, 'Security Policy'],
      ])('type %i is %s', (type, name) => {
        expect(parseDatasetTlvs(without(type))).toEqual({
          ok: false,
          problem: `Not a complete active dataset: missing ${name}`,
        });
      });
    });

    describe('On a TLV of the wrong length', () => {
      it('names it', () => {
        const bad = dataset({ ...PARTS, 5: tlv(5, fill(15)), 3: tlv(3, []) });
        expect(parseDatasetTlvs(bad)).toEqual({
          ok: false,
          problem: 'Malformed TLVs: wrong length of Network Key, Network Name',
        });
      });
    });

    describe('On a name that is not UTF-8', () => {
      it('reads it as Latin-1', () => {
        const r = parseDatasetTlvs(dataset({ ...PARTS, 3: tlv(3, [0x48, 0xe9]) }));
        expect(r.ok && r.network.name).toBe('Hé');
      });
    });
  });

  describe('describeNetwork', () => {
    it('is the name with channel and PAN ID', () => {
      expect(describeNetwork({ name: 'MyHome', channel: 15, panId: '0x1a2b' })).toBe(
        'MyHome (channel 15, PAN 0x1a2b)',
      );
    });
  });

  describe('joinErrorMessage', () => {
    it.each([
      [
        'enable',
        500,
        'The dataset is stored, but Thread could not start (HTTP 500). Retry, or reboot the board.',
      ],
      [
        'enable',
        0,
        'The dataset is stored, but the connection was lost while Thread was starting. Reload the page and check the board state.',
      ],
      [
        'enable',
        401,
        'The dataset is stored, but Thread did not start. The board needs a login. Log in, then try again.',
      ],
      [
        'dataset',
        403,
        'Writes are refused here. This network does not carry Thread management: give it that role on the Ethernet page.',
      ],
      ['dataset', 409, 'The board is busy (sniffer running). Stop the capture and retry.'],
      ['state', 503, 'The radio is not available. See the Radios page.'],
      ['dataset', 400, 'The board rejected the dataset.'],
      [
        'dataset',
        500,
        'The board could not apply the dataset (HTTP 500). Check that it is a valid active dataset; if the board left its network, check the Overview or reboot it.',
      ],
      [
        'dataset',
        0,
        'Connection lost at step "dataset". Reload the page and check the board state.',
      ],
      ['dataset', 401, 'The board needs a login. Log in, then try again.'],
      ['state', 418, 'Join failed at step "state" (HTTP 418).'],
    ] as const)('for step %s and status %i', (step, status, expected) => {
      expect(joinErrorMessage(step, status)).toBe(expected);
    });
  });
});
