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

  // The plan says "for 20 s"; the store counts the board unreachable after three missed status polls, which with the
  // poller's back-off (5 s, then 10 s, then 20 s) is about 35 s without an answer.
  test.describe('On /device/status not answering (three polls), then answering', () => {
    test('the strip shows "No answer from the board", then recovers without a reload', async ({
      page,
    }) => {
      // Playwright's fake clock drives the app's timers, so the missed polls and the recovery take seconds, not a
      // minute; each poll of the expectation moves the page's clock on.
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
      await expect
        .poll(
          async () => {
            await page.clock.runFor(5000);
            return strip.getByText('No answer from the board').isVisible();
          },
          { timeout: 30000 },
        )
        .toBe(true);
      await expect(banner.getByText('No answer from the board')).toBeVisible();

      answering = true;
      await expect
        .poll(
          async () => {
            await page.clock.runFor(5000);
            return strip.getByText('Board OK').isVisible();
          },
          { timeout: 30000 },
        )
        .toBe(true);
      await expect(banner).toHaveText('');
      expect(loads).toBe(1);
    });
  });
});
