import { expect, test } from '@playwright/test';
import { NAV } from '../src/shell/nav';
import { consoleErrors, requests, smallFields } from './board';

const ITEMS = NAV.flatMap((g) => g.items);
const SIZES = [
  { name: 'phone', width: 375, height: 812 },
  { name: 'tablet', width: 900, height: 1000 },
  { name: 'wide', width: 1280, height: 800 },
];
const WIDE = { width: 1280, height: 800 };

test.describe('routes', () => {
  for (const size of SIZES) {
    for (const scheme of ['light', 'dark'] as const) {
      test.describe(`For every NAV route, ${size.name} ${size.width}x${size.height}, ${scheme}`, () => {
        test.use({ viewport: { width: size.width, height: size.height }, colorScheme: scheme });

        for (const item of ITEMS) {
          test(`${item.route} renders its title with no console error`, async ({ page }) => {
            const errors = consoleErrors(page);
            await page.goto(item.route);
            await expect(
              page.getByRole('main').getByRole('heading', { name: item.label, exact: true }),
            ).toHaveCount(1);
            await expect(page.locator('html')).toHaveAttribute('data-theme', scheme);
            // Every GET of the first round (pollers, the Overview's sequential reads) has answered.
            await page.waitForLoadState('networkidle');
            expect(errors).toEqual([]);
          });
        }
      });
    }
  }

  test.describe('On a touch screen', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('no field on any page has text so small that pressing it zooms the page', async ({
      page,
    }) => {
      const small: string[] = [];
      for (const item of ITEMS) {
        await page.goto(item.route);
        await expect(
          page.getByRole('main').getByRole('heading', { name: item.label, exact: true }),
        ).toHaveCount(1);
        await page.waitForLoadState('networkidle');
        for (const field of await smallFields(page)) small.push(`${item.route} ${field}`);
      }
      expect(small).toEqual([]);
    });
  });

  for (const size of [
    { name: 'phone', width: 390, height: 600 },
    { name: 'wide', width: 1280, height: 400 },
  ])
    test.describe(`On a board that stops answering, ${size.name}`, () => {
      test.use({ viewport: size });

      test('the banner stays in view on a page that is scrolled', async ({ page }) => {
        await page.goto('/ui/board');
        await expect(
          page.getByRole('main').getByRole('heading', { name: 'Board', exact: true }),
        ).toBeAttached();
        await page.waitForLoadState('networkidle');
        await page.route('**/*', (route) => route.abort());
        const banner = page.locator('[data-offline]');
        await expect(banner).toContainText('No answer from the board', { timeout: 30_000 });
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
        expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
        await expect(banner).toBeInViewport();
      });
    });

  test.describe('On first load of /ui/', () => {
    test.use({ viewport: WIDE });

    test('at most 6 requests go to /ui/', async ({ page }) => {
      const seen = requests(page);
      await page.goto('/ui/', { waitUntil: 'load' });
      await expect(page.getByRole('main').getByRole('heading', { name: 'Overview' })).toHaveCount(
        1,
      );
      await page.evaluate(() => document.fonts.ready);
      await page.waitForLoadState('networkidle');
      const ui = seen.map((r) => new URL(r.url()).pathname).filter((p) => /^\/ui(\/|$)/.test(p));
      expect(ui[0]).toBe('/ui/');
      expect(ui.length, ui.join('\n')).toBeLessThanOrEqual(6);
    });
  });

  test.describe('On first load of /ui/thread/network (a page of the lazy chunk)', () => {
    test.use({ viewport: WIDE });

    test('at most 8 requests go to /ui/: the six of /ui/, the page chunk and its stylesheet', async ({
      page,
    }) => {
      const seen = requests(page);
      await page.goto('/ui/thread/network', { waitUntil: 'load' });
      await expect(
        page.getByRole('main').getByRole('heading', { name: 'Network', exact: true }),
      ).toHaveCount(1);
      await page.evaluate(() => document.fonts.ready);
      await page.waitForLoadState('networkidle');
      const ui = seen.map((r) => new URL(r.url()).pathname).filter((p) => /^\/ui(\/|$)/.test(p));
      expect(ui.length, ui.join('\n')).toBeLessThanOrEqual(8);
      expect(ui.filter((p) => p.endsWith('.css'))).toHaveLength(2);
    });
  });

  test.describe("On a lazy page's stylesheet that cannot be fetched", () => {
    test.use({ viewport: WIDE });

    test('shows "Page not loaded", and the menu keeps working', async ({ page }) => {
      await page.goto('/ui/');
      await expect(page.getByRole('main').getByRole('heading', { name: 'Overview' })).toHaveCount(
        1,
      );
      await page.route('**/ui/a/*.css', (route) => route.abort());
      const menu = page.getByRole('navigation', { name: 'Pages' });
      await menu.getByRole('link', { name: 'Packet capture' }).click();
      await expect(page.getByRole('main').getByText('Page not loaded')).toBeVisible();
      await menu.getByRole('link', { name: 'Overview' }).click();
      await expect(page.getByRole('main').getByRole('heading', { name: 'Overview' })).toHaveCount(
        1,
      );
    });
  });

  test.describe('On visiting every page', () => {
    test.use({ viewport: WIDE });

    test('no request leaves the preview origin and none asks for check=true', async ({
      page,
      baseURL,
    }) => {
      const seen = requests(page);
      for (const item of ITEMS) {
        await page.goto(item.route);
        await expect(
          page.getByRole('main').getByRole('heading', { name: item.label, exact: true }),
        ).toHaveCount(1);
      }
      expect(seen.length).toBeGreaterThan(0);
      const origin = new URL(baseURL ?? '').origin;
      const away = seen.map((r) => r.url()).filter((u) => new URL(u).origin !== origin);
      expect(away).toEqual([]);
      // Only the Firmware page may ask the board to check GitHub (and only for a stale cached state).
      const check = seen
        .filter((r) => !r.frame().url().includes('/ui/firmware'))
        .map((r) => r.url())
        .filter((u) => new URL(u).searchParams.get('check') === 'true');
      expect(check).toEqual([]);
    });
  });

  test.describe('On reloading /ui/board (deep link)', () => {
    test('the Board page renders', async ({ page }) => {
      await page.goto('/ui/board');
      await page.reload();
      await expect(
        page.getByRole('main').getByRole('heading', { name: 'Board', exact: true }),
      ).toHaveCount(1);
      await expect(page.getByRole('region', { name: 'Board status' })).toBeVisible();
    });
  });

  const NEW_ROUTES = [
    'radios',
    'ethernet',
    'usbip',
    'firmware',
    'security',
    'logs',
    'capture',
    'about',
    'thread-network',
    'routing',
    'topology',
    'mesh-tools',
    'console',
    'zigbee',
  ].map((id) => ITEMS.find((i) => i.id === id) as (typeof ITEMS)[number]);

  for (const size of SIZES.filter((x) => x.name !== 'tablet')) {
    test.describe(`On the hardware, system, Thread and Zigbee pages, ${size.name}`, () => {
      test.use({ viewport: { width: size.width, height: size.height } });

      for (const item of NEW_ROUTES) {
        test(`${item.route} has no horizontal overflow`, async ({ page }) => {
          await page.goto(item.route);
          await expect(
            page.getByRole('main').getByRole('heading', { name: item.label, exact: true }),
          ).toHaveCount(1);
          await page.waitForLoadState('networkidle');
          const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          );
          expect(overflow).toBeLessThanOrEqual(0);
        });
      }
    });
  }

  test.describe('On reloading a hardware, system, Thread or Zigbee page (deep link)', () => {
    for (const item of NEW_ROUTES) {
      test(`${item.route} renders after a reload`, async ({ page }) => {
        await page.goto(item.route);
        await page.reload();
        await expect(
          page.getByRole('main').getByRole('heading', { name: item.label, exact: true }),
        ).toHaveCount(1);
      });
    }
  });

  test.describe('On /ui/unknown', () => {
    test('"No such page" renders', async ({ page }) => {
      await page.goto('/ui/unknown');
      await expect(page.getByRole('heading', { name: 'No such page' })).toBeVisible();
    });
  });
});

/** The old page names of the board's firmware and the route each lands on (esp_br_web_route.c). */
const OLD_PAGES: [string, string][] = [
  ['/', '/ui/'],
  ['/index.html', '/ui/'],
  ['/diagnostics.html', '/ui/board'],
  ['/network.html', '/ui/thread/network'],
  ['/topology.html', '/ui/thread/topology'],
  ['/routing.html', '/ui/thread/routing'],
  ['/commission.html', '/ui/thread/tools'],
  ['/addresses.html', '/ui/thread/tools'],
  ['/tools.html', '/ui/thread/tools'],
  ['/console.html', '/ui/thread/console'],
  ['/radios.html', '/ui/radios'],
  ['/ethernet.html', '/ui/ethernet'],
  ['/usbip.html', '/ui/usbip'],
  ['/firmware.html', '/ui/firmware'],
  ['/logs.html', '/ui/logs'],
  ['/capture.html', '/ui/capture'],
  ['/about.html', '/ui/about'],
];

test.describe('On an old page name', () => {
  test.use({ viewport: WIDE });

  for (const [old, route] of OLD_PAGES) {
    test(`GET ${old} lands on ${route} and its page shows`, async ({ page }) => {
      const item = ITEMS.find((i) => i.route === route) as (typeof ITEMS)[number];
      await page.goto(old);
      await expect(page).toHaveURL(new RegExp(`${route}$`));
      await expect(
        page.getByRole('main').getByRole('heading', { name: item.label, exact: true }),
      ).toHaveCount(1);
    });
  }

  test('the answer is a 302 with the new path in Location, no-cache and an empty body', async ({
    page,
  }) => {
    const res = await page.request.get('/network.html?x=1', { maxRedirects: 0 });
    expect(res.status()).toBe(302);
    expect(res.headers().location).toBe('/ui/thread/network');
    expect(res.headers()['cache-control']).toBe('no-cache');
    expect(await res.text()).toBe('');
  });
});

test.describe('On /static/api.js', () => {
  test('the answer is 404', async ({ page }) => {
    const res = await page.request.get('/static/api.js');
    expect(res.status()).toBe(404);
  });
});

test.describe('Board page Reboot', () => {
  test.use({ viewport: WIDE });

  for (const close of ['Escape', 'Cancel'] as const) {
    test(`On ${close}: the dialog closes, nothing is posted and focus returns to Reboot`, async ({
      page,
    }) => {
      const seen = requests(page);
      await page.goto('/ui/board');
      const reboot = page.getByRole('button', { name: 'Reboot', exact: true });
      await reboot.click();
      const dialog = page.getByRole('dialog', { name: 'Reboot the board' });
      await expect(dialog).toBeVisible();
      await expect
        .poll(() => page.evaluate(() => document.activeElement?.closest('dialog') != null))
        .toBe(true);

      if (close === 'Escape') await page.keyboard.press('Escape');
      else await dialog.getByRole('button', { name: 'Cancel' }).click();

      await expect(dialog).toBeHidden();
      await expect(reboot).toBeFocused();
      const posted = seen.filter(
        (r) => r.method() === 'POST' && new URL(r.url()).pathname === '/device/reboot',
      );
      expect(posted).toEqual([]);
    });
  }
});

test.describe('Page search', () => {
  test.use({ viewport: WIDE });

  test('On Ctrl+K: opens with focus in the input; ArrowDown and Enter go to the page', async ({
    page,
  }) => {
    await page.goto('/ui/');
    await expect(page.getByRole('main').getByRole('heading', { name: 'Overview' })).toHaveCount(1);
    await page.keyboard.press('Control+k');
    const input = page.getByRole('combobox', { name: 'Search pages' });
    await expect(input).toBeFocused();
    // An empty query lists every page in NAV order: Overview, then Board.
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/ui\/board$/);
    await expect(
      page.getByRole('main').getByRole('heading', { name: 'Board', exact: true }),
    ).toHaveCount(1);
    await expect(page.getByRole('dialog', { name: 'Search pages' })).toBeHidden();
  });

  test('On Escape: closes and focus returns to the element focused before', async ({ page }) => {
    await page.goto('/ui/');
    const link = page
      .getByRole('navigation', { name: 'Pages' })
      .getByRole('link', { name: 'Radios' });
    await link.focus();
    await page.keyboard.press('Control+k');
    await expect(page.getByRole('combobox', { name: 'Search pages' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Search pages' })).toBeHidden();
    await expect(link).toBeFocused();
  });
});

test.describe('Copy on plain http', () => {
  test.use({ viewport: WIDE });

  test('After clicking a Copy button on the Overview: focus stays on it', async ({ page }) => {
    // The preview's 127.0.0.1 is a secure context; the board's http://<ip>/ is not and has no navigator.clipboard.
    await page.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, 'clipboard', { get: () => undefined });
    });
    await page.goto('/ui/');
    const copy = page.getByRole('main').getByRole('button', { name: 'Copy' }).first();
    await copy.click();
    await expect(page.getByRole('main').getByRole('status').getByText('Copied')).toBeVisible();
    await expect(copy).toBeFocused();
  });
});
