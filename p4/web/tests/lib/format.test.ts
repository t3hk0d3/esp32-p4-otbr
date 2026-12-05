import { describe, expect, it } from 'vitest';
import { bytesText, durationText, formatRemaining, groupNumber, pct } from '../../src/lib/format';

const NNBSP = ' ';

describe('format', () => {
  describe('formatRemaining', () => {
    describe('on 299 s', () => {
      it('is "4:59"', () => {
        expect(formatRemaining(299)).toBe('4:59');
      });
    });
    describe('on 0', () => {
      it('is "0:00"', () => {
        expect(formatRemaining(0)).toBe('0:00');
      });
    });
  });

  describe('durationText', () => {
    describe.each([
      [40, '40 s'],
      [720, '12 min'],
      [27303, '7 h 35 min'],
      [183600, '2 d 3 h'],
    ])('on an uptime of %i s', (seconds, text) => {
      it('uses the two largest units', () => {
        expect(durationText(seconds)).toBe(text);
      });
    });
  });

  describe('pct', () => {
    describe('on 12.34', () => {
      it('is "12.3 %" with a narrow no-break space', () => {
        expect(pct(12.34)).toBe(`12.3${NNBSP}%`);
      });
    });
    describe('on 100', () => {
      it('is "100.0 %"', () => {
        expect(pct(100)).toBe(`100.0${NNBSP}%`);
      });
    });
    describe('on a digits argument', () => {
      it('uses that many decimals', () => {
        expect(pct(3, 0)).toBe(`3${NNBSP}%`);
      });
    });
  });

  describe('groupNumber', () => {
    describe('on 11950', () => {
      it('groups thousands with a narrow no-break space', () => {
        expect(groupNumber(11950)).toBe(`11${NNBSP}950`);
        expect(groupNumber(1234567)).toBe(`1${NNBSP}234${NNBSP}567`);
        expect(groupNumber(950)).toBe('950');
      });
    });
    describe('on null or undefined', () => {
      it('is "-"', () => {
        expect(groupNumber(null)).toBe('-');
        expect(groupNumber(undefined)).toBe('-');
      });
    });
  });

  describe('bytesText', () => {
    describe.each([
      [0, '0 B'],
      [500, '500 B'],
      [4096, '4 KB'],
      [65536, '64 KB'],
      [1048576, '1 MB'],
      [417792, '408 KB'],
      [1536, '1.5 KB'],
      [31666995, '30.2 MB'],
    ])('on %i bytes', (bytes, text) => {
      it(`is "${text}"`, () => {
        expect(bytesText(bytes)).toBe(text);
      });
    });
  });
});
