import { fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TopologyPage } from '../../../src/pages/topology/topology_page';
import { status } from '../../../src/state/board';
import { R } from './fixtures';
import {
  advance,
  DETACHED,
  type FakeBoard,
  ON_NETWORK,
  openTopology,
  scan,
  startHarness,
  stopHarness,
  storageWith,
} from './harness';

const GET = 'GET /device/topology';
const POST = 'POST /device/topology';
const BANS = 'GET /device/thread/router_bans';
const START_TEXT =
  'Loading asks every router about its neighbors, children and addresses. It takes a few seconds and adds a little delay to Thread traffic while it runs.';

let board: FakeBoard;

const buttonNames = () => screen.queryAllByRole('button').map((b) => b.textContent);
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const click = async (name: string) => {
  fireEvent.click(button(name));
  await advance();
};

/** The element's text nodes, trimmed and joined by single spaces. */
function words(el: Element): string {
  const out: string[] = [];
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const t = n.textContent?.trim();
    if (t) out.push(t);
  }
  return out.join(' ');
}

beforeEach(() => {
  board = startHarness();
});
afterEach(() => {
  stopHarness();
});

describe('TopologyPage', () => {
  describe('On open, before the first answer', () => {
    it('shows the heading and the description only', async () => {
      board.queue(GET, { status: 200, body: { state: 'idle' }, delayMs: 1_000 });
      render(<TopologyPage />);
      await advance();
      expect(screen.getByRole('heading', { level: 1, name: 'Topology' })).toBeTruthy();
      expect(
        screen.getByText(
          'Every Thread device this border router can see, how they connect, and their addresses.',
        ),
      ).toBeTruthy();
      expect(screen.queryAllByRole('heading')).toHaveLength(1);
      expect(buttonNames()).toEqual([]);
      expect(screen.queryAllByRole('status')).toHaveLength(0);
    });
  });

  describe('On the start view without a saved result', () => {
    it('shows "Map the Thread network", the text of B 2.2, "No saved result in this browser yet." and only "Load topology"', async () => {
      await openTopology();
      expect(
        screen.getByRole('heading', { level: 2, name: 'Map the Thread network' }),
      ).toBeTruthy();
      expect(screen.getByText(START_TEXT)).toBeTruthy();
      expect(screen.getByText('No saved result in this browser yet.')).toBeTruthy();
      expect(buttonNames()).toEqual(['Load topology']);
    });
  });

  describe('On the start view with a saved result', () => {
    it('shows the last-result line, "Show last result" and "Load topology"', async () => {
      storageWith(R);
      await openTopology();
      expect(
        screen.getByText('Last result: 09:41 (38 min ago), 6 routers and 7 end devices'),
      ).toBeTruthy();
      expect(buttonNames()).toEqual(['Show last result', 'Load topology']);
    });
  });

  describe('On a note', () => {
    it('shows it as an error line with role status', async () => {
      board.queue(POST, { status: 409, body: { error: 'conflict', detail: 'mode SNIFFER' } });
      await openTopology();
      await click('Load topology');
      const line = screen.getByText("The Thread network isn't running (mode SNIFFER)");
      expect(line.getAttribute('role')).toBe('status');
      expect(line.dataset.tone).toBe('error');
    });
  });

  describe('On the loading view', () => {
    const PROGRESS = scan({ state: 'running', progress: { routers: 5, queried: 2 } });

    it('shows the progress text with role status and "Elapsed: N s"', async () => {
      board.queue(POST, PROGRESS);
      await openTopology();
      board.answer(GET, PROGRESS);
      await click('Load topology');
      const text = screen.getByText('Asking each router about its children: 2 of 5');
      expect(text.getAttribute('role')).toBe('status');
      await advance(3_000);
      expect(screen.getByText('Elapsed: 3 s')).toBeTruthy();
    });

    it('shows the bar at the percent, and no bar for "Finding routers…"', async () => {
      board.queue(POST, { status: 202, body: { state: 'running' }, delayMs: 500 });
      await openTopology();
      board.answer(GET, PROGRESS);
      await click('Load topology');
      expect(screen.getByText('Finding routers…')).toBeTruthy();
      expect(screen.queryByRole('progressbar')).toBeNull();
      await advance(1_500);
      const bar = screen.getByRole('progressbar');
      expect(bar.getAttribute('aria-valuenow')).toBe('40');
      expect((bar.firstElementChild as HTMLElement).style.width).toBe('40%');
    });
  });

  describe('On a live result', () => {
    it('shows the pill "Loaded at HH:MM" with role status and the button "Load again"', async () => {
      board.queue(POST, scan({ state: 'done', age_s: 0, result: { ...R, partial: false } }));
      await openTopology();
      await click('Load topology');
      expect(words(screen.getByRole('status'))).toBe('Loaded at 10:19');
      expect(button('Load again')).toBeTruthy();
    });
  });

  describe('On a saved result', () => {
    it('shows the pill "Saved result from HH:MM, 38 min ago" and the button "Load fresh"', async () => {
      storageWith({ ...R, partial: false });
      await openTopology();
      await click('Show last result');
      expect(words(screen.getByRole('status'))).toBe('Saved result from 09:41, 38 min ago');
      expect(button('Load fresh')).toBeTruthy();
    });
  });

  describe('On the tiles of fixture R', () => {
    it('shows the four texts pinned in B 2.4', async () => {
      storageWith(R);
      await openTopology();
      await click('Show last result');
      const tiles = ['network', 'devices', 'leader', 'routable-prefixes'].map((id) =>
        words(screen.getByTestId(`tile-${id}`)),
      );
      expect(tiles).toEqual([
        'Network MyThread Channel 15 · partition 0x4a1f2c07',
        'Devices 13 6 routers · 7 end devices, 5 of them sleepy',
        'Leader Unknown 0x2400 0x2400',
        'Routable prefixes 2001:db8:4a2:1::/64 global fd7a:91c3:22e0:1::/64 ULA',
      ]);
    });
  });

  describe('On the landmarks of the loaded view', () => {
    it('has exactly one region named "Devices" (the panel), and the tiles are not regions', async () => {
      storageWith(R);
      await openTopology();
      await click('Show last result');
      const devices = screen.getAllByRole('region', { name: 'Devices' });
      expect(devices).toHaveLength(1);
      expect(devices[0]?.querySelector('h2')?.textContent).toBe('Devices');
      for (const id of ['network', 'devices', 'leader', 'routable-prefixes']) {
        const tile = screen.getByTestId(`tile-${id}`);
        expect(tile.tagName).toBe('DIV');
        expect(tile.hasAttribute('aria-label')).toBe(false);
      }
      expect(screen.queryByRole('region', { name: 'Network' })).toBeNull();
      expect(screen.queryByRole('region', { name: 'Leader' })).toBeNull();
      expect(screen.queryByRole('region', { name: 'Routable prefixes' })).toBeNull();
    });
  });

  describe('On a board where Thread cannot scan (the gate at level "network")', () => {
    it('shows the gate line with its link above the content', async () => {
      status.value = DETACHED;
      await openTopology();
      const gate = screen.getByText(/This border router is not on a Thread network yet\./);
      expect(words(gate)).toBe(
        'This border router is not on a Thread network yet. Form or join one',
      );
      expect(screen.getByRole('link', { name: 'Form or join one' }).getAttribute('href')).toBe(
        '/ui/thread/network',
      );
      const content = screen.getByRole('heading', { level: 2, name: 'Map the Thread network' });
      expect(gate.compareDocumentPosition(content) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('disables "Load topology", "Load again" and "Load fresh"; "Show last result" still works', async () => {
      storageWith(R);
      board.queue(POST, scan({ state: 'done', age_s: 0, result: R }));
      status.value = DETACHED;
      await openTopology();
      expect(button('Load topology').disabled).toBe(true);
      await click('Show last result');
      expect(button('Load fresh').disabled).toBe(true);
      status.value = ON_NETWORK;
      await advance();
      await click('Load fresh');
      expect(button('Load again').disabled).toBe(false);
      status.value = DETACHED;
      await advance();
      expect(button('Load again').disabled).toBe(true);
    });
  });

  describe('On every view (start, loading, loaded)', () => {
    it('reads the ban list at once and every 10 s on the start view', async () => {
      await openTopology();
      expect(buttonNames()).toEqual(['Load topology']);
      expect(board.count(BANS)).toBe(1);
      await advance(10_000);
      expect(board.count(BANS)).toBe(2);
      await advance(10_000);
      expect(board.count(BANS)).toBe(3);
    });

    it('reads the ban list at once and every 10 s on the loading view', async () => {
      board.queue(POST, scan({ state: 'running', progress: {} }));
      await openTopology();
      board.answer(GET, scan({ state: 'running', progress: { routers: 5, queried: 2 } }));
      await click('Load topology');
      expect(screen.getByRole('region', { name: 'Loading topology' })).toBeTruthy();
      expect(board.count(BANS)).toBe(1);
      await advance(10_000);
      expect(board.count(BANS)).toBe(2);
    });

    it('reads the ban list at once and every 10 s on the loaded view', async () => {
      storageWith({ ...R, partial: false });
      await openTopology();
      await click('Show last result');
      expect(screen.getByRole('region', { name: 'Devices' })).toBeTruthy();
      expect(board.count(BANS)).toBe(1);
      await advance(10_000);
      expect(board.count(BANS)).toBe(2);
    });

    it('shows no "Router bans" list', async () => {
      board.answer(BANS, {
        status: 200,
        body: {
          active: true,
          capacity: 16,
          bans: [{ ext_address: 'd61a7c03f4e2b918', refused: 3 }],
        },
      });
      storageWith({ ...R, partial: false });
      await openTopology();
      await click('Show last result');
      expect(screen.queryByText(/Router bans/i)).toBeNull();
      expect(screen.queryByRole('table', { name: /ban/i })).toBeNull();
    });
  });

  describe('On a board without the route (404)', () => {
    it('asks once and not again', async () => {
      board.answer(BANS, { status: 404, body: { error: 'not_found' } });
      await openTopology();
      await advance(30_000);
      expect(board.count(BANS)).toBe(1);
    });
  });

  describe('On leaving the page', () => {
    it('stops the poll', async () => {
      board.answer(GET, scan({ state: 'running', progress: {} }));
      const view = await openTopology();
      expect(board.count(GET)).toBe(1);
      view.unmount();
      await advance(10_000);
      expect(board.count(GET)).toBe(1);
    });
  });
});
