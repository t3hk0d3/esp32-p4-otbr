import { describe, expect, it } from 'vitest';
import type { RadioPreference } from '../../src/api/types';
import { preferenceParts, preferencePercent, radioPref, trelLow } from '../../src/lib/radio_pref';

describe('radio_pref', () => {
  describe('preferenceParts', () => {
    describe('On the cases tests/pages/ethernet/logic.test.ts held', () => {
      it('reads both radios and marks a low TREL', () => {
        expect(preferenceParts({ ieee802154: 230, trel: 55 })).toEqual([
          { text: '15.4 90%', low: false },
          { text: ' · ', low: false },
          { text: 'TREL ', low: false },
          { text: '22%', low: true },
        ]);
        expect(preferenceParts(null)).toEqual([]);
        expect(
          preferenceParts({ ieee802154: null, trel: 255 })
            .map((p) => p.text)
            .join(''),
        ).toBe('TREL 100%');
      });
    });
  });

  describe('radioPref', () => {
    describe('On a preference with a number for that radio', () => {
      it('is the number', () => {
        expect(radioPref({ ieee802154: 230, trel: 55 }, 'ieee802154')).toBe(230);
        expect(radioPref({ ieee802154: 230, trel: 0 }, 'trel')).toBe(0);
      });
    });
    describe('On null, undefined, a missing key, and a value that is no number', () => {
      it('is null', () => {
        expect(radioPref(null, 'trel')).toBeNull();
        expect(radioPref(undefined, 'trel')).toBeNull();
        expect(radioPref({ ieee802154: 200 } as RadioPreference, 'trel')).toBeNull();
        expect(
          radioPref({ ieee802154: '200', trel: null } as unknown as RadioPreference, 'ieee802154'),
        ).toBeNull();
      });
    });
  });

  describe('preferencePercent', () => {
    describe('On 255, 230, 56 and 0', () => {
      it('is "100%", "90%", "22%" and "0%"', () => {
        expect([255, 230, 56, 0].map(preferencePercent)).toEqual(['100%', '90%', '22%', '0%']);
      });
    });
  });

  describe('trelLow', () => {
    describe('On both radios used and TREL below 15.4', () => {
      it('is true', () => {
        expect(trelLow({ ieee802154: 230, trel: 55 })).toBe(true);
      });
    });
    describe('On TREL alone, 15.4 alone, equal values, or no transport', () => {
      it('is false', () => {
        expect(trelLow({ ieee802154: null, trel: 255 })).toBe(false);
        expect(trelLow({ ieee802154: 255, trel: null })).toBe(false);
        expect(trelLow({ ieee802154: 200, trel: 200 })).toBe(false);
        expect(trelLow(null)).toBe(false);
        expect(trelLow(undefined)).toBe(false);
      });
    });
  });
});
