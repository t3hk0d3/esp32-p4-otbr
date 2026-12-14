import { act, fireEvent, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SrpHost, TopologyResult } from '../../../src/api/types';
import { layout } from '../../../src/pages/topology/layout';
import { badgeText } from '../../../src/pages/topology/model';
import { buildModel, rows } from '../../../src/pages/topology/names';
import { load, model, openDevice, topologyState } from '../../../src/pages/topology/topology_state';
import { R, SV, TR } from './fixtures';
import {
  advance,
  type FakeBoard,
  openTopology,
  scan,
  startHarness,
  stopHarness,
  storageWith,
} from './harness';

// The model and the layout are counted, not replaced: typing in the search box must run neither again.
vi.mock('../../../src/pages/topology/names', async (actual) => {
  const mod = await actual<typeof import('../../../src/pages/topology/names')>();
  return { ...mod, buildModel: vi.fn(mod.buildModel) };
});
vi.mock('../../../src/pages/topology/layout', async (actual) => {
  const mod = await actual<typeof import('../../../src/pages/topology/layout')>();
  return { ...mod, layout: vi.fn(mod.layout) };
});

const s = topologyState;
let board: FakeBoard;
let written: string[];

/** Opens the page with `result` saved and shows it. */
async function showResult(result: TopologyResult): Promise<void> {
  storageWith(result);
  await openTopology();
  fireEvent.click(screen.getByRole('button', { name: 'Show last result' }));
  await advance();
}

const card = () => screen.getByRole('region', { name: 'Devices' });
const rowEls = () => [...card().querySelectorAll('tbody tr')] as HTMLTableRowElement[];
const rowIds = () => rowEls().map((r) => r.getAttribute('data-id'));
const rowOf = (id: string) => {
  const r = card().querySelector(`tbody tr[data-id="${id}"]`);
  if (!r) throw new Error(`no row ${id}`);
  return r as HTMLTableRowElement;
};
const chips = () => within(screen.getByRole('group', { name: 'Show' })).getAllByRole('button');
const chip = (label: string) => {
  const c = chips().find((b) => b.textContent?.startsWith(label));
  if (!c) throw new Error(`no chip ${label}`);
  return c;
};
const search = () => screen.getByRole('searchbox', { name: 'Search devices' }) as HTMLInputElement;
const type = async (text: string) => {
  fireEvent.input(search(), { target: { value: text } });
  await advance();
};
const BANS = 'GET /device/thread/router_bans';
/** The ban list with the leader r9 of R on it. */
const LISTED_R9 = {
  status: 200,
  body: {
    active: true,
    capacity: 16,
    bans: [{ ext_address: 'D61A7C03F4E2B918', refused: 3 }],
  },
};
/** The "Banned" chips of the table. */
const bannedChips = () => within(card()).queryAllByText('Banned');
const cls = (el: Element) => el.getAttribute('class') ?? '';

/** SV with service records as older firmware sent them: no TXT data, and no srp_servers. */
const OLD_FIRMWARE: TopologyResult = (() => {
  const hosts = (SV.srp_hosts as SrpHost[]).map((h) => ({
    ...h,
    services: (h.services ?? []).map(({ instance, type: t, port }) => ({
      instance,
      type: t,
      port,
    })),
  }));
  const { srp_servers: _servers, ...rest } = SV;
  return { ...rest, srp_hosts: hosts as SrpHost[] };
})();

beforeEach(() => {
  board = startHarness();
  written = [];
  vi.mocked(buildModel).mockClear();
  vi.mocked(layout).mockClear();
});
afterEach(() => {
  stopHarness();
  Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
});

describe('DevicesCard', () => {
  describe('On a listed device', () => {
    it('shows a plain "Banned" chip in its row and in no other', async () => {
      board.answer(BANS, LISTED_R9);
      await showResult(R);
      expect(bannedChips()).toHaveLength(1);
      const chip = within(rowOf('r9')).getByText('Banned');
      expect(chip.getAttribute('data-tone')).toBe('plain');
    });

    it('shows the chip when the list arrives after the result, without rebuilding the model or calling layout()', async () => {
      await showResult(R);
      expect(bannedChips()).toHaveLength(0);
      vi.mocked(buildModel).mockClear();
      vi.mocked(layout).mockClear();
      board.answer(BANS, LISTED_R9);
      await advance(10_000);
      expect(bannedChips()).toHaveLength(1);
      expect(buildModel).not.toHaveBeenCalled();
      expect(layout).not.toHaveBeenCalled();
    });
  });

  describe('On a device not listed, or no list read', () => {
    it('shows no "Banned" chip when the list is empty', async () => {
      await showResult(R);
      expect(bannedChips()).toHaveLength(0);
    });

    it('shows no "Banned" chip when the list lists another address', async () => {
      board.answer(BANS, {
        status: 200,
        body: {
          active: true,
          capacity: 16,
          bans: [{ ext_address: '0011223344556677', refused: 0 }],
        },
      });
      await showResult(R);
      expect(bannedChips()).toHaveLength(0);
    });

    it('shows no "Banned" chip when the read failed', async () => {
      board.answer(BANS, { status: 500, body: { error: 'x' } });
      await showResult(R);
      expect(bannedChips()).toHaveLength(0);
    });

    it('shows no "Banned" chip on a 404 and asks no more', async () => {
      board.answer(BANS, { status: 404, body: { error: 'not_found' } });
      await showResult(R);
      await advance(30_000);
      expect(bannedChips()).toHaveLength(0);
      expect(board.count(BANS)).toBe(1);
    });
  });

  describe('On fixture R', () => {
    it('shows the headers Device, Type, Connected via, LQI, Routable addresses and 13 rows in the order of rows()', async () => {
      await showResult(R);
      const heads = within(card())
        .getAllByRole('columnheader')
        .map((h) => h.textContent);
      expect(heads).toEqual(['Device', 'Type', 'Connected via', 'LQI', 'Routable addresses']);
      const m = model.value;
      if (!m) throw new Error('no model');
      expect(rowIds()).toHaveLength(13);
      expect(rowIds()).toEqual(rows(m, 'all', '').map((d) => d.id));
    });

    it('shows the badges "This board" and "Leader" in the plain tone', async () => {
      await showResult(R);
      const m = model.value;
      if (!m) throw new Error('no model');
      const texts = new Set<string>();
      for (const d of m.devices) {
        const text = badgeText(d);
        if (!text) continue;
        texts.add(text);
        expect(within(rowOf(d.id)).getByText(text).getAttribute('data-tone')).toBe('plain');
      }
      expect([...texts].sort()).toEqual(['Leader', 'This board']);
    });

    it('prefixes an end device\'s name with "↳ "', async () => {
      await showResult(R);
      expect(
        within(rowOf(`c${0x2401}`)).getByRole('button', { name: '↳ Unknown 0x2401' }),
      ).toBeTruthy();
      expect(within(rowOf('r9')).getByRole('button', { name: 'Unknown 0x2400' })).toBeTruthy();
    });

    it('shows the chips "All 13", "Routers 6", "End devices 7", "Sleepy 5", the first one pressed', async () => {
      await showResult(R);
      expect(chips().map((c) => c.textContent)).toEqual([
        'All 13',
        'Routers 6',
        'End devices 7',
        'Sleepy 5',
      ]);
      expect(chips().map((c) => c.getAttribute('aria-pressed'))).toEqual([
        'true',
        'false',
        'false',
        'false',
      ]);
    });
  });

  describe('On a click on a name', () => {
    it('opens the dialog for that device', async () => {
      await showResult(R);
      fireEvent.click(within(rowOf('r23')).getByRole('button', { name: 'Unknown 0x5c00' }));
      expect(s.selected.value).toBe('r23');
      expect(s.dialogOpen.value).toBe(true);
    });
  });

  describe('On a selected device', () => {
    it('tints its row only', async () => {
      await showResult(R);
      await act(() => openDevice('r23'));
      const tinted = rowEls()
        .filter((r) => cls(r).includes('selected'))
        .map((r) => r.getAttribute('data-id'));
      expect(tinted).toEqual(['r23']);
    });
  });

  describe('On the chip "Sleepy"', () => {
    it('shows five rows and marks the chip aria-pressed', async () => {
      await showResult(R);
      fireEvent.click(chip('Sleepy'));
      await advance();
      expect(rowEls()).toHaveLength(5);
      expect(chip('Sleepy').getAttribute('aria-pressed')).toBe('true');
      expect(chip('All').getAttribute('aria-pressed')).toBe('false');
    });
  });

  describe('On the search text "kitchen"', () => {
    it('shows one row and no empty text; the chip counts stay', async () => {
      await showResult(R);
      await type('kitchen');
      expect(rowIds()).toEqual([`c${0xa001}`]);
      expect(screen.queryByText(/No device matches|No devices of this kind/)).toBeNull();
      expect(chips().map((c) => c.textContent)).toEqual([
        'All 13',
        'Routers 6',
        'End devices 7',
        'Sleepy 5',
      ]);
    });
  });

  describe('On the search text "zzz"', () => {
    it('shows no rows and "No device matches \'zzz\'" with role status', async () => {
      await showResult(R);
      await type('zzz');
      expect(rowEls()).toHaveLength(0);
      expect(screen.getByText("No device matches 'zzz'").getAttribute('role')).toBe('status');
    });
  });

  describe('On typing in the search box', () => {
    it('does not rebuild the model and does not call layout()', async () => {
      await showResult(R);
      expect(buildModel).toHaveBeenCalled();
      expect(layout).toHaveBeenCalled();
      vi.mocked(buildModel).mockClear();
      vi.mocked(layout).mockClear();
      await type('k');
      await type('ki');
      await type('kitchen');
      expect(rowEls()).toHaveLength(1);
      expect(buildModel).not.toHaveBeenCalled();
      expect(layout).not.toHaveBeenCalled();
    });
  });

  describe('On the search box', () => {
    it('has the label "Search devices" and the placeholder "Search name, RLOC16 or address"', async () => {
      await showResult(R);
      expect(search().getAttribute('placeholder')).toBe('Search name, RLOC16 or address');
    });
  });

  describe('On a click on an address', () => {
    it('puts that address on the clipboard', async () => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (t: string) => {
            written.push(t);
          },
        },
        configurable: true,
      });
      await showResult(R);
      expect(within(rowOf('r34')).queryByRole('button', { name: 'Copy' })).toBeNull();
      fireEvent.click(within(rowOf('r34')).getByRole('button', { name: '2001:db8:4a2:1::1' }));
      await advance();
      expect(written).toEqual(['2001:db8:4a2:1::1']);
    });
  });

  describe('On a low TREL figure in "Connected via"', () => {
    it('gives only "22%" the fault tone', async () => {
      await showResult(TR);
      const faults = [...card().querySelectorAll('td *')]
        .filter((el) => cls(el).includes('fault'))
        .map((el) => el.textContent);
      expect(faults).toEqual(['22%']);
      expect(rowOf('r9').textContent).toContain('15.4 90% · TREL 22%, sends over 15.4');
    });
  });

  describe('On a host named <b>"x"</b>', () => {
    it('shows "↳ <b>"x"</b>" as text; the table holds no <b> element', async () => {
      await showResult(R);
      expect(
        within(rowOf(`c${0x8802}`)).getByRole('button', { name: '↳ <b>"x"</b>' }),
      ).toBeTruthy();
      expect(card().querySelector('b')).toBeNull();
    });
  });

  describe('On a result with srp_servers', () => {
    it('shows the hint, and the warning with role status when a server did not answer', async () => {
      await showResult({
        ...SV,
        srp_servers: [
          { rloc16: 0x6800, this_board: true, state: 'answered', hosts: 4 },
          { rloc16: 0x7400, state: 'no_answer', hosts: 0 },
        ],
      });
      expect(
        screen.getByText(
          'Service records from 2 SRP servers: this board (4 devices) and router 0x7400 (0 devices).',
        ),
      ).toBeTruthy();
      const warning = screen.getByText(
        "Router 0x7400's SRP server didn't answer, so the devices registered there show without names.",
      );
      expect(warning.getAttribute('role')).toBe('status');
    });
  });

  describe('On a result from older firmware (no srp_servers, services without TXT)', () => {
    it('shows no kind line, no hint and no warning; names from host names still show', async () => {
      await showResult(OLD_FIRMWARE);
      expect(card().textContent).not.toContain('ESPHome');
      expect(card().textContent).not.toContain('Matter ·');
      expect(card().textContent).not.toContain('Border router ·');
      expect(screen.queryByText(/Service records from/)).toBeNull();
      expect(screen.queryByText(/SRP server/)).toBeNull();
      expect(within(rowOf('r25')).getByRole('button', { name: 'c6-thread-test' })).toBeTruthy();
    });
  });

  describe('On a new result', () => {
    it('keeps the filter', async () => {
      await showResult(R);
      fireEvent.click(chip('Sleepy'));
      await advance();
      board.queue('POST /device/topology', scan({ state: 'done', age_s: 0, result: R }));
      await act(() => load());
      await advance();
      expect(s.shown.value?.live).toBe(true);
      expect(chip('Sleepy').getAttribute('aria-pressed')).toBe('true');
      expect(rowEls()).toHaveLength(5);
    });
  });

  describe('On a phone', () => {
    it('gives every cell its column name, for the stacked card', async () => {
      await showResult(R);
      for (const r of rowEls()) {
        expect([...r.cells].map((c) => c.getAttribute('data-label'))).toEqual([
          'Device',
          'Type',
          'Connected via',
          'LQI',
          'Routable addresses',
        ]);
      }
    });
  });
});
