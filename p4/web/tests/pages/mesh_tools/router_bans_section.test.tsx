import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RouterBans } from '../../../src/api/types';
import { NAMES_KEY } from '../../../src/lib/nicknames';
import { RouterBansSection } from '../../../src/pages/mesh_tools/router_bans_section';
import { bansState, resetBans } from '../../../src/pages/router_bans/bans_state';
import { holdOperation, resetOperation } from '../../../src/state/operation';
import { json } from '../network/fixtures';
import { EMPTY, FULL, IN_FORCE, NOT_LEADER } from '../router_bans/fixtures';

const PATH = '/device/thread/router_bans';
const ADDR = 'f4ce36a1b2c3d4e5';

let fetchMock: ReturnType<typeof vi.fn>;
let getAnswer: () => Response | Promise<Response>;
let list: RouterBans;

const calls = (method: string) =>
  fetchMock.mock.calls.filter(
    (c) => ((c[1] as RequestInit | undefined)?.method ?? 'GET') === method,
  );
const urls = (method: string) => calls(method).map((c) => String(c[0]));
const postBodies = () => calls('POST').map((c) => JSON.parse(String((c[1] as RequestInit).body)));

async function settle(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}
async function open() {
  const view = render(<RouterBansSection />);
  await settle();
  return view;
}
const addButton = () => screen.getByRole('button', { name: 'Add' }) as HTMLButtonElement;
/** Row `i` of the table (the head row is not counted). */
const row = (i: number) => within(screen.getAllByRole('row').slice(1)[i] as HTMLElement);
const type = (el: HTMLElement, value: string) => fireEvent.input(el, { target: { value } });

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  localStorage.clear();
  resetBans();
  resetOperation();
  list = IN_FORCE;
  getAnswer = () => json(list);
  fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    if (path === PATH && method === 'GET') return getAnswer();
    if (path === PATH && method === 'POST') return json(list, 201);
    if (path.startsWith(`${PATH}/`) && method === 'DELETE')
      return new Response(null, { status: 204 });
    return json({ error: 'not_found' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  act(() => cleanup());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('RouterBansSection', () => {
  describe('On a list with entries', () => {
    it('shows the count, the status line and one row per entry with name, address link, refusals and last refusal', async () => {
      await open();
      expect(screen.getByText('2 of 16')).toBeTruthy();
      expect(screen.getByText('In force: this board leads the network.')).toBeTruthy();
      expect(screen.getAllByRole('row')).toHaveLength(3);
      const first = row(0);
      expect(first.getByText('Unknown')).toBeTruthy();
      expect(first.getByRole('button', { name: ADDR }).getAttribute('title')).toBe('Click to copy');
      expect(first.getByText('7')).toBeTruthy();
      expect(first.getByText('41 s ago')).toBeTruthy();
      const second = row(1);
      expect(second.getByRole('button', { name: '0011223344556677' })).toBeTruthy();
      expect(second.getByText('never')).toBeTruthy();
    });

    it('shows "Router now" for an entry with router_id only', async () => {
      await open();
      expect(row(0).getByText('Router now')).toBeTruthy();
      expect(row(1).queryByText('Router now')).toBeNull();
    });

    it('shows the status line of a list that is not in force', async () => {
      list = NOT_LEADER;
      await open();
      expect(
        screen.getByText('Stored, but not in force: another device leads the network.'),
      ).toBeTruthy();
    });
  });

  describe('On an empty list', () => {
    it('shows "No device is banned." and the Add form', async () => {
      list = EMPTY;
      await open();
      expect(screen.getByText('No device is banned.')).toBeTruthy();
      expect(screen.queryByRole('table')).toBeNull();
      expect(screen.getByLabelText('Extended address')).toBeTruthy();
      expect(screen.getByLabelText('Demote it now')).toBeTruthy();
      expect(addButton().disabled).toBe(false);
    });
  });

  describe('On the intro sentence', () => {
    it('says the devices are refused while this board leads the network', async () => {
      await open();
      expect(
        screen.getByText('Devices this board refuses as routers while it leads the network.'),
      ).toBeTruthy();
    });
  });

  describe('On the Remove buttons', () => {
    it('name the row: its name and address, with the visible text "Remove"', async () => {
      localStorage.setItem(NAMES_KEY, JSON.stringify({ [ADDR]: 'Hall light' }));
      await open();
      const first = screen.getByRole('button', {
        name: `Remove router ban of Hall light (${ADDR})`,
      });
      expect(first.textContent).toBe('Remove');
      expect(
        screen.getByRole('button', { name: 'Remove router ban of Unknown (0011223344556677)' }),
      ).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
    });
  });

  describe('On a remove that worked', () => {
    it('moves focus to the Remove button of the next row', async () => {
      await open();
      const first = row(0).getByRole('button', { name: /^Remove router ban of/ });
      first.focus();
      list = { ...IN_FORCE, bans: IN_FORCE.bans.slice(1) };
      fireEvent.click(first);
      await settle();
      const left = screen.getByRole('button', { name: /^Remove router ban of/ });
      expect(left.getAttribute('aria-label')).toContain('0011223344556677');
      expect(document.activeElement).toBe(left);
    });

    it('waits for a late re-read and the lock, then focuses the next row', async () => {
      await open();
      const first = row(0).getByRole('button', { name: /^Remove router ban of/ });
      first.focus();
      list = { ...IN_FORCE, bans: IN_FORCE.bans.slice(1) };
      let answer: () => void = () => {};
      getAnswer = () => new Promise<Response>((resolve) => (answer = () => resolve(json(list))));
      fireEvent.click(first);
      await settle();
      // The entry is gone from the list, but the operation still holds the lock: the buttons are off.
      expect(screen.getAllByRole('button', { name: /^Remove router ban of/ })).toHaveLength(1);
      expect(document.activeElement).not.toBe(
        screen.getByRole('button', { name: /^Remove router ban of/ }),
      );
      answer();
      await settle();
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: /^Remove router ban of/ }),
      );
    });

    it('drops the pending focus when the remove fails', async () => {
      await open();
      fetchMock.mockImplementation(async (_path: string, init?: RequestInit) =>
        init?.method === 'DELETE' ? json({ error: 'boom' }, 500) : json(list),
      );
      fireEvent.click(row(0).getByRole('button', { name: /^Remove router ban of/ }));
      await settle();
      expect(screen.getAllByRole('button', { name: /^Remove router ban of/ })).toHaveLength(2);
      expect(document.activeElement).toBe(document.body);
    });

    it('moves focus to the previous row when the last row went', async () => {
      await open();
      list = { ...IN_FORCE, bans: IN_FORCE.bans.slice(0, 1) };
      fireEvent.click(row(1).getByRole('button', { name: /^Remove router ban of/ }));
      await settle();
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: new RegExp(`\\(${ADDR}\\)$`) }),
      );
    });

    it('moves focus to the address field when no row is left', async () => {
      list = { ...IN_FORCE, bans: IN_FORCE.bans.slice(0, 1) };
      await open();
      list = EMPTY;
      fireEvent.click(screen.getByRole('button', { name: /^Remove router ban of/ }));
      await settle();
      expect(document.activeElement).toBe(screen.getByLabelText('Extended address'));
    });
  });

  describe('On a click on Remove', () => {
    it("calls removeBan with that row's address", async () => {
      await open();
      fireEvent.click(row(1).getByRole('button', { name: /^Remove router ban of/ }));
      await settle();
      expect(urls('DELETE')).toEqual([`${PATH}/0011223344556677`]);
    });
  });

  describe('On Add with the tick box set', () => {
    it('calls addBan with the typed text and release true', async () => {
      list = EMPTY;
      await open();
      type(screen.getByLabelText('Extended address'), 'AA:BB:CC:DD:EE:FF:00:11');
      fireEvent.click(screen.getByLabelText('Demote it now'));
      fireEvent.click(addButton());
      await settle();
      expect(postBodies()).toEqual([{ ext_address: 'aabbccddeeff0011', release: true }]);
    });

    it('clears the address and the tick box after a good add', async () => {
      list = EMPTY;
      await open();
      type(screen.getByLabelText('Extended address'), 'aabbccddeeff0011');
      fireEvent.click(screen.getByLabelText('Demote it now'));
      fireEvent.click(addButton());
      await settle();
      expect((screen.getByLabelText('Extended address') as HTMLInputElement).value).toBe('');
      expect((screen.getByLabelText('Demote it now') as HTMLInputElement).checked).toBe(false);
    });

    it('keeps the address and the tick box after a refused add', async () => {
      list = EMPTY;
      await open();
      fetchMock.mockImplementation(async (path: string, init?: RequestInit) =>
        path === PATH && init?.method === 'POST' ? json({ error: 'list_full' }, 409) : json(list),
      );
      type(screen.getByLabelText('Extended address'), 'aabbccddeeff0011');
      fireEvent.click(screen.getByLabelText('Demote it now'));
      fireEvent.click(addButton());
      await settle();
      expect((screen.getByLabelText('Extended address') as HTMLInputElement).value).toBe(
        'aabbccddeeff0011',
      );
      expect((screen.getByLabelText('Demote it now') as HTMLInputElement).checked).toBe(true);
    });

    it('without the tick box sends no release', async () => {
      list = EMPTY;
      await open();
      type(screen.getByLabelText('Extended address'), 'aabbccddeeff0011');
      fireEvent.click(addButton());
      await settle();
      expect(postBodies()).toEqual([{ ext_address: 'aabbccddeeff0011' }]);
    });
  });

  describe('On a full list', () => {
    it('Add is disabled and "The list is full." shows', async () => {
      list = FULL;
      await open();
      expect(addButton().disabled).toBe(true);
      expect(screen.getByText('The list is full.')).toBeTruthy();
    });
  });

  describe('On another operation running', () => {
    it('Add and every Remove are disabled', async () => {
      await open();
      act(() => {
        holdOperation('Install');
      });
      await settle();
      expect(addButton().disabled).toBe(true);
      const removes = screen.getAllByRole('button', {
        name: /^Remove router ban of/,
      }) as HTMLButtonElement[];
      expect(removes).toHaveLength(2);
      for (const b of removes) expect(b.disabled).toBe(true);
    });
  });

  describe('On readError with no list', () => {
    it('shows "The ban list could not be read." and no form', async () => {
      getAnswer = () => json({ error: 'boom' }, 500);
      await open();
      expect(screen.getByText('The ban list could not be read.')).toBeTruthy();
      expect(screen.queryByLabelText('Extended address')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Add' })).toBeNull();
    });
  });

  describe('On readError after a good read', () => {
    it('shows "The ban list could not be read." next to the kept list and form', async () => {
      await open();
      getAnswer = () => json({ error: 'boom' }, 500);
      await settle(10000);
      expect(bansState.readError.value).toBe(true);
      expect(screen.getByText('The ban list could not be read.')).toBeTruthy();
      expect(screen.getByText('2 of 16')).toBeTruthy();
      expect(screen.getByLabelText('Extended address')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Add' })).toBeTruthy();
    });

    it('drops the line when a read works again', async () => {
      await open();
      getAnswer = () => json({ error: 'boom' }, 500);
      await settle(10000);
      getAnswer = () => json(list);
      // A failed poll waits longer before the next one.
      await settle(120000);
      expect(screen.queryByText('The ban list could not be read.')).toBeNull();
    });
  });

  describe('On missing', () => {
    it('renders nothing', async () => {
      getAnswer = () => json({ error: 'not_found' }, 404);
      const view = await open();
      expect(bansState.missing.value).toBe(true);
      expect(view.container.textContent).toBe('');
    });
  });

  describe('On a line from the state', () => {
    it('shows it with role status, in its tone', async () => {
      await open();
      act(() => {
        bansState.line.value = { text: 'Removed.', tone: 'plain' };
      });
      const line = screen.getByText('Removed.');
      expect(line.getAttribute('role')).toBe('status');
      expect(line.getAttribute('data-tone')).toBe('plain');
      act(() => {
        bansState.line.value = { text: 'Nope.', tone: 'error' };
      });
      expect(screen.getByText('Nope.').getAttribute('data-tone')).toBe('error');
    });
  });

  describe('On a nickname <b>x</b> stored for a listed address', () => {
    it('shows it as text; the section holds no <b> element', async () => {
      localStorage.setItem(NAMES_KEY, JSON.stringify({ [ADDR]: '<b>x</b>' }));
      const view = await open();
      expect(screen.getByText('<b>x</b>')).toBeTruthy();
      expect(view.container.querySelector('b')).toBeNull();
    });
  });

  describe('On a nickname stored for a listed address', () => {
    it('the row shows the nickname', async () => {
      localStorage.setItem(NAMES_KEY, JSON.stringify({ [ADDR]: 'Hall light' }));
      await open();
      expect(row(0).getByText('Hall light')).toBeTruthy();
      expect(row(0).queryByText('Unknown')).toBeNull();
    });
  });

  describe('On no nickname', () => {
    it('the row shows "Unknown" in the muted tone', async () => {
      await open();
      expect(screen.getAllByText('Unknown')[0]?.className).toContain('muted');
    });
  });

  describe('On mount', () => {
    it('the list is read at once and every 10 s', async () => {
      await open();
      expect(calls('GET')).toHaveLength(1);
      await settle(10000);
      expect(calls('GET')).toHaveLength(2);
      await settle(10000);
      expect(calls('GET')).toHaveLength(3);
    });
  });
});
