import { signal } from '@preact/signals';
import { act, cleanup, render, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Theme } from '../../../src/lib/theme';
import { EMPTY_EXTRAS, extras } from '../../../src/pages/overview/extras';
import { STALE_TEXT } from '../../../src/pages/overview/logic';
import { NAV } from '../../../src/shell/nav';
import { Shell } from '../../../src/shell/shell';
import { auth } from '../../../src/state/auth';
import { network, reachable, status, update, zigbee } from '../../../src/state/board';
import { locked } from '../../../src/state/lock';
import { channels, DIAG, NAMES, NETWORK, ROUTING, STATUS, topology, UPDATE } from './fixtures';

const EXTRA_PATHS = [
  '/device/names',
  '/device/channels',
  '/device/diag',
  '/device/topology',
  '/device/routing',
];

type Route = () => Response | Promise<Response>;

const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code });

let routes: Record<string, Route>;
let fetchMock: ReturnType<typeof vi.fn>;

function calls(): string[] {
  return fetchMock.mock.calls.map((c) => String(c[0]));
}

function theme(): Theme {
  return { choice: signal('system'), effective: signal('light'), cycle: () => {} };
}

const realMatchMedia = window.matchMedia;

/** Stubs the phone media query (the shell and the Overview both ask it). */
function viewport({ phone = false } = {}) {
  window.matchMedia = ((query: string) => ({
    matches: query.includes('max-width') ? phone : false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
}

/** Runs pending timers and promises: the poller's requests answer. */
async function settle(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function open(path = '/ui/') {
  window.history.replaceState(null, '', path);
  const r = render(<Shell theme={theme()} />);
  await settle();
  return r;
}

const panel = (name: string) => screen.getByRole('region', { name });

/** Whether `a` comes before `b` in the document. */
function precedes(a: Element, b: Element): boolean {
  return (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  status.value = STATUS;
  network.value = NETWORK;
  zigbee.value = null;
  update.value = null;
  reachable.value = true;
  extras.value = EMPTY_EXTRAS;
  routes = {
    '/device/names': () => json(NAMES),
    '/device/channels': () => json(channels('otbr', ['usb-10c4-ea60-1', 'ziggurat'])),
    '/device/diag': () => json(DIAG),
    '/device/topology': () => json(topology()),
    '/device/routing': () => json(ROUTING),
  };
  fetchMock = vi.fn(async (path: string) => {
    const route = routes[path];
    return route ? route() : json({ error: 'not_found' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  viewport();
});

afterEach(() => {
  locked.value = false;
  auth.value = null;
  // Preact runs unmount effect cleanups after paint: inside act they run now, so the Overview's poller stops
  // before fetch is unstubbed.
  act(() => cleanup());
  vi.useRealTimers();
  window.matchMedia = realMatchMedia;
  vi.unstubAllGlobals();
});

describe('OverviewPage', () => {
  describe('on a wide viewport', () => {
    it('with the login on, the Home Assistant address says that a token is needed', async () => {
      auth.value = { enabled: true, authenticated: true, scope: 'admin' };
      await open();
      const ha = within(panel('Home Assistant'));
      expect(ha.getByText(/The login is on: this address needs a token/)).toBeTruthy();
      expect(ha.getByRole('link', { name: 'API tokens' }).getAttribute('href')).toBe(
        '/ui/security',
      );
    });

    it('renders strip, problem rows and panels in order', async () => {
      update.value = UPDATE;
      await open();
      const strip = screen.getByRole('region', { name: 'Status' });
      const problems = screen.getByRole('list', { name: 'Problems' });
      const panels = ['Home Assistant', 'Thread network', 'Hardware', 'Board'].map(panel);
      expect(precedes(strip, problems)).toBe(true);
      expect(precedes(problems, panels[0] as Element)).toBe(true);
      for (let i = 1; i < panels.length; i += 1)
        expect(precedes(panels[i - 1] as Element, panels[i] as Element)).toBe(true);
    });

    it('has the page heading "Overview"', async () => {
      await open();
      expect(screen.getByRole('heading', { level: 1, name: 'Overview' })).toBeTruthy();
    });

    it('fills the panels from the store and the extra answers', async () => {
      await open();
      expect(within(panel('Thread network')).getByText('5 routers, 11 devices')).toBeTruthy();
      expect(within(panel('Board')).getByText('37.5 °C')).toBeTruthy();
      expect(within(panel('Hardware')).getByText('Zigbee')).toBeTruthy();
      expect(within(panel('Home Assistant')).getByText('http://192.168.1.117')).toBeTruthy();
      expect(within(panel('Home Assistant')).getByRole('button', { name: 'Copy' })).toBeTruthy();
    });

    it('puts the Open link next to the panel heading, not inside it', async () => {
      await open();
      const link = within(panel('Board')).getByRole('link', { name: 'Open Board' });
      expect(link.getAttribute('href')).toBe('/ui/board');
      expect(link.closest('h2')).toBeNull();
    });

    it('shows no live list', async () => {
      await open();
      expect(screen.queryByText('ch 15, 0xbbc1')).toBeNull();
    });

    it('shows the Zigbee panel with its ws:// URL while Zigbee runs', async () => {
      status.value = { ...STATUS, zigbee_channel: 'usb-10c4-ea60-1' };
      await open();
      expect(within(panel('Zigbee')).getByText(`ws://${window.location.host}/zigbee`)).toBeTruthy();
    });

    it('shows the Thread off line with a link to Radios while Thread does not run', async () => {
      status.value = { ...STATUS, otbr_channel: null, mode: 'NO_RADIO', thread: null };
      await open();
      const p = panel('Thread');
      expect(within(p).getByText(/No radio runs Thread/)).toBeTruthy();
      expect(within(p).getByRole('link', { name: 'Open Radios' }).getAttribute('href')).toBe(
        '/ui/radios',
      );
    });
  });

  describe('on a phone viewport', () => {
    it('renders problem rows, the Board row, then each NAV group with its rows and values', async () => {
      viewport({ phone: true });
      update.value = UPDATE;
      await open();
      const problems = screen.getByRole('list', { name: 'Problems' });
      const board = screen.getByRole('link', { name: /Board OK/ });
      expect(board.textContent).toContain('Up 8 h 19 min, 1.3\u202f% CPU');
      expect(precedes(problems, board)).toBe(true);
      const headings = screen.getAllByRole('heading', { level: 2 });
      expect(headings.map((h) => h.textContent?.replace(/\s+(OK|off)$/, ''))).toEqual([
        'Thread',
        'Zigbee',
        'Hardware',
        'System',
      ]);
      expect(precedes(board, headings[0] as Element)).toBe(true);
      expect(screen.getByText('Router of ha-thread-bbc1 on channel 15')).toBeTruthy();
      const value = (label: string) =>
        screen.getByRole('link', { name: new RegExp(`^${label}`) }).querySelector('[data-value]')
          ?.textContent;
      expect(value('Network')).toBe('ch 15, 0xbbc1');
      expect(value('Topology')).toBe('5 routers, 11 devices');
      expect(value('Routing')).toBe('Prefix delegated');
      expect(value('Coordinator')).toBe('Off');
      expect(value('Radios')).toBe('Thread, USB Zigbee');
      expect(value('Ethernet')).toBe('192.168.1.117');
      expect(value('Firmware')).toBe('Update available');
      expect(value('Console')).toBeUndefined();
    });

    it('each row links to its route', async () => {
      viewport({ phone: true });
      await open();
      const list = screen.getByRole('navigation', { name: 'Pages' });
      const links = within(list)
        .getAllByRole('link')
        .map((a) => a.getAttribute('href'));
      const items = NAV.filter((g) => g.id !== 'top').flatMap((g) => g.items.map((i) => i.route));
      expect(links).toEqual(['/ui/board', ...items]);
    });

    it('dims the rows of a stack that does not run and says so in words', async () => {
      viewport({ phone: true });
      await open();
      const row = screen.getByRole('link', { name: /^Coordinator/ });
      expect(row.getAttribute('data-state')).toBe('off');
      expect(screen.getByText('No radio runs Zigbee')).toBeTruthy();
    });

    it('shows no panels and no status strip', async () => {
      viewport({ phone: true });
      await open();
      expect(screen.queryByRole('region', { name: 'Board' })).toBeNull();
      expect(screen.queryByRole('region', { name: 'Status' })).toBeNull();
    });
  });

  describe('on the board unreachable', () => {
    it('keeps the last panels and marks them stale', async () => {
      const { container } = await open();
      fetchMock.mockImplementation(async () => {
        throw new TypeError('network');
      });
      act(() => {
        reachable.value = false;
      });
      await settle(30000);
      expect(within(panel('Thread network')).getByText('5 routers, 11 devices')).toBeTruthy();
      expect(within(panel('Board')).getByText('37.5 °C')).toBeTruthy();
      expect(screen.getByText(STALE_TEXT)).toBeTruthy();
      expect(container.querySelector('[data-stale]')).not.toBeNull();
    });

    it('keeps the live values on a phone and marks them stale', async () => {
      viewport({ phone: true });
      await open();
      act(() => {
        reachable.value = false;
      });
      expect(screen.getByText(STALE_TEXT)).toBeTruthy();
      expect(screen.getByText('5 routers, 11 devices')).toBeTruthy();
      expect(screen.getByRole('link', { name: /No answer from the board/ })).toBeTruthy();
    });

    it('drops the stale mark once the board answers again', async () => {
      const { container } = await open();
      act(() => {
        reachable.value = false;
      });
      act(() => {
        reachable.value = true;
      });
      expect(screen.queryByText(STALE_TEXT)).toBeNull();
      expect(container.querySelector('[data-stale]')).toBeNull();
    });
  });

  describe('on an extra answer', () => {
    it('clears a value the board answers with an error for', async () => {
      viewport({ phone: true });
      await open();
      routes['/device/routing'] = () => json({ error: 'not_started' }, 503);
      await settle(30000);
      const row = screen.getByRole('link', { name: /^Routing/ });
      expect(row.querySelector('[data-value]')).toBeNull();
    });
  });

  describe('on a session that ends', () => {
    it('keeps the last values, reads nothing while locked, and reads all at once after the login', async () => {
      await open();
      const good = routes;
      routes = Object.fromEntries(
        Object.keys(good).map((p) => [p, () => json({ error: 'unauthorized' }, 401)]),
      );
      const before = extras.value;
      await settle(30000);
      expect(extras.value).toEqual(before);
      act(() => {
        locked.value = true;
      });
      const n = calls().length;
      await settle(120000);
      expect(calls()).toHaveLength(n);
      routes = { ...good, '/device/diag': () => json({ ...DIAG, uptime_s: 4242 }) };
      act(() => {
        locked.value = false;
      });
      await settle();
      expect(calls().slice(n)).toEqual(EXTRA_PATHS);
      expect(extras.value.diag?.uptime_s).toBe(4242);
    });
  });

  describe('on mount and unmount', () => {
    it('starts and stops its 30 s poller (no requests after unmount)', async () => {
      const { unmount } = await open();
      expect(calls()).toEqual(EXTRA_PATHS);
      await settle(30000);
      expect(calls()).toEqual([...EXTRA_PATHS, ...EXTRA_PATHS]);
      unmount();
      await settle(120000);
      expect(calls()).toHaveLength(EXTRA_PATHS.length * 2);
    });

    it('stops when the route changes away from the Overview', async () => {
      await open();
      act(() => {
        within(screen.getByRole('navigation', { name: 'Pages' }))
          .getByRole('link', { name: 'Logs' })
          .click();
      });
      const n = calls().length;
      await settle(120000);
      expect(calls()).toHaveLength(n);
    });

    it('sends no request while the page is hidden', async () => {
      Object.defineProperty(document, 'hidden', { value: true, configurable: true });
      await open();
      await settle(120000);
      expect(calls()).toEqual([]);
    });
  });

  describe('on Thread GUI endpoints', () => {
    it('never requests /get_properties or any /node/ path', async () => {
      await open();
      await settle(60000);
      expect(calls().length).toBeGreaterThan(0);
      for (const path of calls()) {
        expect(path.startsWith('/device/')).toBe(true);
        expect(path).not.toContain('/get_properties');
        expect(path).not.toContain('/node');
      }
    });

    it('never POSTs, and reads the topology without a scan', async () => {
      await open();
      await settle(60000);
      const methods = fetchMock.mock.calls.map((c) => (c[1] as RequestInit | undefined)?.method);
      expect(new Set(methods)).toEqual(new Set(['GET']));
    });
  });
});
