import { act, cleanup, fireEvent, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SrpHost, TopologyResult } from '../../../src/api/types';
import { chips, facts } from '../../../src/pages/topology/dialog_logic';
import { badgeText } from '../../../src/pages/topology/model';
import { nameOf } from '../../../src/pages/topology/names';
import {
  lit,
  model,
  resetTopology,
  showLast,
  topologyState,
} from '../../../src/pages/topology/topology_state';
import { stubDialog } from '../../ui/dialog_stub';
import { IR, R, SV, TR } from './fixtures';
import {
  advance,
  type FakeBoard,
  installStorage,
  openTopology,
  savedJson,
  startHarness,
  stopHarness,
  storageWith,
} from './harness';
import { BOLD_TXT, svc } from './srp_fixtures';

const s = topologyState;
let board: FakeBoard;

type ExecDoc = Document & { execCommand?: (cmd: string) => boolean };

/** Opens the page with `result` saved and shows it. */
async function showResult(result: TopologyResult): Promise<void> {
  storageWith(result);
  await openTopology();
  fireEvent.click(screen.getByRole('button', { name: 'Show last result' }));
  await advance();
}

/** Unmounts the page, forgets its state and shows `result` instead. */
async function reshow(result: TopologyResult): Promise<void> {
  act(() => cleanup());
  resetTopology();
  await showResult(result);
}

const card = () => screen.getByRole('region', { name: 'Devices' });
const nameButton = (id: string) => {
  const b = card().querySelector(`tbody tr[data-id="${id}"] button`);
  if (!b) throw new Error(`no row ${id}`);
  return b as HTMLButtonElement;
};

/** Clicks the table name of device `id`, with focus on it first as a real click gives. */
async function openFromTable(id: string): Promise<HTMLButtonElement> {
  const b = nameButton(id);
  b.focus();
  fireEvent.click(b);
  await advance();
  return b;
}

const dialogEl = () => {
  const d = document.querySelector('dialog');
  if (!d) throw new Error('no dialog');
  return d as HTMLDialogElement;
};
const isOpen = () => dialogEl().hasAttribute('open');
const inDialog = () => within(dialogEl());
const title = () => dialogEl().querySelector('h2')?.textContent;
const cls = (el: Element | null | undefined) => el?.getAttribute('class') ?? '';

/** The <dd> of fact `label`. */
function factValue(label: string): HTMLElement {
  const dt = [...dialogEl().querySelectorAll('dt')].find((x) => x.textContent === label);
  const dd = dt?.nextElementSibling;
  if (!dd) throw new Error(`no fact ${label}`);
  return dd as HTMLElement;
}

/** The lines under the column heading `heading` ("Router neighbors", "Children"). */
function columnLines(heading: string): HTMLElement[] {
  const h = inDialog().getByRole('heading', { name: heading });
  return [...(h.nextElementSibling?.querySelectorAll('li') ?? [])] as HTMLElement[];
}

const tables = () => [...dialogEl().querySelectorAll('table')];
const mapNode = (id: string) => {
  const el = document.querySelector(`svg [data-id="${id}"]`);
  if (!el) throw new Error(`no node ${id}`);
  return el as SVGGElement;
};

/** SV with the ESPHome host's API record carrying odd TXT entries (markup, a key without value). */
const BOLD: TopologyResult = {
  ...SV,
  srp_hosts: (SV.srp_hosts as SrpHost[]).map((h) =>
    h.name === 'c6-thread-test'
      ? { ...h, services: [svc('c6-thread-test', '_esphomelib._tcp', 6053, 26624, BOLD_TXT)] }
      : h,
  ),
};

/** SV with an RLOC address on every router, so router 4's dialog has internal addresses as well as raw records. */
const INTERNAL: TopologyResult = {
  ...SV,
  routers: SV.routers.map((r) => ({
    ...r,
    addresses: [...(r.addresses ?? []), `fdde:ad00:beef::ff:fe00:${(r.rloc16 ?? 0).toString(16)}`],
  })),
};

beforeEach(() => {
  stubDialog();
  board = startHarness();
});
afterEach(() => {
  stopHarness();
  Reflect.deleteProperty(document, 'execCommand');
  Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
});

describe('DeviceDialog', () => {
  describe('On a listed device', () => {
    it('shows a plain "Banned" chip', async () => {
      board.answer('GET /device/thread/router_bans', {
        status: 200,
        body: {
          active: true,
          capacity: 16,
          bans: [{ ext_address: 'D61A7C03F4E2B918', refused: 3 }],
        },
      });
      await showResult(R);
      await openFromTable('r9');
      expect(inDialog().getByText('Banned').getAttribute('data-tone')).toBe('plain');
    });
  });

  describe('On a device not listed, or no list read', () => {
    it('shows no "Banned" chip', async () => {
      await showResult(R);
      await openFromTable('r9');
      expect(inDialog().queryByText('Banned')).toBeNull();
    });

    it('shows no "Banned" chip on a 404', async () => {
      board.answer('GET /device/thread/router_bans', { status: 404, body: { error: 'not_found' } });
      await showResult(R);
      await openFromTable('r9');
      expect(inDialog().queryByText('Banned')).toBeNull();
    });
  });

  describe('On a device', () => {
    it('shows its name as the title, its chips, its facts and "Addresses"', async () => {
      await showResult(R);
      await openFromTable('r9');
      const m = model.value;
      const d = m?.byId.get('r9');
      if (!m || !d) throw new Error('no model');
      expect(isOpen()).toBe(true);
      expect(screen.getByRole('dialog', { name: nameOf(m, d) })).toBe(dialogEl());
      for (const chip of chips(m, d, false)) expect(inDialog().getByText(chip)).toBeTruthy();
      const labels = [...dialogEl().querySelectorAll('dt')].map((x) => x.textContent);
      expect(labels).toEqual(facts(m, d).map((f) => f.label));
      expect(inDialog().getByRole('heading', { name: 'Addresses' })).toBeTruthy();
    });
  });

  describe('On this board, and on the leader', () => {
    it('shows every chip in the plain tone, the badge included', async () => {
      await showResult(R);
      const m = model.value;
      if (!m) throw new Error('no model');
      const badged = m.devices.filter((d) => badgeText(d));
      expect(badged.map((d) => badgeText(d)).sort()).toEqual(['Leader', 'This board']);
      for (const d of badged) {
        await openFromTable(d.id);
        const tones = chips(m, d, false).map((c) =>
          inDialog().getByText(c).getAttribute('data-tone'),
        );
        expect(tones).toEqual(chips(m, d, false).map(() => 'plain'));
        fireEvent.click(inDialog().getByRole('button', { name: 'Close' }));
        await advance();
      }
    });
  });

  describe('On a router, and on an end device', () => {
    it('shows the columns "Router neighbors" and "Children", and neither', async () => {
      await showResult(R);
      await openFromTable('r9');
      expect(inDialog().getByRole('heading', { name: 'Router neighbors' })).toBeTruthy();
      expect(inDialog().getByRole('heading', { name: 'Children' })).toBeTruthy();
      await openFromTable('c9217');
      expect(inDialog().queryByRole('heading', { name: 'Router neighbors' })).toBeNull();
      expect(inDialog().queryByRole('heading', { name: 'Children' })).toBeNull();
    });
  });

  describe('On a neighbour line of the leader of TR', () => {
    it('reads as its parts joined, with the low TREL figure in the fault tone', async () => {
      await showResult(TR);
      await openFromTable('r9');
      const line = columnLines('Router neighbors')[1];
      expect(line?.textContent).toBe(
        'This border router LQI 3 15.4 90% · TREL 22%, sends over 15.4 link quality includes TREL frames',
      );
      const low = [...(line?.querySelectorAll('span') ?? [])].find((x) => x.textContent === '22%');
      expect(cls(low)).toContain('fault');
    });
  });

  describe('On the "Services" fact of the ESPHome device', () => {
    it('reads "Web server _http._tcp port 80 Open" on its second line, with Open a link to a new tab', async () => {
      await showResult(SV);
      await openFromTable('r25');
      const line = factValue('Services').children[1];
      expect(line?.textContent).toBe('Web server _http._tcp port 80 Open');
      const open = within(line as HTMLElement).getByRole('link', { name: 'Open' });
      expect(open.getAttribute('href')).toBe('http://[fd87:9b49:8264:1:c158:979b:6560:a15f]:80/');
      expect(open.getAttribute('target')).toBe('_blank');
      expect(open.getAttribute('rel')).toBe('noopener');
    });
  });

  describe('On a part that opens a device (a neighbour, a child, "Parent", the server in "Registered with")', () => {
    it('switches the dialog to that device; it stays open', async () => {
      await showResult(R);
      await openFromTable('r9');
      fireEvent.click(
        within(columnLines('Router neighbors')[0] as HTMLElement).getByRole('button'),
      );
      await advance();
      expect([s.selected.value, isOpen()]).toEqual(['r23', true]);
      fireEvent.click(within(columnLines('Children')[0] as HTMLElement).getByRole('button'));
      await advance();
      expect([s.selected.value, isOpen()]).toEqual(['c23553', true]);
      fireEvent.click(within(factValue('Parent')).getByRole('button'));
      await advance();
      expect([s.selected.value, isOpen()]).toEqual(['r23', true]);
      expect(title()).toBe('Unknown 0x5c00');

      await reshow(SV);
      await openFromTable('r12');
      fireEvent.click(within(factValue('Registered with')).getByRole('button'));
      await advance();
      expect([s.selected.value, isOpen()]).toEqual(['r4', true]);
    });
  });

  describe('On "Close", Esc, and a click outside', () => {
    it('closes; focus goes back to where it was', async () => {
      await showResult(R);
      const close = [
        () => fireEvent.click(inDialog().getByRole('button', { name: 'Close' })),
        () => fireEvent(dialogEl(), new Event('cancel', { cancelable: true })),
        () => fireEvent.click(dialogEl()),
      ];
      for (const closeIt of close) {
        const opener = await openFromTable('r40');
        inDialog().getByRole('button', { name: 'Close' }).focus();
        closeIt();
        await advance();
        expect(isOpen()).toBe(false);
        expect(document.activeElement).toBe(opener);
      }
    });
  });

  describe('On Esc after opening from a map node', () => {
    it('closes; the device it showed is still lit on the map', async () => {
      await showResult(R);
      fireEvent.click(mapNode('r40'));
      await advance();
      expect(isOpen()).toBe(true);
      // Esc reaches the page as a keydown before the dialog's cancel event.
      fireEvent.keyDown(dialogEl(), { key: 'Escape' });
      fireEvent(dialogEl(), new Event('cancel', { cancelable: true }));
      await advance();
      expect(isOpen()).toBe(false);
      expect(s.kept.value).toBe('r40');
      expect(cls(mapNode('r40'))).not.toContain('dimmed');
      expect(cls(mapNode('r23'))).toContain('dimmed');
    });
  });

  describe('On "Show on map" from a dialog opened in the table', () => {
    async function showOnMapFromTable() {
      await showResult(R);
      const calls: { target: Element; focused: Element | null; opts: unknown }[] = [];
      const scroll = vi.fn(function (this: Element, opts?: unknown) {
        calls.push({ target: this, focused: document.activeElement, opts });
      });
      Element.prototype.scrollIntoView = scroll;
      await openFromTable('r40');
      // The stand-in showModal() leaves focus where it was; a real one moves it into the dialog.
      const button = inDialog().getByRole('button', { name: 'Show on map' });
      button.focus();
      // The last key was Tab: focus that arrived by Tab would light a node.
      fireEvent.keyDown(document, { key: 'Tab' });
      fireEvent.click(button);
      await advance(1000);
      return calls;
    }

    it('closes the dialog', async () => {
      await showOnMapFromTable();
      expect(isOpen()).toBe(false);
    });

    it("moves focus to the device's node on the map", async () => {
      await showOnMapFromTable();
      expect(document.activeElement).toBe(mapNode('r40'));
    });

    it('scrolls the map card into view once, after focus is on the node', async () => {
      const calls = await showOnMapFromTable();
      expect(calls).toHaveLength(1);
      expect(calls[0]?.target.contains(screen.getByRole('region', { name: 'Map' }))).toBe(true);
      expect(calls[0]?.focused).toBe(mapNode('r40'));
      expect(calls[0]?.opts).toEqual({ behavior: 'smooth', block: 'start' });
    });

    it('lights the kept device; that focus does not count as keyboard focus', async () => {
      await showOnMapFromTable();
      expect(s.focused.value).toBeNull();
      expect(lit.value.device).toBe(s.kept.value);
      expect(s.kept.value).toBe('r40');
    });
  });

  describe('On a record without TXT entries, and on a key without a value', () => {
    it('shows "No TXT entries" across the table, and "no value" in the muted tone', async () => {
      await showResult(SV);
      await openFromTable('r25');
      fireEvent.click(inDialog().getByRole('button', { name: 'Show raw records (2)' }));
      await advance();
      const empty = within(tables()[1] as HTMLElement).getByText('No TXT entries');
      expect(empty.getAttribute('colspan')).toBe('2');
      expect(cls(empty)).toContain('muted');

      await reshow(BOLD);
      await openFromTable('r25');
      fireEvent.click(inDialog().getByRole('button', { name: 'Show raw records (1)' }));
      await advance();
      const noValue = within(tables()[0] as HTMLElement).getByText('no value');
      expect(cls(noValue)).toContain('muted');
    });
  });

  describe('On "Rename"', () => {
    it('shows the form with the current nickname (empty without one) and focuses the input (maxlength 64)', async () => {
      installStorage({
        'topology:last': savedJson(R, 0),
        'topology:names': JSON.stringify({ d61a7c03f4e2b918: 'Hall light' }),
      });
      await openTopology();
      fireEvent.click(screen.getByRole('button', { name: 'Show last result' }));
      await advance();
      for (const [id, nick] of [
        ['r9', 'Hall light'],
        ['r40', ''],
      ] as const) {
        await openFromTable(id);
        fireEvent.click(inDialog().getByRole('button', { name: 'Rename' }));
        await advance();
        const input = inDialog().getByLabelText(
          'Name for this device (kept in this browser only)',
        ) as HTMLInputElement;
        expect(input.value).toBe(nick);
        expect(document.activeElement).toBe(input);
        expect(input.getAttribute('maxlength')).toBe('64');
        expect(inDialog().queryByRole('button', { name: 'Rename' })).toBeNull();
        fireEvent.click(inDialog().getByRole('button', { name: 'Close' }));
        await advance();
      }
    });
  });

  describe('On "Save", and on Enter in the input', () => {
    it('renames: the title, the table row, the map label and the "Connected via" cell of its children change', async () => {
      await showResult(R);
      for (const [nick, how] of [
        ['Hall light', 'save'],
        ['Porch', 'enter'],
      ] as const) {
        await openFromTable('r40');
        fireEvent.click(inDialog().getByRole('button', { name: 'Rename' }));
        await advance();
        const input = inDialog().getByLabelText(
          'Name for this device (kept in this browser only)',
        ) as HTMLInputElement;
        fireEvent.input(input, { target: { value: nick } });
        if (how === 'save') fireEvent.click(inDialog().getByRole('button', { name: 'Save' }));
        else fireEvent.submit(input.form as HTMLFormElement);
        await advance();
        expect(title()).toBe(nick);
        expect(nameButton('r40').textContent).toBe(nick);
        expect(mapNode('r40').textContent).toContain(nick);
        const via = card().querySelector(
          'tbody tr[data-id="c40961"] td[data-label="Connected via"]',
        );
        expect(via?.textContent).toContain(nick);
        fireEvent.click(inDialog().getByRole('button', { name: 'Close' }));
        await advance();
      }
    });
  });

  describe('On a browser that cannot save', () => {
    it('shows "This browser can\'t save names. They last until the page is reloaded."', async () => {
      installStorage({}, 'throws');
      await openTopology();
      s.last.value = { savedAt: 0, result: R };
      act(() => showLast());
      await advance();
      await openFromTable('r40');
      fireEvent.click(inDialog().getByRole('button', { name: 'Rename' }));
      await advance();
      expect(
        inDialog().getByText(
          "This browser can't save names. They last until the page is reloaded.",
        ),
      ).toBeTruthy();
    });
  });

  describe('On a stub', () => {
    it('has no "Rename" button', async () => {
      await showResult(R);
      await openFromTable('r55');
      expect(inDialog().queryByRole('button', { name: 'Rename' })).toBeNull();
    });
  });

  describe('On "Show raw records (2)" twice', () => {
    it('shows two tables and "Hide raw records", then closes them', async () => {
      await showResult(SV);
      await openFromTable('r25');
      fireEvent.click(inDialog().getByRole('button', { name: 'Show raw records (2)' }));
      await advance();
      expect(tables()).toHaveLength(2);
      const hide = inDialog().getByRole('button', { name: 'Hide raw records' });
      expect(hide.getAttribute('aria-expanded')).toBe('true');
      fireEvent.click(hide);
      await advance();
      expect(tables()).toHaveLength(0);
      expect(inDialog().getByRole('button', { name: 'Show raw records (2)' })).toBeTruthy();
    });
  });

  describe('On the next device', () => {
    it('starts with the raw records closed and the internal addresses hidden', async () => {
      await showResult(INTERNAL);
      await openFromTable('r4');
      fireEvent.click(inDialog().getByRole('button', { name: /^Show raw records/ }));
      fireEvent.click(inDialog().getByRole('button', { name: /^Show internal addresses/ }));
      await advance();
      expect(tables().length).toBeGreaterThan(0);
      expect(inDialog().getByRole('button', { name: 'Hide internal addresses' })).toBeTruthy();
      fireEvent.click(
        within(columnLines('Router neighbors')[0] as HTMLElement).getByRole('button'),
      );
      await advance();
      expect(s.selected.value).toBe('r26');
      expect(tables()).toHaveLength(0);
      expect(inDialog().queryByRole('button', { name: 'Hide internal addresses' })).toBeNull();
      expect(inDialog().getByRole('button', { name: /^Show internal addresses/ })).toBeTruthy();
    });
  });

  describe('On a click on an address', () => {
    it('copies it with the dialog as the host of the fallback', async () => {
      Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
      const hosts: (Element | null)[] = [];
      const copied: string[] = [];
      (document as ExecDoc).execCommand = () => {
        const field = document.activeElement as HTMLTextAreaElement | null;
        hosts.push(field?.parentElement ?? null);
        copied.push(field?.value ?? '');
        return true;
      };
      await showResult(R);
      await openFromTable('r34');
      expect(inDialog().queryByRole('button', { name: 'Copy' })).toBeNull();
      fireEvent.click(inDialog().getByRole('button', { name: '2001:db8:4a2:1::1' }));
      await advance();
      expect(copied).toEqual(['2001:db8:4a2:1::1']);
      expect(hosts).toEqual([dialogEl()]);
    });
  });

  describe('On "Ping" beside an address', () => {
    it('shows "ping <address>" in monospace and "Pinging…", then the result lines, with role status', async () => {
      board.queue('POST /ping', {
        status: 200,
        delayMs: 1000,
        body: {
          error: 0,
          result: { replies: [], statistics: { sent: 4, received: 4, loss_percent: 0 } },
        },
      });
      await showResult(R);
      await openFromTable('r34');
      const line = inDialog().getByText('2001:db8:4a2:1::1').parentElement as HTMLElement;
      fireEvent.click(within(line).getByRole('button', { name: 'Ping' }));
      await advance();
      const out = inDialog()
        .getByText('ping 2001:db8:4a2:1::1')
        .closest('[role="status"]') as HTMLElement;
      const head = within(out).getByText('ping 2001:db8:4a2:1::1');
      expect(cls(head)).toContain('mono');
      expect(out.textContent).toContain('Pinging…');
      await advance(1000);
      expect(out.textContent).toBe('ping 2001:db8:4a2:1::14 of 4 repliesLoss 0%');
    });
  });

  describe('On a child without detail', () => {
    it('shows the amber detail note and no "RSSI"', async () => {
      await showResult(R);
      await openFromTable('c23554');
      const note = inDialog().getByText("Details unavailable: its parent didn't answer");
      expect(cls(note)).toContain('warn');
      expect([...dialogEl().querySelectorAll('dt')].map((x) => x.textContent)).not.toContain(
        'RSSI',
      );
    });
  });

  describe('On a name, a vendor string and a TXT value with markup', () => {
    it('shows them as text; the dialog holds no <b> or <i> element made from them', async () => {
      await showResult(R);
      await openFromTable('c34818');
      expect(title()).toBe('<b>"x"</b>');
      expect(dialogEl().querySelector('b, i')).toBeNull();

      await reshow(IR);
      await openFromTable('r26');
      expect(factValue('Hardware').textContent).toBe('<b>x</b> <i>y</i>');
      expect(dialogEl().querySelector('b, i')).toBeNull();

      await reshow(BOLD);
      await openFromTable('r25');
      fireEvent.click(inDialog().getByRole('button', { name: /^Show raw records/ }));
      await advance();
      expect(inDialog().getAllByText('<b>Hi</b>').length).toBeGreaterThan(0);
      expect(dialogEl().querySelector('b, i')).toBeNull();
    });
  });

  describe('On a javascript: app URL', () => {
    it('shows it as text, with no link', async () => {
      await showResult(IR);
      await openFromTable('r25');
      expect(factValue('App URL').textContent).toBe('javascript:alert(1)');
      expect(factValue('App URL').querySelector('a')).toBeNull();
      expect(dialogEl().querySelector('a[href^="javascript"]')).toBeNull();
    });
  });
});
