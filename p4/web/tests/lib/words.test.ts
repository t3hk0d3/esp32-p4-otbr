import { describe, expect, it } from 'vitest';
import { MODE_NAMES, MODE_SHORT, STACK_NAMES } from '../../src/lib/words';

const MODES = ['off', 'otbr', 'rcp-proxy', 'ziggurat'] as const;

describe('words', () => {
  describe('MODE_NAMES and MODE_SHORT', () => {
    describe('on every mode id the board sends', () => {
      it.each(MODES)('has a non-empty entry for %s', (mode) => {
        expect(MODE_NAMES[mode]).toMatch(/\S/);
        expect(MODE_SHORT[mode]).toMatch(/\S/);
      });
    });
    describe('on the Radios page names', () => {
      it("keeps today's long and short names", () => {
        expect(MODE_NAMES).toEqual({
          off: 'Off',
          otbr: 'Thread border router',
          'rcp-proxy': 'RCP proxy',
          ziggurat: 'Zigbee (Ziggurat)',
        });
        expect(MODE_SHORT).toEqual({
          off: 'Off',
          otbr: 'Thread',
          'rcp-proxy': 'RCP proxy',
          ziggurat: 'Zigbee',
        });
      });
    });
  });

  describe('STACK_NAMES', () => {
    it('names the two stacks', () => {
      expect(STACK_NAMES).toEqual({ thread: 'Thread', zigbee: 'Zigbee' });
    });
  });
});
