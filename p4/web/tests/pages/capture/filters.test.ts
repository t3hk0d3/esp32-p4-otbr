import { describe, expect, it } from 'vitest';
import {
  composeFilter,
  DEFAULT_QUICK,
  QUICK_FILTERS,
  type QuickFilter,
} from '../../../src/pages/capture/filters';

const NONE: ReadonlySet<QuickFilter> = new Set();

describe('filters', () => {
  describe('QUICK_FILTERS', () => {
    it('has the six filters in the order of the page', () => {
      expect(QUICK_FILTERS.map((f) => f.label)).toEqual([
        'Hide acks',
        'Hide beacons',
        'Thread control',
        'CoAP',
        'DNS',
        'Not decrypted',
      ]);
    });
  });

  describe('composeFilter', () => {
    describe('On nothing typed and the defaults', () => {
      it('hides acks and beacons', () => {
        expect(composeFilter('', DEFAULT_QUICK, 0)).toBe(
          '!(wpan.frame_type == 2) && !(wpan.frame_type == 0 || wpan.cmd == 7)',
        );
      });
    });
    describe('On a typed filter with "or"', () => {
      it('keeps it together as one condition', () => {
        expect(composeFilter(' coap or dns ', new Set(['hide_acks']), 0)).toBe(
          '(coap or dns) && !(wpan.frame_type == 2)',
        );
      });
    });
    describe('On two kinds switched on', () => {
      it('shows frames of either kind', () => {
        expect(composeFilter('', new Set(['coap', 'dns']), 0)).toBe('((coap) || (dns || mdns))');
      });
    });
    describe('On everything off and nothing typed', () => {
      it('is empty', () => {
        expect(composeFilter('  ', NONE, 0)).toBe('');
      });
    });
    describe('On teaching frames in front of the window', () => {
      it('leaves them out, whatever else is chosen', () => {
        expect(composeFilter('', NONE, 7)).toBe('frame.number > 7');
        expect(composeFilter('a or b', new Set(['coap']), 7)).toBe(
          'frame.number > 7 && (a or b) && ((coap))',
        );
      });
    });
  });
});
