import { describe, expect, it } from 'vitest';
import { networkOf, splitDataset } from '../../src/lib/dataset';
import captures from '../captures/captures.json';

const THREAD = captures.thread;

describe('dataset', () => {
  describe('splitDataset', () => {
    describe('On a complete dataset', () => {
      it('gives the bytes of each TLV', () => {
        const tlvs = splitDataset(THREAD.dataset);
        expect(tlvs?.get(0)).toEqual([0, 0, 26]);
        expect(tlvs?.get(1)).toEqual([0x12, 0x34]);
        expect(tlvs?.size).toBe(10);
      });
    });
    describe('On text that is not hex, and on a TLV longer than the rest', () => {
      it.each(['xyz', 'abc', '0103aa', '05'])('gives null for %j', (hex) => {
        expect(splitDataset(hex)).toBeNull();
      });
    });
  });

  describe('networkOf', () => {
    describe('On a dataset with a name, a key and a mesh-local prefix', () => {
      it('gives all three', () => {
        expect(networkOf(THREAD.dataset)).toEqual({
          name: 'capture-test',
          key: THREAD.keys[0],
          meshLocalPrefix: 'fd11:2233:4455::/64',
        });
      });
    });
    describe('On a dataset without a mesh-local prefix', () => {
      it('gives null for the prefix', () => {
        expect(networkOf(`0302414205${'10'}${'ab'.repeat(16)}`)).toEqual({
          name: 'AB',
          key: 'ab'.repeat(16),
          meshLocalPrefix: null,
        });
      });
    });
    describe('On a dataset without a key, or with one of the wrong length', () => {
      it.each(['03024142', '0302414205021122', ''])('gives null for %j', (hex) => {
        expect(networkOf(hex)).toBeNull();
      });
    });
  });
});
