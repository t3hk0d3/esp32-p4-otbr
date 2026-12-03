import { describe, expect, it } from 'vitest';
import { bytesText, durationText, formatRemaining, pct } from '../../src/lib/format';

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
    describe('on a load figure', () => {
      it('has one decimal and a percent sign', () => {
        expect(pct(12.5)).toBe('12.5%');
        expect(pct(3)).toBe('3.0%');
        expect(pct(0.04)).toBe('0.0%');
      });
    });
  });

  describe('bytesText', () => {
    describe('on 1536 bytes', () => {
      it('is "1.5 KB"', () => {
        expect(bytesText(1536)).toBe('1.5 KB');
      });
    });
    describe('on 3 MB', () => {
      it('is "3.0 MB"', () => {
        expect(bytesText(3145728)).toBe('3.0 MB');
      });
    });
  });
});
