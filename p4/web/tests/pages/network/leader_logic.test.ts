import { describe, expect, it } from 'vitest';
import type { DeviceThread, NodeInfo } from '../../../src/api/types';
import { leaderName, leaderView, markerPct, signed } from '../../../src/pages/network/leader_logic';

const thread = (adj: number, base = 65): DeviceThread => ({
  leader_weight_adjustment: adj,
  leader_weight: base + adj,
  leader_weight_base: base,
});
const node = (state: string, weighting?: number, leaderRouterId = 11): NodeInfo => ({
  state,
  leaderData: weighting === undefined ? { leaderRouterId } : { weighting, leaderRouterId },
});
const MINUS = '−';

describe('leader_logic', () => {
  describe('signed', () => {
    it('writes a plus, a real minus sign, or 0', () => {
      expect(signed(8)).toBe('+8');
      expect(signed(-3)).toBe(`${MINUS}3`);
      expect(signed(0)).toBe('0');
    });
  });

  describe('markerPct', () => {
    it('places a weight on the 48 to 96 scale, clamped', () => {
      expect([48, 96, 40, 100].map(markerPct)).toEqual([0, 100, 0, 100]);
      expect(markerPct(65)).toBeCloseTo(((65 - 48) / 48) * 100);
    });
  });

  describe('leaderName', () => {
    it('names this board, the router by its RLOC16, or the current leader', () => {
      expect(leaderName(node('leader', 65))).toBe('this board');
      expect(leaderName(node('router', 65, 11))).toBe('router 0x2c00');
      expect(leaderName(node('router', 65, 0))).toBe('router 0x0000');
      expect(leaderName({ state: 'router' })).toBe('the current leader');
      expect(leaderName(null)).toBe('the current leader');
    });
  });

  describe('leaderView', () => {
    describe('On a weight under the leader', () => {
      it('says lower, and how far to raise the adjustment', () => {
        const v = leaderView(thread(-4), node('router', 65), null);
        expect(v.verdict).toBe('Lower than the leader: the leader keeps the role.');
        expect(v.verdictTone).toBe('bad');
        expect(v.canBecome).toBe(false);
        expect(v.hint).toBe(
          'Needs a weight above 65 (the leader’s). Raise the adjustment to +1 or more.',
        );
      });
    });

    describe('On a weight equal to the leader', () => {
      it('says equal, with the same hint', () => {
        const v = leaderView(thread(0), node('router', 65), null);
        expect(v.verdict).toBe('Equal: the next merge is decided by the random partition ID.');
        expect(v.verdictTone).toBe('warn');
        expect(v.canBecome).toBe(false);
        expect(v.hint).toBe(
          'Needs a weight above 65 (the leader’s). Raise the adjustment to +1 or more.',
        );
      });
    });

    describe('On a weight above the leader', () => {
      it('says higher and allows the take-over', () => {
        const v = leaderView(thread(8), node('router', 65), null);
        expect(v.verdict).toBe('Higher than the leader: this board wins the next merge.');
        expect(v.verdictTone).toBe('good');
        expect(v.canBecome).toBe(true);
        expect(v.hint).toBe('Takes over now. The mesh reattaches for a few seconds.');
        expect([v.ownWeight, v.leaderWeight, v.base, v.adjustment]).toEqual([73, 65, 65, 8]);
        expect(v.shown).toBe(true);
        expect(v.who).toBe('router 0x2c00');
        expect(v.role).toBe('router');
        expect(v.markOwn).toBeCloseTo(((73 - 48) / 48) * 100);
        expect(v.markLeader).toBeCloseTo(((65 - 48) / 48) * 100);
      });
    });

    describe('On this board being the leader', () => {
      it('says so and offers nothing', () => {
        const v = leaderView(thread(8), node('leader', 73), null);
        expect(v.verdict).toBe('This board is the leader.');
        expect(v.verdictTone).toBe('good');
        expect(v.canBecome).toBe(false);
        expect(v.hint).toBe('Already the leader.');
        expect(v.who).toBe('this board');
        expect(v.role).toBe('leader');
      });

      it("shows the partition's weight when it differs from the board's own", () => {
        expect(leaderView(thread(8), node('leader', 65), null).leaderWeight).toBe(65);
      });

      it('shows its own weight without leaderData.weighting', () => {
        expect(leaderView(thread(8), node('leader'), null).leaderWeight).toBe(73);
      });
    });

    describe('On a pending value', () => {
      it('other than the saved one: dirty, and the take-over waits for Save', () => {
        const v = leaderView(thread(0), node('router', 60), 8);
        expect(v.dirty).toBe(true);
        expect(v.canBecome).toBe(false);
        expect(v.hint).toBe('Save the adjustment first.');
        expect(v.sliderValue).toBe(8);
      });

      it('equal to the saved one is not dirty', () => {
        expect(leaderView(thread(8), node('router', 65), 8).dirty).toBe(false);
      });
    });

    describe('On a leader out of reach', () => {
      it('says the most this board can reach', () => {
        const v = leaderView(thread(0), node('router', 82), null);
        expect(v.canBecome).toBe(false);
        expect(v.hint).toBe('The leader’s weight 82 is above the most this board can reach (81).');
      });
    });

    describe.each(['detached', 'disabled'])('On state %s', (state) => {
      it('hides the comparison and says the board is not attached', () => {
        const v = leaderView(thread(8), node(state, 65), null);
        expect(v.shown).toBe(false);
        expect(v.canBecome).toBe(false);
        expect(v.hint).toBe('This board is not attached to a Thread network.');
        expect(v.verdict).toBe('');
        expect(v.leaderWeight).toBeNull();
      });
    });

    describe('On /node not read', () => {
      it('with a weight: says the state could not be read; a pending value can still be saved', () => {
        const v = leaderView(thread(8), null, 3);
        expect(v.shown).toBe(false);
        expect(v.canBecome).toBe(false);
        expect(v.hint).toBe('Could not read the Thread state just now.');
        expect(v.dirty).toBe(true);
        expect(v.adjustment).toBe(8);
        expect(v.role).toBe('—');
      });

      it('without a weight: says Thread is not running', () => {
        expect(leaderView({ leader_weight_adjustment: 8 }, null, null).hint).toBe(
          'Thread is not running.',
        );
        expect(leaderView(null, null, null).hint).toBe('Thread is not running.');
      });
    });

    describe('On a partial thread reply (no weights)', () => {
      it('hides the comparison and says the weights could not be read', () => {
        const v = leaderView(
          { leader_weight_adjustment: 8, partial: true },
          node('router', 65),
          null,
        );
        expect(v.shown).toBe(false);
        expect(v.canBecome).toBe(false);
        expect(v.hint).toBe('The weights could not be read just now.');
        expect(v.breakdown).toBe('');
      });
    });

    describe('On the breakdown and the slider label', () => {
      it('signs the adjustment', () => {
        expect(leaderView(thread(8), node('router', 65), null).breakdown).toBe(
          '65 base · +8 adjustment',
        );
        expect(leaderView(thread(0), node('router', 65), null).breakdown).toBe(
          '65 base · 0 adjustment',
        );
        expect(leaderView(thread(-3), node('router', 65), null).breakdown).toBe(
          `65 base · ${MINUS}3 adjustment`,
        );
        expect(leaderView(thread(-3), node('router', 65), null).label).toBe(
          `Weight adjustment: ${MINUS}3`,
        );
      });

      it('names the would-be weight while not saved', () => {
        expect(leaderView(thread(0), node('router', 65), 2).label).toBe(
          'Weight adjustment: +2  (weight 67, not saved)',
        );
        expect(leaderView({ leader_weight_adjustment: 0 }, null, 2).label).toBe(
          'Weight adjustment: +2  (not saved)',
        );
      });

      it('derives the base from weight and adjustment when the board sends none', () => {
        const v = leaderView(
          { leader_weight_adjustment: 8, leader_weight: 73 },
          node('router', 65),
          null,
        );
        expect(v.base).toBe(65);
      });
    });
  });
});
