// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { PcapReader, recordTime } from '../../../src/pages/capture/pcap';
import { captureFile, join } from './real_analyzer';

const { bytes, header, records } = captureFile('thread');
const NOTHING = new Uint8Array();

/** A record header that claims this many bytes. */
function claims(length: number): Uint8Array {
  const record = new Uint8Array(16);
  new DataView(record.buffer).setUint32(8, length, true);
  return record;
}

describe('pcap', () => {
  describe('push', () => {
    describe('On a record split over two pieces', () => {
      it.each([1, 15, 16, 40])('gives it once, when it is complete (cut at byte %i)', (cut) => {
        const reader = new PcapReader();
        const [first, second] = records as [Uint8Array, Uint8Array];
        expect(reader.push(join(header, first, second.subarray(0, cut)))).toEqual([first]);
        expect(reader.push(second.subarray(cut))).toEqual([second]);
        expect(reader.push(NOTHING)).toEqual([]);
      });
    });

    describe('On the file header split over two pieces', () => {
      it('gives nothing until it is complete', () => {
        const reader = new PcapReader();
        expect(reader.push(bytes.subarray(0, 10))).toEqual([]);
        expect(reader.header).toBeNull();
        expect(reader.push(bytes.subarray(10, 24))).toEqual([]);
        expect(reader.header).toEqual(header);
      });
    });

    describe('On several records in one piece', () => {
      it('gives all of them in order', () => {
        expect(new PcapReader().push(bytes)).toEqual(records);
      });
    });

    describe('On a file that comes byte by byte', () => {
      it('gives the same records', () => {
        const reader = new PcapReader();
        expect([...bytes].flatMap((b) => reader.push(new Uint8Array([b])))).toEqual(records);
      });
    });

    describe('On a record longer than 65,535 bytes', () => {
      it('throws', () => {
        const reader = new PcapReader();
        reader.push(header);
        expect(() => reader.push(claims(65_536))).toThrow('record');
      });

      it('gives the records before it first', () => {
        const reader = new PcapReader();
        const first = records[0] as Uint8Array;
        expect(reader.push(join(header, first, claims(65_536)))).toEqual([first]);
        expect(() => reader.push(NOTHING)).toThrow('record');
      });
    });
  });

  describe('recordTime', () => {
    describe('On a record', () => {
      it('gives its seconds with the fraction', () => {
        const record = new Uint8Array(16);
        new DataView(record.buffer).setUint32(0, 4_000_000_000, true);
        new DataView(record.buffer).setUint32(4, 250_000, true);
        expect(recordTime(record)).toBe(4_000_000_000.25);
      });
    });
  });
});
