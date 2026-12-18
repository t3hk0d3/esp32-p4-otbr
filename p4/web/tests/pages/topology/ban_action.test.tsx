import { act, cleanup, fireEvent, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TopologyResult } from '../../../src/api/types';
import { statusLine } from '../../../src/pages/router_bans/logic';
import { nameOf } from '../../../src/pages/topology/names';
import { model } from '../../../src/pages/topology/topology_state';
import { holdOperation, resetOperation } from '../../../src/state/operation';
import { stubDialog } from '../../ui/dialog_stub';
import { NOT_LEADER } from '../router_bans/fixtures';
import { R } from './fixtures';
import {
  advance,
  type FakeBoard,
  openTopology,
  scan,
  startHarness,
  stopHarness,
  storageWith,
} from './harness';

const BANS = 'GET /device/thread/router_bans';
const POST = 'POST /device/thread/router_bans';
const R9 = 'd61a7c03f4e2b918';
const DELETE_R9 = `DELETE /device/thread/router_bans/${R9}`;
const LISTED_R9 = {
  status: 200,
  body: { active: true, capacity: 16, bans: [{ ext_address: R9, refused: 3 }] },
};
const REACH =
  'If this device is the only router in reach of some devices, those devices lose the network. The board cannot know that.';
const CHILDREN =
  'Its children move to other routers within about two minutes; traffic to them can drop meanwhile.';

let board: FakeBoard;

beforeEach(() => {
  stubDialog();
  board = startHarness();
});
afterEach(() => {
  resetOperation();
  stopHarness();
});

const card = () => screen.getByRole('region', { name: 'Devices' });
const dialogEl = () => document.querySelector('dialog') as HTMLDialogElement;
const inDialog = () => within(dialogEl());
/** The confirmation: the dialog inside the device dialog. */
const confirmEl = () => dialogEl().querySelector('dialog') as HTMLDialogElement;
const inConfirm = () => within(confirmEl());
const confirmOpen = () => confirmEl().hasAttribute('open');

/** Opens the page with `result` saved and shows it as a saved result. */
async function showSaved(result: TopologyResult = R): Promise<void> {
  storageWith(result);
  await openTopology();
  fireEvent.click(screen.getByRole('button', { name: 'Show last result' }));
  await advance();
}

/** Loads `result` as a scan of this visit. */
async function showLive(result: TopologyResult = R): Promise<void> {
  board.queue('POST /device/topology', scan({ state: 'done', age_s: 0, result }));
  await openTopology();
  fireEvent.click(screen.getByRole('button', { name: 'Load topology' }));
  await advance();
}

async function openDevice(id: string): Promise<void> {
  const b = card().querySelector(`tbody tr[data-id="${id}"] button`) as HTMLButtonElement;
  b.focus();
  fireEvent.click(b);
  await advance();
}

/** The buttons of the device dialog's own action bar and body (not the confirmation's). */
const banButton = () => inDialog().queryByRole('button', { name: 'Ban as router' });
/** The result line of the ban action: a paragraph with role status (the ping result is another status). */
const banLine = () => {
  const line = [...dialogEl().querySelectorAll('p[role="status"]')].find((p) => p.textContent);
  if (!line) throw new Error('no result line');
  return line;
};
const removeButton = () => inDialog().queryByRole('button', { name: 'Remove router ban' });

async function askToBan(id: string): Promise<void> {
  await openDevice(id);
  fireEvent.click(banButton() as HTMLElement);
  await advance();
}

/** The JSON body of the one POST to the list. */
function postBody(): unknown {
  const calls = vi
    .mocked(fetch)
    .mock.calls.filter(
      ([path, init]) => path === '/device/thread/router_bans' && init?.method === 'POST',
    );
  expect(calls).toHaveLength(1);
  return JSON.parse(String(calls[0]?.[1]?.body));
}

const added = (released?: boolean, detail?: string) => ({
  status: 200,
  body: {
    active: true,
    capacity: 16,
    bans: [{ ext_address: R9, refused: 0 }],
    ...(released === undefined ? {} : { released }),
    ...(detail === undefined ? {} : { detail }),
  },
});

describe('BanAction', () => {
  describe('On a router that is not this board and not listed', () => {
    it('shows "Ban as router"', async () => {
      await showSaved();
      await openDevice('r9');
      expect(banButton()).toBeTruthy();
      expect(removeButton()).toBeNull();
    });
  });

  describe('On this board, a sleepy end device, or a device without ext address', () => {
    it.each([
      ['this board', 'r34'],
      ['a sleepy end device', 'c9217'],
      ['a child without an ext address', 'c23554'],
      ['a router without an ext address', 'r55'],
    ])('shows no button on %s', async (_what, id) => {
      await showSaved();
      await openDevice(id);
      expect(banButton()).toBeNull();
      expect(removeButton()).toBeNull();
    });
  });

  describe('On a listed device', () => {
    it('shows "Remove router ban", not "Ban as router"', async () => {
      board.answer(BANS, LISTED_R9);
      await showSaved();
      await openDevice('r9');
      expect(removeButton()).toBeTruthy();
      expect(banButton()).toBeNull();
    });

    it('removes with a DELETE for its address, asking no confirmation', async () => {
      board.answer(BANS, LISTED_R9);
      board.queue(DELETE_R9, { status: 200, body: {} });
      await showSaved();
      await openDevice('r9');
      fireEvent.click(removeButton() as HTMLElement);
      await advance();
      expect(board.count(DELETE_R9)).toBe(1);
      expect(confirmOpen()).toBe(false);
    });

    it('shows a link "Router bans" to the section of the Mesh tools page', async () => {
      board.answer(BANS, LISTED_R9);
      await showSaved();
      await openDevice('r9');
      const link = inDialog().getByRole('link', { name: 'Router bans' });
      expect(link.getAttribute('href')).toBe('/ui/thread/tools#router-bans');
    });

    it('shows no link on a device not listed', async () => {
      await showSaved();
      await openDevice('r9');
      expect(inDialog().queryByRole('link', { name: 'Router bans' })).toBeNull();
    });
  });

  describe('On missing, or the list not read', () => {
    it('shows no button on a board that answers 404', async () => {
      board.answer(BANS, { status: 404, body: { error: 'not_found' } });
      await showSaved();
      await openDevice('r9');
      expect(banButton()).toBeNull();
      expect(removeButton()).toBeNull();
    });

    it('shows no button, and no link, when the list could not be read', async () => {
      board.answer(BANS, { status: 500, body: { error: 'x' } });
      await showSaved();
      await openDevice('r9');
      expect(banButton()).toBeNull();
      expect(removeButton()).toBeNull();
      expect(inDialog().queryByRole('link', { name: 'Router bans' })).toBeNull();
    });
  });

  describe('On a click on "Ban as router"', () => {
    it('opens a confirmation with the name, the address and the reach warning', async () => {
      await showSaved();
      await askToBan('r9');
      const m = model.value;
      const d = m?.byId.get('r9');
      if (!m || !d) throw new Error('no model');
      expect(confirmOpen()).toBe(true);
      expect(inConfirm().getByRole('heading', { name: 'Ban as router?' })).toBeTruthy();
      expect(inConfirm().getByText(nameOf(m, d))).toBeTruthy();
      expect(inConfirm().getByText(R9)).toBeTruthy();
      expect(inConfirm().getByText(REACH)).toBeTruthy();
    });

    it('sends nothing before the confirmation, and nothing on Cancel', async () => {
      await showSaved();
      await askToBan('r9');
      expect(board.count(POST)).toBe(0);
      fireEvent.click(inConfirm().getByRole('button', { name: 'Cancel' }));
      await advance();
      expect(confirmOpen()).toBe(false);
      expect(board.count(POST)).toBe(0);
    });
  });

  describe('On a router in the shown result', () => {
    it('has the tick box "Demote it now", off, with the children warning', async () => {
      await showSaved();
      await askToBan('r9');
      const box = inConfirm().getByRole('checkbox', { name: 'Demote it now' }) as HTMLInputElement;
      expect(box.checked).toBe(false);
      expect(inConfirm().getByText(CHILDREN)).toBeTruthy();
    });
  });

  describe('On an end device', () => {
    it('has no tick box and no children warning', async () => {
      await showSaved();
      await askToBan('c34817');
      expect(confirmOpen()).toBe(true);
      expect(inConfirm().queryByRole('checkbox')).toBeNull();
      expect(inConfirm().queryByText(CHILDREN)).toBeNull();
      expect(inConfirm().getByText(REACH)).toBeTruthy();
    });

    it('sends the address alone on confirm', async () => {
      board.queue(POST, { status: 200, body: { active: true, capacity: 16, bans: [] } });
      await showLive();
      await askToBan('c34817');
      fireEvent.click(inConfirm().getByRole('button', { name: 'Ban as router' }));
      await advance();
      expect(postBody()).toEqual({ ext_address: 'c100000000008801' });
    });
  });

  describe('On the list not in force', () => {
    it('shows the status line in the confirmation', async () => {
      board.answer(BANS, { status: 200, body: NOT_LEADER });
      await showSaved();
      await askToBan('r23');
      expect(inConfirm().getByText(statusLine(NOT_LEADER))).toBeTruthy();
    });

    it('shows no status line when the list is in force', async () => {
      await showSaved();
      await askToBan('r9');
      expect(inConfirm().queryByText(/In force|not in force/)).toBeNull();
    });
  });

  describe('On confirm with the tick box set and a live result', () => {
    it("sends release and the device's router ID", async () => {
      board.queue(POST, added(true));
      await showLive();
      await askToBan('r9');
      fireEvent.click(inConfirm().getByRole('checkbox', { name: 'Demote it now' }));
      fireEvent.click(inConfirm().getByRole('button', { name: 'Ban as router' }));
      await advance();
      expect(postBody()).toEqual({ ext_address: R9, release: true, router_id: 9 });
    });
  });

  describe('On a live result left and returned to', () => {
    it('sends release and no router ID', async () => {
      board.queue(POST, added(true));
      await showLive();
      // Leave the page (it unmounts) and come back: the result on screen is kept.
      act(() => cleanup());
      await openTopology();
      await askToBan('r9');
      fireEvent.click(inConfirm().getByRole('checkbox', { name: 'Demote it now' }));
      fireEvent.click(inConfirm().getByRole('button', { name: 'Ban as router' }));
      await advance();
      expect(postBody()).toEqual({ ext_address: R9, release: true });
    });
  });

  describe('On a scan that ended while the page was away', () => {
    it('sends release and no router ID', async () => {
      board.queue(POST, added(true));
      board.queue('POST /device/topology', scan({ state: 'running', progress: {} }));
      await openTopology();
      fireEvent.click(screen.getByRole('button', { name: 'Load topology' }));
      await advance();
      act(() => cleanup());
      board.answer('GET /device/topology', scan({ state: 'done', age_s: 5, result: R }));
      await openTopology();
      await askToBan('r9');
      fireEvent.click(inConfirm().getByRole('checkbox', { name: 'Demote it now' }));
      fireEvent.click(inConfirm().getByRole('button', { name: 'Ban as router' }));
      await advance();
      expect(postBody()).toEqual({ ext_address: R9, release: true });
    });
  });

  describe('On a live result older than 5 minutes', () => {
    it('sends release and no router ID', async () => {
      board.queue(POST, added(true));
      await showLive();
      await advance(5 * 60 * 1000 + 1000);
      await askToBan('r9');
      fireEvent.click(inConfirm().getByRole('checkbox', { name: 'Demote it now' }));
      fireEvent.click(inConfirm().getByRole('button', { name: 'Ban as router' }));
      await advance();
      expect(postBody()).toEqual({ ext_address: R9, release: true });
    });

    it('still sends the router ID just inside 5 minutes', async () => {
      board.queue(POST, added(true));
      await showLive();
      await advance(5 * 60 * 1000 - 1000);
      await askToBan('r9');
      fireEvent.click(inConfirm().getByRole('checkbox', { name: 'Demote it now' }));
      fireEvent.click(inConfirm().getByRole('button', { name: 'Ban as router' }));
      await advance();
      expect(postBody()).toEqual({ ext_address: R9, release: true, router_id: 9 });
    });
  });

  describe('On a saved result', () => {
    it('sends release and no router ID', async () => {
      board.queue(POST, added(true));
      await showSaved();
      await askToBan('r9');
      fireEvent.click(inConfirm().getByRole('checkbox', { name: 'Demote it now' }));
      fireEvent.click(inConfirm().getByRole('button', { name: 'Ban as router' }));
      await advance();
      expect(postBody()).toEqual({ ext_address: R9, release: true });
    });
  });

  describe('On confirm without the tick box', () => {
    it('sends the address alone, from a live and from a saved result', async () => {
      board.queue(POST, added());
      await showLive();
      await askToBan('r9');
      fireEvent.click(inConfirm().getByRole('button', { name: 'Ban as router' }));
      await advance();
      expect(postBody()).toEqual({ ext_address: R9 });
    });

    it('sends the address alone from a saved result', async () => {
      board.queue(POST, added());
      await showSaved();
      await askToBan('r9');
      fireEvent.click(inConfirm().getByRole('button', { name: 'Ban as router' }));
      await advance();
      expect(postBody()).toEqual({ ext_address: R9 });
    });
  });

  describe('On a finished request', () => {
    it('closes the confirmation and shows the result line in the dialog', async () => {
      board.queue(POST, added(false, 'not leader'));
      await showSaved();
      await askToBan('r9');
      fireEvent.click(inConfirm().getByRole('checkbox', { name: 'Demote it now' }));
      fireEvent.click(inConfirm().getByRole('button', { name: 'Ban as router' }));
      await advance();
      expect(confirmOpen()).toBe(false);
      const line = banLine();
      expect(line.textContent).toBe('Banned. Not demoted: this board does not lead the network');
      expect(line.getAttribute('data-tone')).toBe('plain');
    });

    it('shows a refusal in the error tone', async () => {
      board.queue(POST, { status: 409, body: { error: 'list_full' } });
      await showSaved();
      await askToBan('r9');
      fireEvent.click(inConfirm().getByRole('button', { name: 'Ban as router' }));
      await advance();
      expect(confirmOpen()).toBe(false);
      const line = banLine();
      expect(line.textContent).toBe('The list is full (16).');
      expect(line.getAttribute('data-tone')).toBe('error');
    });

    it('shows "Remove router ban" for the device, focused where "Ban as router" was', async () => {
      board.queue(POST, added());
      await showSaved();
      await openDevice('r9');
      (banButton() as HTMLElement).focus();
      fireEvent.click(banButton() as HTMLElement);
      await advance();
      // The board lists the device from now on: the page reads the list again when the operation ends.
      board.answer(BANS, LISTED_R9);
      fireEvent.click(inConfirm().getByRole('button', { name: 'Ban as router' }));
      await advance();
      expect(removeButton()).toBeTruthy();
      expect(document.activeElement).toBe(removeButton());
    });

    it('shows the line of a remove', async () => {
      board.answer(BANS, LISTED_R9);
      board.queue(DELETE_R9, { status: 200, body: {} });
      await showSaved();
      await openDevice('r9');
      fireEvent.click(removeButton() as HTMLElement);
      await advance();
      expect(banLine().textContent).toBe('Removed.');
    });
  });

  describe('On the status line of the ban action', () => {
    it('is in the dialog before any request, empty, and holds the text after one', async () => {
      board.queue(POST, added());
      await showSaved();
      await openDevice('r9');
      const status = () => dialogEl().querySelector('p[role="status"][data-tone]');
      const before = status();
      expect(before).toBeTruthy();
      expect(before?.textContent).toBe('');
      fireEvent.click(banButton() as HTMLElement);
      await advance();
      fireEvent.click(inConfirm().getByRole('button', { name: 'Ban as router' }));
      await advance();
      // The same element: a live region that exists before its text arrives is announced.
      expect(status()).toBe(before);
      expect(status()?.textContent).toBe('Banned.');
    });
  });

  describe('On a confirmed ban that is being sent', () => {
    const SLOW = 2000;

    async function sending(): Promise<void> {
      board.queue(POST, { ...added(), delayMs: SLOW });
      await showSaved();
      await askToBan('r9');
      fireEvent.click(inConfirm().getByRole('button', { name: 'Ban as router' }));
      await advance(10);
    }

    it('disables the confirm button', async () => {
      await sending();
      const confirm = inConfirm().getByRole('button', { name: 'Ban as router' });
      expect((confirm as HTMLButtonElement).disabled).toBe(true);
      await advance(SLOW);
    });

    it('sends nothing more on a second click', async () => {
      await sending();
      fireEvent.click(inConfirm().getByRole('button', { name: 'Ban as router' }));
      await advance(SLOW);
      expect(board.count(POST)).toBe(1);
    });

    it('keeps the confirmation open on Escape', async () => {
      await sending();
      confirmEl().dispatchEvent(new Event('cancel', { cancelable: true }));
      await advance(10);
      expect(confirmOpen()).toBe(true);
      await advance(SLOW);
      expect(confirmOpen()).toBe(false);
    });
  });

  describe('On another operation running', () => {
    it('disables the button', async () => {
      await showSaved();
      await openDevice('r9');
      const hold = holdOperation('Something else');
      await advance();
      expect((banButton() as HTMLButtonElement).disabled).toBe(true);
      hold?.release();
    });
  });
});
