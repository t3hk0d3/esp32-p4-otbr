import { expect, test } from '@playwright/test';
import { requests, routeStatus, stubMissingAnswers } from './board';

/** The old Thread GUI's and the Thread REST API's paths (esp_ot_br_server), besides everything under /node. */
const THREAD_GUI = [
  '/diagnostics',
  '/get_properties',
  '/available_network',
  '/node_information',
  '/topology',
  '/ping',
  '/ipaddr',
  '/commission',
];

const isThreadGui = (url: URL) =>
  url.pathname === '/node' ||
  url.pathname.startsWith('/node/') ||
  THREAD_GUI.includes(url.pathname);

test.use({ viewport: { width: 1280, height: 800 } });

test.beforeEach(async ({ page }) => {
  await stubMissingAnswers(page);
});

test.describe('rescue', () => {
  test.describe('On /device/status in RADIO_FAULT and every /node/ and Thread GUI request failing', () => {
    test('Overview and Board render, the strip shows the fault, the sidebar navigates', async ({
      page,
    }) => {
      await routeStatus(page, (s) => ({
        ...s,
        mode: 'RADIO_FAULT',
        fault_reason: 'rcp timeout',
        thread: null,
        uptime_s: 29990,
      }));
      await page.route(isThreadGui, (route) => route.abort());
      const seen = requests(page);
      const strip = page.getByRole('region', { name: 'Status' });
      const main = page.getByRole('main');
      const sidebar = page.getByRole('navigation', { name: 'Pages' });

      await page.goto('/ui/');
      await expect(main.getByRole('heading', { name: 'Overview' })).toHaveCount(1);
      await expect(strip.getByText('Radio fault')).toBeVisible();
      await expect(
        strip.getByText('The radio stopped answering (rcp timeout).', { exact: false }),
      ).toBeVisible();

      await sidebar.getByRole('link', { name: 'Board' }).click();
      await expect(page).toHaveURL(/\/ui\/board$/);
      await expect(main.getByRole('heading', { name: 'Board', exact: true })).toHaveCount(1);
      await expect(main.getByRole('region', { name: 'Board status' })).toBeVisible();
      await expect(strip.getByText('Radio fault')).toBeVisible();

      await sidebar.getByRole('link', { name: 'Overview' }).click();
      await expect(page).toHaveURL(/\/ui\/$/);
      await expect(main.getByRole('heading', { name: 'Overview' })).toHaveCount(1);

      // Rescue: besides the UI's own files (and the browser's favicon), these two pages call only /device/....
      const calls = seen
        .map((r) => new URL(r.url()).pathname)
        .filter((p) => !/^\/ui(\/|$)/.test(p) && p !== '/favicon.ico');
      expect(calls.length).toBeGreaterThan(0);
      expect(calls.filter((p) => !p.startsWith('/device/'))).toEqual([]);
    });
  });

  // The store counts the board unreachable after three missed status polls at its fixed 5 s rate: 15 s after the last
  // answer when the board refuses (as here), 20 s when each poll times out. Answers resuming show within one period.
  test.describe('On /device/status not answering (three polls), then answering', () => {
    test('the strip shows "No answer from the board" within 20 s, then recovers within 10 s without a reload', async ({
      page,
    }) => {
      // Playwright's fake clock drives the app's timers, so the missed polls and the recovery take seconds, not a
      // minute; each poll of the expectation moves the page's clock on by one second.
      await page.clock.install();
      let answering = true;
      await page.route(
        (url) => url.pathname === '/device/status',
        (route) => (answering ? route.fallback() : route.abort('connectionrefused')),
      );
      const strip = page.getByRole('region', { name: 'Status' });
      const banner = page.locator('[data-offline]');
      let loads = 0;
      page.on('load', () => {
        loads += 1;
      });

      await page.goto('/ui/');
      await expect(strip.getByText('Board OK')).toBeVisible();
      await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);

      answering = false;
      let firstBanner = '';
      await expect
        .poll(
          async () => {
            await page.clock.runFor(1000);
            if (!(await strip.getByText('No answer from the board').isVisible())) return false;
            // A frame on, so the banner's effect has read the clock (it is paused between steps).
            await page.clock.runFor(20);
            firstBanner = (await banner.textContent()) ?? '';
            return true;
          },
          { timeout: 30000 },
        )
        .toBe(true);
      // The banner counts from the last answer the store had.
      const ago = Number(/Last answer (\d+) s ago/.exec(firstBanner)?.[1]);
      expect(ago).toBeGreaterThan(0);
      expect(ago).toBeLessThanOrEqual(20);

      answering = true;
      let seconds = 0;
      await expect
        .poll(
          async () => {
            await page.clock.runFor(1000);
            seconds += 1;
            return strip.getByText('Board OK').isVisible();
          },
          { timeout: 30000 },
        )
        .toBe(true);
      expect(seconds).toBeLessThanOrEqual(10);
      await expect(banner).toHaveText('');
      expect(loads).toBe(1);
    });
  });

  const RESCUE_PAGES = [
    { route: '/ui/radios', heading: 'Radios', section: 'Radios', role: 'table' as const },
    {
      route: '/ui/ethernet',
      heading: 'Ethernet',
      section: 'Setup and interfaces',
      role: 'region' as const,
    },
    {
      route: '/ui/firmware',
      heading: 'Firmware',
      section: 'Border Router',
      role: 'region' as const,
    },
    { route: '/ui/logs', heading: 'Logs', section: 'Live', role: 'region' as const },
  ];

  for (const [name, change] of [
    [
      'the radio in fault',
      (s: Record<string, unknown>) => ({
        ...s,
        mode: 'RADIO_FAULT',
        fault_reason: 'rcp timeout',
        thread: null,
      }),
    ],
    [
      'a packet capture running',
      (s: Record<string, unknown>) => ({
        ...s,
        mode: 'SNIFFER',
        thread: null,
        sniffer: {
          active: true,
          ended_by_fault: false,
          channel: 15,
          frames: 10,
          drops: 0,
          elapsed_s: 5,
          duration_s: 60,
        },
      }),
    ],
  ] as const) {
    test.describe(`On ${name}, with every /node/ and Thread GUI request failing`, () => {
      test('Radios, Ethernet, Firmware and Logs render and make no Thread request', async ({
        page,
      }) => {
        await routeStatus(page, change);
        await page.route(isThreadGui, (route) => route.abort());
        const seen = requests(page);
        for (const p of RESCUE_PAGES) {
          await page.goto(p.route);
          const main = page.getByRole('main');
          await expect(main.getByRole('heading', { name: p.heading, exact: true })).toHaveCount(1);
          await expect(main.getByRole(p.role, { name: p.section, exact: true })).toBeVisible();
          await page.waitForLoadState('networkidle');
        }
        const thread = seen.map((r) => new URL(r.url())).filter(isThreadGui);
        expect(thread.map((u) => u.pathname)).toEqual([]);
      });
    });
  }
});
