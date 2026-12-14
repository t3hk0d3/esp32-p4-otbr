import { describe, expect, it } from 'vitest';
import type { ApiResult } from '../../../src/api/client';
import type { RouterBan, RouterBanReply } from '../../../src/api/types';
import { errorMessage } from '../../../src/lib/errors';
import {
  addedText,
  bansView,
  isBanned,
  normalAddress,
  refusalText,
  rowView,
  statusLine,
} from '../../../src/pages/router_bans/logic';
import { EMPTY, FULL, IN_FORCE, NOT_LEADER, PARTIAL } from './fixtures';

type Failure = Extract<ApiResult<unknown>, { ok: false }>;
const failure = (status: number, error: string, extra: Partial<Failure> = {}): Failure => ({
  ok: false,
  status,
  error,
  detail: null,
  ...extra,
});
const reply = (extra: Partial<RouterBanReply> = {}): RouterBanReply => ({ ...IN_FORCE, ...extra });
const ban = (extra: Partial<RouterBan> = {}): RouterBan => ({
  ext_address: 'f4ce36a1b2c3d4e5',
  refused: 2,
  ...extra,
});

describe('router_bans/logic', () => {
  describe('normalAddress', () => {
    describe('On 16 hex digits in either case', () => {
      it('returns them in lower case', () => {
        expect(normalAddress('F4CE36A1B2C3D4E5')).toBe('f4ce36a1b2c3d4e5');
        expect(normalAddress('f4ce36a1b2c3d4e5')).toBe('f4ce36a1b2c3d4e5');
      });
    });
    describe('On colons, dashes or spaces between the digits', () => {
      it('returns the 16 digits without them', () => {
        expect(normalAddress('f4:ce:36:a1:b2:c3:d4:e5')).toBe('f4ce36a1b2c3d4e5');
        expect(normalAddress('f4-ce-36-a1-b2-c3-d4-e5')).toBe('f4ce36a1b2c3d4e5');
        expect(normalAddress(' f4ce 36a1 b2c3 d4e5 ')).toBe('f4ce36a1b2c3d4e5');
      });
    });
    describe('On fewer or more digits, or another character', () => {
      it('returns null', () => {
        expect(normalAddress('')).toBeNull();
        expect(normalAddress('f4ce36a1b2c3d4e')).toBeNull();
        expect(normalAddress('f4ce36a1b2c3d4e55')).toBeNull();
        expect(normalAddress('g4ce36a1b2c3d4e5')).toBeNull();
        expect(normalAddress('f4ce.36a1b2c3d4e5')).toBeNull();
      });
    });
  });

  describe('bansView', () => {
    describe('On a body with bans and capacity', () => {
      it('returns the entries in the board order, the count text "2 of 16" and full false', () => {
        const v = bansView(IN_FORCE);
        expect(v?.bans.map((b) => b.ext_address)).toEqual(['f4ce36a1b2c3d4e5', '0011223344556677']);
        expect(v?.countText).toBe('2 of 16');
        expect(v?.full).toBe(false);
        expect(v?.capacity).toBe(16);
      });
    });
    describe('On as many entries as the capacity', () => {
      it('is full', () => {
        const v = bansView(FULL);
        expect(v?.countText).toBe('16 of 16');
        expect(v?.full).toBe(true);
      });
    });
    describe('On an entry that is not an object or has no 16-digit ext_address', () => {
      it('drops that entry and keeps the others', () => {
        const v = bansView({
          capacity: 16,
          bans: [
            null,
            'text',
            7,
            { refused: 1 },
            { ext_address: 'abc', refused: 1 },
            { ext_address: 42, refused: 1 },
            { ext_address: '0011223344556677', refused: 1 },
          ],
        });
        expect(v?.bans.map((b) => b.ext_address)).toEqual(['0011223344556677']);
        expect(v?.countText).toBe('1 of 16');
      });
    });
    describe('On a body without a bans list, or not an object', () => {
      it('returns null', () => {
        expect(bansView({ capacity: 16 })).toBeNull();
        expect(bansView({ capacity: 16, bans: 'x' })).toBeNull();
        expect(bansView(null)).toBeNull();
        expect(bansView(undefined)).toBeNull();
        expect(bansView('text')).toBeNull();
        expect(bansView(5)).toBeNull();
        expect(bansView([])).toBeNull();
      });
    });
    describe('On a missing capacity', () => {
      it('does not throw and falls back to 16', () => {
        const v = bansView({ bans: [] });
        expect(v?.capacity).toBe(16);
        expect(v?.countText).toBe('0 of 16');
        expect(v?.full).toBe(false);
      });
    });
  });

  describe('statusLine', () => {
    describe('On active true', () => {
      it('says the list is in force', () => {
        expect(statusLine(IN_FORCE)).toBe('In force: this board leads the network.');
      });
    });
    describe('On active false with reason not_leader / not_attached / not_running', () => {
      it('gives the matching "Stored, but not in force" text', () => {
        expect(statusLine(NOT_LEADER)).toBe(
          'Stored, but not in force: another device leads the network.',
        );
        expect(statusLine({ ...NOT_LEADER, reason: 'not_attached' })).toBe(
          'Stored, but not in force: this board is not attached to a network.',
        );
        expect(statusLine({ ...NOT_LEADER, reason: 'not_running' })).toBe(
          'Stored, but not in force: Thread does not run on this board.',
        );
      });
    });
    describe('On active false with an unknown reason', () => {
      it('says only "Stored, but not in force."', () => {
        expect(statusLine({ ...NOT_LEADER, reason: 'something_new' })).toBe(
          'Stored, but not in force.',
        );
        expect(statusLine({ capacity: 16, bans: [], active: false })).toBe(
          'Stored, but not in force.',
        );
      });
    });
    describe('On a reason that is a name on Object.prototype', () => {
      it('says only "Stored, but not in force."', () => {
        for (const reason of ['constructor', 'toString', '__proto__']) {
          expect(statusLine({ ...NOT_LEADER, reason })).toBe('Stored, but not in force.');
        }
      });
    });
    describe('On partial true', () => {
      it('says it is not known whether the list is in force', () => {
        expect(statusLine(PARTIAL)).toBe(
          'The board was busy, so it is not known whether the list is in force.',
        );
      });
    });
  });

  describe('rowView', () => {
    describe('On an entry with router_id', () => {
      it('has routerNow true', () => {
        expect(rowView(ban({ router_id: 12 }), null).routerNow).toBe(true);
        expect(rowView(ban({ router_id: 0 }), null).routerNow).toBe(true);
      });
      it('has routerNow false without it', () => {
        expect(rowView(ban(), null).routerNow).toBe(false);
      });
    });
    describe('On last_refused_s present', () => {
      it('gives the age text', () => {
        expect(rowView(ban({ last_refused_s: 41 }), null).last).toBe('41 s ago');
        expect(rowView(ban({ last_refused_s: 720 }), null).last).toBe('12 min ago');
      });
      it('gives the refusal count as a figure', () => {
        expect(rowView(ban({ refused: 2 }), null).refused).toBe('2');
      });
    });
    describe('On last_refused_s absent', () => {
      it('gives "never"', () => {
        expect(rowView(ban(), null).last).toBe('never');
      });
    });
    describe('On a name from the caller', () => {
      it('gives that name and generic false', () => {
        const v = rowView(ban(), 'Kitchen sensor');
        expect(v.name).toBe('Kitchen sensor');
        expect(v.generic).toBe(false);
      });
    });
    describe('On no name', () => {
      it('gives "Unknown" and generic true', () => {
        const v = rowView(ban(), null);
        expect(v.name).toBe('Unknown');
        expect(v.generic).toBe(true);
      });
    });
  });

  describe('addedText', () => {
    describe('On a reply without released', () => {
      it('says "Banned."', () => {
        expect(addedText(reply())).toBe('Banned.');
      });
    });
    describe('On released true', () => {
      it('says "Banned and demoted."', () => {
        expect(addedText(reply({ released: true }))).toBe('Banned and demoted.');
      });
    });
    describe('On released false with each documented detail', () => {
      it.each([
        ['not leader', 'this board does not lead the network'],
        [
          'router id not known',
          'the board does not know its router ID. Remove the ban, load the topology and ban it again from there',
        ],
        ['router id not in use', 'it is no router now'],
        [
          'router id belongs to another device',
          'the router ID belongs to another device now. Load the topology again',
        ],
        ['busy', 'the board was busy. Remove the ban and add it again to retry'],
      ])('gives the sentence for "%s"', (detail, sentence) => {
        expect(addedText(reply({ released: false, detail }))).toBe(
          `Banned. Not demoted: ${sentence}`,
        );
      });
    });
    describe('On released false with another detail', () => {
      it("gives the board's text as it is", () => {
        expect(addedText(reply({ released: false, detail: 'InvalidState' }))).toBe(
          'Banned. Not demoted: InvalidState',
        );
      });
    });
    describe('On a detail that is a name on Object.prototype', () => {
      it("gives the board's text as it is", () => {
        for (const detail of ['constructor', 'toString', '__proto__']) {
          expect(addedText(reply({ released: false, detail }))).toBe(
            `Banned. Not demoted: ${detail}`,
          );
        }
      });
    });
  });

  describe('refusalText', () => {
    describe('On 400 invalid_config with field ext_address', () => {
      it("says it is the board's own address", () => {
        expect(refusalText(failure(400, 'invalid_config', { field: 'ext_address' }), 16)).toBe(
          "This is the board's own address.",
        );
      });
    });
    describe('On 409 list_full', () => {
      it('gives the capacity the list gave', () => {
        expect(refusalText(failure(409, 'list_full'), 16)).toBe('The list is full (16).');
        expect(refusalText(failure(409, 'list_full'), 8)).toBe('The list is full (8).');
      });
    });
    describe('On any other failure', () => {
      it('gives the text of errorMessage()', () => {
        const r = failure(500, 'storage_failed');
        expect(refusalText(r, 16)).toBe(errorMessage(r));
        const other = failure(400, 'invalid_config', { field: 'release' });
        expect(refusalText(other, 16)).toBe(errorMessage(other));
      });
    });
  });

  describe('isBanned', () => {
    describe('On an address in the list, in either case', () => {
      it('is true', () => {
        expect(isBanned(IN_FORCE, 'f4ce36a1b2c3d4e5')).toBe(true);
        expect(isBanned(IN_FORCE, 'F4CE36A1B2C3D4E5')).toBe(true);
      });
    });
    describe('On null or an address not in the list', () => {
      it('is false', () => {
        expect(isBanned(null, 'f4ce36a1b2c3d4e5')).toBe(false);
        expect(isBanned(IN_FORCE, null)).toBe(false);
        expect(isBanned(IN_FORCE, '1111111111111111')).toBe(false);
        expect(isBanned(EMPTY, 'f4ce36a1b2c3d4e5')).toBe(false);
      });
    });
  });
});
