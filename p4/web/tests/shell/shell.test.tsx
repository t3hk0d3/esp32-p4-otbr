import { signal } from '@preact/signals';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeviceStatus, DeviceUpdate } from '../../src/api/types';
import type { Theme } from '../../src/lib/theme';
import { NAV } from '../../src/shell/nav';
import { Shell } from '../../src/shell/shell';
import { network, reachable, status, update, zigbee } from '../../src/state/board';
import { tucked } from '../../src/state/tucked';

/** Counts Router mounts: a route change must not remount it (preact-iso keeps the old route while one loads). */
const routerMounts = vi.hoisted(() => ({ count: 0 }));
vi.mock('preact-iso', async (importOriginal) => {
  const iso = await importOriginal<typeof import('preact-iso')>();
  const { useEffect } = await import('preact/hooks');
  const { h } = await import('preact');
  return {
    ...iso,
    Router: (props: Parameters<typeof iso.Router>[0]) => {
      useEffect(() => {
        routerMounts.count += 1;
      }, []);
      return h(iso.Router, props);
    },
  };
});

/** What the lazy page chunks give, per test: the pages by NAV id, or a rejection. */
const lazyChunk = vi.hoisted(() => ({
  load: (async () => ({})) as (id: string) => Promise<Record<string, unknown>>,
}));
vi.mock('../../src/shell/lazy_pages', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/shell/lazy_pages')>()),
  loadLazyPages: (id: string) => lazyChunk.load(id),
}));

const HEALTHY: DeviceStatus = {
  mode: 'BR_RUNNING',
  app: { version: '0.7.0', slot: 0 },
  zigbee_channel: null,
  otbr_channel: 'builtin-c6',
  fault_reason: null,
  storage_ok: true,
  thread: {
    role: 'router',
    network_name: 'ha-thread-bbc1',
    channel: 15,
    pan_id: '0xbbc1',
    ext_pan_id: '5965b57e30c0def4',
  },
};

const UPDATE = {
  state: 'done',
  release: { tag: 'v0.8.0', app: '0.8.0', rcp: null, url: 'x' },
  running: { app: '0.7.0', rcp: null },
  available: true,
} as unknown as DeviceUpdate;

function theme(): Theme {
  return { choice: signal('system'), effective: signal('light'), cycle: () => {} };
}

const realMatchMedia = window.matchMedia;

/** Stubs the viewport queries the shell asks: phone width and reduced motion. */
function viewport({ phone = false, reduced = false } = {}) {
  window.matchMedia = ((query: string) => ({
    matches: query.includes('max-width') ? phone : query.includes('reduce') ? reduced : false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
}

function open(path: string) {
  window.history.replaceState(null, '', path);
  return render(<Shell theme={theme()} />);
}

const sidebar = () => screen.getByRole('navigation', { name: 'Pages' });

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  status.value = HEALTHY;
  zigbee.value = null;
  update.value = null;
  network.value = null;
  reachable.value = true;
  lazyChunk.load = async () => ({});
  fetchMock = vi.fn(async () => new Response('{}'));
  vi.stubGlobal('fetch', fetchMock);
  viewport();
});

afterEach(() => {
  // Preact runs unmount effect cleanups after paint: inside act they run now, so the Overview's poller stops
  // before fetch is unstubbed.
  act(() => cleanup());
  window.matchMedia = realMatchMedia;
  vi.unstubAllGlobals();
});

describe('Shell', () => {
  describe('on a wide viewport (>= 1100 px)', () => {
    it('shows the sidebar with every group and item from NAV and the status strip', () => {
      open('/ui/');
      const links = within(sidebar())
        .getAllByRole('link')
        .map((a) => [a.textContent, a.getAttribute('href')]);
      expect(links).toEqual(NAV.flatMap((g) => g.items.map((i) => [i.label, i.route])));
      for (const g of NAV) {
        if (g.label)
          expect(within(sidebar()).getByRole('heading', { name: new RegExp(`^${g.label}`) }));
      }
      const strip = screen.getByRole('region', { name: 'Status' });
      expect(within(strip).getByText('Board OK')).toBeTruthy();
      expect(within(strip).getByText('Thread router')).toBeTruthy();
      expect(within(strip).getByText('Zigbee off')).toBeTruthy();
    });

    it('has the header, nav and main landmarks', () => {
      open('/ui/');
      expect(screen.getByRole('banner')).toBeTruthy();
      expect(sidebar()).toBeTruthy();
      expect(screen.getByRole('main')).toBeTruthy();
    });

    it('marks the current route\'s item as current (aria-current="page")', () => {
      // Not Routing: the chunk-not-answering scenario needs that lazy route unopened.
      open('/ui/zigbee');
      const current = within(sidebar())
        .getAllByRole('link')
        .filter((a) => a.getAttribute('aria-current') === 'page');
      expect(current.map((a) => a.textContent)).toEqual(['Coordinator']);
    });

    it('marks Overview as current at /ui/', () => {
      open('/ui/');
      expect(
        within(sidebar()).getByRole('link', { name: 'Overview' }).getAttribute('aria-current'),
      ).toBe('page');
    });

    it('shows a light on the thread and zigbee group names', () => {
      const { container } = open('/ui/');
      const light = (id: string) =>
        container
          .querySelector(`[data-group="${id}"] h2 [data-health]`)
          ?.getAttribute('data-health');
      expect(light('thread')).toBe('ok');
      expect(light('zigbee')).toBe('off');
      expect(light('hardware')).toBeUndefined();
      expect(light('system')).toBeUndefined();
    });

    it('names the group state in words', () => {
      open('/ui/');
      expect(within(sidebar()).getByRole('heading', { name: 'Thread OK' })).toBeTruthy();
      expect(within(sidebar()).getByRole('heading', { name: 'Zigbee off' })).toBeTruthy();
    });

    it('shows a dot on Firmware when update.available', () => {
      update.value = UPDATE;
      const { container } = open('/ui/');
      const fw = within(sidebar()).getByRole('link', { name: 'Firmware (update available)' });
      expect(fw.querySelector('[data-dot]')).not.toBeNull();
      expect(container.querySelectorAll('[data-dot]').length).toBe(1);
    });

    it('shows no dot without an update', () => {
      const { container } = open('/ui/');
      expect(container.querySelector('[data-dot]')).toBeNull();
    });

    it('makes no request of its own', () => {
      open('/ui/thread/console');
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('on a phone viewport (< 700 px) at /ui/', () => {
    it('shows no sidebar', () => {
      viewport({ phone: true });
      open('/ui/');
      // The live list inside main is the page list on a phone; the sidebar would sit next to main.
      for (const nav of screen.queryAllByRole('navigation'))
        expect(screen.getByRole('main').contains(nav)).toBe(true);
    });

    it('renders the live list of the Overview', () => {
      viewport({ phone: true });
      open('/ui/');
      const list = within(screen.getByRole('main')).getByRole('navigation', { name: 'Pages' });
      expect(
        within(list)
          .getByRole('link', { name: /^Network/ })
          .getAttribute('href'),
      ).toBe('/ui/thread/network');
    });
  });

  describe('on a phone viewport at another route', () => {
    it('has the top bar out of view for a page that needs the room, until something in it gets the focus', () => {
      viewport({ phone: true });
      open('/ui/board');
      const top = screen.getByRole('banner').closest('[data-top]') as HTMLElement;
      expect(top.hasAttribute('data-tucked')).toBe(false);
      act(() => {
        tucked.value = true;
      });
      expect(top.hasAttribute('data-tucked')).toBe(true);
      act(() => screen.getByRole('link', { name: 'Back to Overview' }).focus());
      expect(top.hasAttribute('data-tucked')).toBe(false);
    });

    it('shows a back link to /ui/ and the page title in the top bar, plus three tiny lights', () => {
      viewport({ phone: true });
      open('/ui/board');
      const header = screen.getByRole('banner');
      expect(
        within(header).getByRole('link', { name: 'Back to Overview' }).getAttribute('href'),
      ).toBe('/ui/');
      expect(within(header).getByRole('heading', { level: 1, name: 'Board' })).toBeTruthy();
      expect(
        within(header)
          .getAllByRole('img')
          .map((e) => e.getAttribute('aria-label')),
      ).toEqual(['Board: Board OK', 'Thread: Thread router', 'Zigbee: Zigbee off']);
    });

    it('shows no status strip and no sidebar', () => {
      viewport({ phone: true });
      open('/ui/board');
      expect(screen.queryByRole('region', { name: 'Status' })).toBeNull();
      expect(screen.queryByRole('navigation')).toBeNull();
    });
  });

  describe('on /ui/thread/topology', () => {
    it('shows the Topology page', async () => {
      const real = await vi.importActual<typeof import('../../src/shell/lazy_pages')>(
        '../../src/shell/lazy_pages',
      );
      lazyChunk.load = real.loadLazyPages;
      open('/ui/thread/topology');
      const main = screen.getByRole('main');
      expect(
        await within(main).findByText(
          'Every Thread device this border router can see, how they connect, and their addresses.',
        ),
      ).toBeTruthy();
      expect(within(main).getByRole('heading', { level: 1, name: 'Topology' })).toBeTruthy();
    });
  });

  describe('on the Topology chunk failing to load', () => {
    it('shows the load-error panel with Reload', async () => {
      // A lazy route remembers its first load, and the test above loaded Topology: this one gets a fresh shell.
      vi.resetModules();
      const fresh = await import('../../src/shell/shell');
      const asked: string[] = [];
      lazyChunk.load = (id) => {
        asked.push(id);
        return Promise.reject(new TypeError('Failed to fetch dynamically imported module'));
      };
      window.history.replaceState(null, '', '/ui/thread/topology');
      render(<fresh.Shell theme={theme()} />);
      const main = screen.getByRole('main');
      expect(
        await within(main).findByText(
          'This page could not be loaded. The board may have new firmware, or it does not answer.',
        ),
      ).toBeTruthy();
      expect(within(main).getByRole('button', { name: 'Reload' })).toBeTruthy();
      expect(asked).toEqual(['topology']);
    });
  });

  describe('on /ui/capture', () => {
    it('shows the Packet capture page once its chunk has loaded', async () => {
      const real = await vi.importActual<typeof import('../../src/shell/lazy_pages')>(
        '../../src/shell/lazy_pages',
      );
      const asked: string[] = [];
      lazyChunk.load = (id) => {
        asked.push(id);
        return real.loadLazyPages(id);
      };
      open('/ui/capture');
      expect(
        await within(screen.getByRole('main')).findByRole('heading', {
          level: 1,
          name: 'Packet capture',
        }),
      ).toBeTruthy();
      expect(asked).toEqual(['capture']);
    });

    // Vite rejects a dynamic import when the chunk's stylesheet cannot be fetched, as it does for the chunk itself.
    it.each([
      ['its chunk', new TypeError('Failed to fetch dynamically imported module')],
      ['its stylesheet', new Error('Unable to preload CSS for /ui/a/capture.css')],
    ])('shows "Page not loaded" when %s cannot be fetched', async (_what, reason) => {
      vi.resetModules();
      const fresh = await import('../../src/shell/shell');
      lazyChunk.load = () => Promise.reject(reason);
      window.history.replaceState(null, '', '/ui/capture');
      render(<fresh.Shell theme={theme()} />);
      expect(await within(screen.getByRole('main')).findByText('Page not loaded')).toBeTruthy();
    });
  });

  describe('on a route of the lazy chunk', () => {
    it('renders the page once the chunk has loaded', async () => {
      lazyChunk.load = async () => ({ 'mesh-tools': () => <p>Fake mesh tools page</p> });
      open('/ui/thread/tools');
      expect(
        await within(screen.getByRole('main')).findByText('Fake mesh tools page'),
      ).toBeTruthy();
    });
  });

  describe('on a lazy id the chunk does not have', () => {
    it('shows the load-error panel, with no link to an old page', async () => {
      open('/ui/thread/console');
      const main = screen.getByRole('main');
      expect(
        await within(main).findByText(
          'This page could not be loaded. The board may have new firmware, or it does not answer.',
        ),
      ).toBeTruthy();
      expect(within(main).queryByRole('link', { name: /old/i })).toBeNull();
    });
  });

  describe('on the pages the shell tests already open', () => {
    it.each(['/ui/', '/ui/board', '/ui/about'])(
      '%s has no "old page" link and no "not rebuilt" text',
      async (route) => {
        open(route);
        const main = screen.getByRole('main');
        await act(async () => {
          await Promise.resolve();
        });
        expect(within(main).queryByRole('link', { name: /old .*page/i })).toBeNull();
        expect(within(main).queryByText(/not rebuilt/i)).toBeNull();
        expect(within(main).queryByRole('heading', { name: 'No such page' })).toBeNull();
      },
    );
  });

  describe('on the chunk failing to load', () => {
    it('shows the load-error text and a Reload button; the strip and the sidebar are still there', async () => {
      lazyChunk.load = () =>
        Promise.reject(new TypeError('Failed to fetch dynamically imported module'));
      // A lazy route remembers its first load: no other test of this file opens this one.
      open('/ui/thread/network');
      const main = screen.getByRole('main');
      expect(
        await within(main).findByText(
          'This page could not be loaded. The board may have new firmware, or it does not answer.',
        ),
      ).toBeTruthy();
      expect(within(main).getByRole('button', { name: 'Reload' })).toBeTruthy();
      expect(screen.getByRole('navigation', { name: 'Pages' })).toBeTruthy();
      expect(screen.getByRole('region', { name: 'Status' })).toBeTruthy();
    });
  });

  describe('on the chunk not answering', () => {
    it('shows the load-error text after 15 s instead of keeping the old page for ever', async () => {
      vi.useFakeTimers();
      try {
        lazyChunk.load = () => new Promise(() => {});
        // A lazy route remembers its first load: no other test of this file opens this one.
        open('/ui/thread/routing');
        await act(async () => {
          await vi.advanceTimersByTimeAsync(14000);
        });
        expect(screen.queryByText(/This page could not be loaded/)).toBeNull();
        await act(async () => {
          await vi.advanceTimersByTimeAsync(1000);
        });
        // The Router shows the entered page a render after its loader settles.
        await act(async () => {
          await vi.advanceTimersByTimeAsync(100);
        });
        expect(
          within(screen.getByRole('main')).getByText(
            'This page could not be loaded. The board may have new firmware, or it does not answer.',
          ),
        ).toBeTruthy();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('on an unknown route under /ui/', () => {
    it('shows "No such page" and a link to the Overview', () => {
      open('/ui/nope');
      const main = screen.getByRole('main');
      expect(within(main).getByRole('heading', { name: 'No such page' })).toBeTruthy();
      expect(
        within(main).getByRole('link', { name: 'Go to the Overview' }).getAttribute('href'),
      ).toBe('/ui/');
    });
  });

  describe('on a dimmed group (stack off)', () => {
    it('its items stay links and carry the off state', () => {
      status.value = { ...HEALTHY, mode: 'NO_RADIO', otbr_channel: null, thread: null };
      open('/ui/');
      const net = within(sidebar()).getByRole('link', { name: 'Network' });
      expect(net.getAttribute('href')).toBe('/ui/thread/network');
      expect(net.getAttribute('data-state')).toBe('off');
      const radios = within(sidebar()).getByRole('link', { name: 'Radios' });
      expect(radios.getAttribute('data-state')).toBeNull();
    });

    it('says which radio to switch in one line', () => {
      status.value = { ...HEALTHY, mode: 'NO_RADIO', otbr_channel: null, thread: null };
      open('/ui/');
      expect(within(sidebar()).getByText('No radio runs Thread')).toBeTruthy();
      expect(within(sidebar()).getByText('No radio runs Zigbee')).toBeTruthy();
    });
  });

  describe('on a route change on a phone viewport', () => {
    it('the entering page gets the slide-in class', () => {
      viewport({ phone: true });
      const { container } = open('/ui/board');
      const page = () => container.querySelector('[data-page]') as HTMLElement;
      expect(page().className).not.toContain('slideIn');
      fireEvent.click(screen.getByRole('link', { name: 'Back to Overview' }));
      expect(window.location.pathname).toBe('/ui/');
      expect(page().className).toContain('slideIn');
    });
  });

  describe('on a route change with prefers-reduced-motion', () => {
    it('no slide-in class', () => {
      viewport({ phone: true, reduced: true });
      const { container } = open('/ui/board');
      fireEvent.click(screen.getByRole('link', { name: 'Back to Overview' }));
      expect(window.location.pathname).toBe('/ui/');
      expect((container.querySelector('[data-page]') as HTMLElement).className).not.toContain(
        'slideIn',
      );
    });
  });

  describe('on a route change on a wide viewport', () => {
    it('no slide-in class', () => {
      const { container } = open('/ui/board');
      fireEvent.click(within(sidebar()).getByRole('link', { name: 'About' }));
      expect(screen.getByRole('main').textContent).toContain('About');
      expect((container.querySelector('[data-page]') as HTMLElement).className).not.toContain(
        'slideIn',
      );
    });
  });

  describe('on the board not answering, then answering again', () => {
    it('the strip turns grey with "No answer from the board" and recovers without a reload', () => {
      const { container } = open('/ui/board');
      const strip = () => screen.getByRole('region', { name: 'Status' });
      act(() => {
        reachable.value = false;
      });
      expect(within(strip()).getByText('No answer from the board')).toBeTruthy();
      expect(
        [...strip().querySelectorAll('[data-health]')].map((e) => e.getAttribute('data-health')),
      ).toEqual(['unknown', 'unknown', 'unknown']);
      expect(
        container
          .querySelector('[data-group="thread"] h2 [data-health]')
          ?.getAttribute('data-health'),
      ).toBe('unknown');
      act(() => {
        reachable.value = true;
        status.value = { ...HEALTHY };
      });
      expect(within(strip()).queryByText('No answer from the board')).toBeNull();
      expect(within(strip()).getByText('Board OK')).toBeTruthy();
    });
  });

  describe('on the board not answering on a phone at /ui/', () => {
    it('shows the offline banner with its words', () => {
      viewport({ phone: true });
      reachable.value = false;
      const { container } = open('/ui/');
      const banner = container.querySelector('[data-offline]') as HTMLElement;
      expect(banner.textContent).toContain('No answer from the board');
      expect(banner.getAttribute('role')).toBe('status');
    });
  });

  describe('on a route change', () => {
    it('keeps the Router mounted (only the page inside it changes)', () => {
      open('/ui/board');
      const mounted = routerMounts.count;
      fireEvent.click(within(sidebar()).getByRole('link', { name: 'Console' }));
      fireEvent.click(within(sidebar()).getByRole('link', { name: 'About' }));
      expect(screen.getByRole('main').textContent).toContain('About');
      expect(routerMounts.count).toBe(mounted);
    });

    it('keeps the Router mounted on a phone, where the page slides in', () => {
      viewport({ phone: true });
      const { container } = open('/ui/board');
      const mounted = routerMounts.count;
      fireEvent.click(screen.getByRole('link', { name: 'Back to Overview' }));
      expect((container.querySelector('[data-page]') as HTMLElement).className).toContain(
        'slideIn',
      );
      expect(routerMounts.count).toBe(mounted);
    });
  });

  describe('on a network trial', () => {
    it('shows the trial banner above the page', () => {
      network.value = { trial: { vlans: [], remaining_s: 120 } };
      open('/ui/board');
      expect(screen.getByRole('region', { name: 'Network settings trial' })).toBeTruthy();
    });
  });
});
