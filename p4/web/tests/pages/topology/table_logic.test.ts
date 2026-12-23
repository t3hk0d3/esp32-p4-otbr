import { describe, expect, it } from 'vitest';
import type { SrpServer, TopologyResult } from '../../../src/api/types';
import { buildModel, type Model } from '../../../src/pages/topology/names';
import {
  chipCounts,
  emptyText,
  rowView,
  srpHint,
  srpWarning,
} from '../../../src/pages/topology/table_logic';
import { R, routers, SV, TR } from './fixtures';
import { STACK_SL } from './srp_fixtures';

/** The model of `result`, built as the page builds it. */
function modelOf(result: TopologyResult, names: Record<string, string> = {}): Model {
  const m = buildModel(result, names, null);
  if (!m) throw new Error('no model');
  return m;
}

/** The row of device `id` in the model of `result`. */
function row(
  result: TopologyResult,
  id: string,
  names: Record<string, string> = {},
  banned = false,
) {
  const m = modelOf(result, names);
  const d = m.byId.get(id);
  if (!d) throw new Error(`no device ${id}`);
  return rowView(m, d, banned);
}

/** R with `edit` applied to a fresh copy of its routers. */
function withRouters(edit: (list: ReturnType<typeof routers>) => void): TopologyResult {
  const list = routers();
  edit(list);
  return { ...R, routers: list };
}

/** SV with other SRP servers. */
const servers = (list: SrpServer[]): TopologyResult => ({ ...SV, srp_servers: list });

describe('table_logic', () => {
  describe('chipCounts', () => {
    describe('On fixture R', () => {
      it('is {all: 13, routers: 6, end: 7, sleepy: 5}', () => {
        expect(chipCounts(modelOf(R))).toEqual({ all: 13, routers: 6, end: 7, sleepy: 5 });
      });
    });
  });

  describe('rowView', () => {
    describe('On a listed device', () => {
      it('has banned true', () => {
        expect(row(R, 'r9', {}, true).banned).toBe(true);
      });
    });

    describe('On a device not listed', () => {
      it('has banned false', () => {
        expect(row(R, 'r9').banned).toBe(false);
      });
    });

    describe('On this board as a router', () => {
      it('has badge "This board", type "Border router", via "3 router neighbors" (the paired links, not its own list), lqi "–" and the sub line "0x8800 · <ext address>"', () => {
        const v = row(R, 'r34');
        expect(v.badge).toBe('This board');
        expect(v.type).toBe('Border router');
        expect(v.via).toBe('3 router neighbors');
        expect(v.lqi).toEqual({ text: '–', tone: null });
        expect(v.sub).toBe('0x8800 · bb00000000008800');
      });
    });

    describe('On a router with one link, and on one with none', () => {
      it('has via "1 router neighbor", and "0 router neighbors"', () => {
        expect(row(SV, 'r4').via).toBe('1 router neighbor');
        expect(row(R, 'r53').via).toBe('0 router neighbors');
      });
    });

    describe('On a leader that is not this board', () => {
      it('has badge "Leader" and type "Router"', () => {
        const v = row(R, 'r9');
        expect(v.badge).toBe('Leader');
        expect(v.type).toBe('Router');
      });
    });

    describe('On a stub', () => {
      it('has type "Router (no answer)" and the sub line "0xdc00 · –"', () => {
        const v = row(R, 'r55');
        expect(v.type).toBe('Router (no answer)');
        expect(v.sub).toBe('0xdc00 · –');
      });
    });

    describe('On an end device', () => {
      it("is a child row; via is its parent's display name; lqi is its lq_in with that quality's tone", () => {
        const v = row(R, `c${0x5c02}`);
        expect(v.child).toBe(true);
        expect(v.via).toBe('Unknown 0x5c00');
        expect(v.lqi).toEqual({ text: '2', tone: 'warn' });
        expect(row(R, `c${0x2401}`).lqi).toEqual({ text: '3', tone: 'ok' });
      });
    });

    describe('On an end device without lq_in', () => {
      it('has lqi "–" without a tone', () => {
        const result = withRouters((list) => {
          const kid = list[0]?.children?.[0];
          if (kid) delete (kid as { lq_in?: number }).lq_in;
        });
        expect(row(result, `c${0x2401}`).lqi).toEqual({ text: '–', tone: null });
      });
    });

    describe('On a router whose link to the board carries transport', () => {
      it('has the transport parts "15.4 90% · TREL 22%, sends over 15.4" with only "22%" low', () => {
        const parts = row(TR, 'r9').transport;
        expect(parts.map((p) => p.text).join('')).toBe('15.4 90% · TREL 22%, sends over 15.4');
        expect(parts.filter((p) => p.low).map((p) => p.text)).toEqual(['22%']);
      });
    });

    describe("On the board's own row, and on a router without transport", () => {
      it('has no transport parts', () => {
        expect(row(TR, 'r34').transport).toEqual([]);
        expect(row(TR, 'r23').transport).toEqual([]);
      });
    });

    describe('On a generic name, and on the same device with a nickname', () => {
      it('is unnamed, and is not', () => {
        expect(row(R, 'r23').unnamed).toBe(true);
        const named = row(R, 'r23', { aa00000000005c00: 'Hallway' });
        expect(named.unnamed).toBe(false);
        expect(named.name).toBe('Hallway');
      });
    });

    describe('On an ESPHome device, a Matter device, a border router', () => {
      it('has the kind lines of B 4.6', () => {
        expect(row(SV, 'r25').kind).toBe('ESPHome 2026.7.4 · esp32-c6-devkitc-1');
        expect(row(SV, 'r12').kind).toBe('Matter · 2 fabrics');
        expect(row(SV, 'r4').kind).toBe('Border router · Home Assistant · Thread 1.4.0');
      });
    });

    describe('On this board (its own host has no services)', () => {
      it('has no kind line', () => {
        expect(row(SV, 'r26').kind).toBe('');
      });
    });

    describe('On an end device with only a stack string, and on one with an SRP kind too', () => {
      it('has "Silicon Labs EFR32", and the SRP kind ("Matter · 2 fabrics")', () => {
        const kid = (rloc16: number, ext: string) => ({
          rloc16,
          ext_address: ext,
          mode: { rx_on_when_idle: true },
          lq_in: 3,
          addresses: [],
          info: { state: 'answered', thread_stack_version: STACK_SL },
        });
        const list = structuredClone(SV.routers);
        const parent = list[2];
        if (!parent) throw new Error('no router 25');
        parent.children = [kid(0x6401, 'acebe6fffe0bffa4'), kid(0x6402, 'fef6e5e01729ff7f')];
        const result = { ...SV, routers: list };
        expect(row(result, `c${0x6401}`).kind).toBe('Silicon Labs EFR32');
        expect(row(result, `c${0x6402}`).kind).toBe('Matter · 2 fabrics');
      });
    });

    describe('On a device named by its device info', () => {
      it('has that name', () => {
        const result = withRouters((list) => {
          const r23 = list[1];
          if (r23)
            r23.info = { state: 'answered', vendor_name: 'Nordic', vendor_model: 'nRF52840' };
        });
        expect(row(result, 'r23').name).toBe('Nordic nRF52840');
      });
    });

    describe('On global and ULA addresses', () => {
      it('lists one line each, tagged "Global" or "ULA"', () => {
        const result = withRouters((list) => {
          const board = list[2];
          if (board) board.addresses = [...(board.addresses ?? []), 'fd7a:91c3:22e0:1::8800'];
        });
        expect(row(result, 'r34').addresses).toEqual([
          { tag: 'Global', addr: '2001:db8:4a2:1::1' },
          { tag: 'ULA', addr: 'fd7a:91c3:22e0:1::8800' },
        ]);
        expect(row(result, 'r34').addressNote).toBeNull();
      });
    });

    describe('On no routable address', () => {
      it('has the note "Not reported" (muted) when it did not report its addresses, else "None yet" (warn)', () => {
        expect(row(R, `c${0x5c01}`).addresses).toEqual([]);
        expect(row(R, `c${0x5c01}`).addressNote).toEqual({ text: 'Not reported', tone: 'muted' });
        expect(row(R, `c${0x5c02}`).addressNote).toEqual({ text: 'None yet', tone: 'warn' });
      });
    });
  });

  describe('emptyText', () => {
    describe('On the search text "zzz"', () => {
      it('is "No device matches \'zzz\'"', () => {
        expect(emptyText('zzz')).toBe("No device matches 'zzz'");
        expect(emptyText('  zzz ')).toBe("No device matches 'zzz'");
      });
    });

    describe('On no search text', () => {
      it('is "No devices of this kind."', () => {
        expect(emptyText('')).toBe('No devices of this kind.');
        expect(emptyText('   ')).toBe('No devices of this kind.');
      });
    });
  });

  describe('srpHint', () => {
    describe('On two servers (fixture SV)', () => {
      it('is "Service records from 2 SRP servers: this board (4 devices) and Home Assistant OpenThread Border Router #0EE6 (2 devices)."', () => {
        expect(srpHint(modelOf(SV))).toBe(
          'Service records from 2 SRP servers: this board (4 devices) and Home Assistant OpenThread Border Router #0EE6 (2 devices).',
        );
      });
    });

    describe('On one server with one device', () => {
      it('is "Service records from 1 SRP server: this board (1 device)."', () => {
        const m = modelOf(
          servers([{ rloc16: 0x6800, this_board: true, state: 'answered', hosts: 1 }]),
        );
        expect(srpHint(m)).toBe('Service records from 1 SRP server: this board (1 device).');
      });
    });

    describe('On a result without srp_servers', () => {
      it('is ""', () => {
        expect(srpHint(modelOf(R))).toBe('');
      });
    });
  });

  describe('srpWarning', () => {
    describe('On a server in no_answer', () => {
      it('is "<Server name>\'s SRP server didn\'t answer, so the devices registered there show without names."', () => {
        const m = modelOf(servers([{ rloc16: 0x1000, state: 'no_answer', hosts: 0 }]));
        expect(srpWarning(m)).toBe(
          "Home Assistant OpenThread Border Router #0EE6's SRP server didn't answer, so the devices registered there show without names.",
        );
      });
    });

    describe('On a server in cut_short that matches no device', () => {
      it('is "Router 0x7400\'s SRP server\'s answer was cut short, so some devices registered there may be missing."', () => {
        const m = modelOf(servers([{ rloc16: 0x7400, state: 'cut_short', hosts: 3 }]));
        expect(srpWarning(m)).toBe(
          "Router 0x7400's SRP server's answer was cut short, so some devices registered there may be missing.",
        );
      });
    });

    describe("On this board's server in no_answer", () => {
      it('starts "This board\'s SRP server"', () => {
        const m = modelOf(servers([{ rloc16: 0x6800, this_board: true, state: 'no_answer' }]));
        expect(srpWarning(m).startsWith("This board's SRP server")).toBe(true);
      });
    });

    describe('On two such servers', () => {
      it('joins the sentences with one space', () => {
        const m = modelOf(
          servers([
            { rloc16: 0x6800, this_board: true, state: 'no_answer' },
            { rloc16: 0x7400, state: 'cut_short' },
          ]),
        );
        expect(srpWarning(m)).toBe(
          "This board's SRP server didn't answer, so the devices registered there show without names. Router 0x7400's SRP server's answer was cut short, so some devices registered there may be missing.",
        );
      });
    });

    describe('On every server answered, and on no srp_servers', () => {
      it('is ""', () => {
        expect(srpWarning(modelOf(SV))).toBe('');
        expect(srpWarning(modelOf(R))).toBe('');
      });
    });
  });
});
