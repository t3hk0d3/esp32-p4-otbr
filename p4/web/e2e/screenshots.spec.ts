// Screenshots for a visual check, saved to $OTBR_SHOTS_DIR. Runs only when that is set (playwright.config.ts), never
// in `make web-e2e`:  OTBR_SHOTS_DIR=/tmp/shots npx playwright test screenshots
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { stubTopology, stubZigbee } from './board';

const DIR = process.env.OTBR_SHOTS_DIR ?? '';
const SIZES = [
  [375, 812],
  [900, 1000],
  [1280, 800],
] as const;
const PAGES = [
  ['overview', '/ui/', 'Overview'],
  ['board', '/ui/board', 'Board'],
  ['radios', '/ui/radios', 'Radios'],
  ['ethernet', '/ui/ethernet', 'Ethernet'],
  ['usbip', '/ui/usbip', 'USB/IP'],
  ['firmware', '/ui/firmware', 'Firmware'],
  ['security', '/ui/security', 'Security'],
  ['logs', '/ui/logs', 'Logs'],
  ['capture', '/ui/capture', 'Packet capture'],
  ['about', '/ui/about', 'About'],
  ['network', '/ui/thread/network', 'Network'],
  ['routing', '/ui/thread/routing', 'Routing'],
  ['mesh-tools', '/ui/thread/tools', 'Mesh tools'],
  ['console', '/ui/thread/console', 'Console'],
  ['zigbee', '/ui/zigbee', 'Coordinator'],
] as const;

for (const [width, height] of SIZES) {
  for (const scheme of ['light', 'dark'] as const) {
    test.describe(`${width}x${height} ${scheme}`, () => {
      test.use({ viewport: { width, height }, colorScheme: scheme });

      for (const [name, route, title] of PAGES) {
        test(name, async ({ page }) => {
          if (name === 'zigbee') await stubZigbee(page);
          await page.goto(route);
          await expect(
            page.getByRole('main').getByRole('heading', { name: title, exact: true }),
          ).toHaveCount(1);
          await page.evaluate(() => document.fonts.ready);
          await page.waitForLoadState('networkidle');
          await page.screenshot({
            path: join(DIR, `${name}-${width}x${height}-${scheme}.png`),
            fullPage: true,
          });
        });
      }
    });
  }
}

test.describe('375x812 light, board not answering', () => {
  test.use({ viewport: { width: 375, height: 812 }, colorScheme: 'light' });

  test('overview offline', async ({ page }) => {
    await page.clock.install();
    let answering = true;
    await page.route(
      (url) => url.pathname === '/device/status',
      (route) => (answering ? route.fallback() : route.abort('connectionrefused')),
    );
    await page.goto('/ui/');
    await expect(page.getByRole('main').getByRole('heading', { name: 'Overview' })).toHaveCount(1);
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
    answering = false;
    const banner = page.locator('[data-offline]').getByText('No answer from the board');
    await expect
      .poll(async () => {
        await page.clock.runFor(5000);
        return banner.isVisible();
      })
      .toBe(true);
    // The banner's own seconds count runs on the next tick.
    await page.clock.runFor(1000);
    await expect(page.locator('[data-offline]')).not.toContainText('Last answer 0 s ago');
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({
      path: join(DIR, 'overview-offline-375x812-light.png'),
      fullPage: true,
    });
  });
});

/** Opens Topology on a board stubbed with the preview's sample and loads it. */
async function loadTopology(page: Page): Promise<void> {
  await stubTopology(page);
  await page.goto('/ui/thread/topology');
  await page.getByRole('main').getByRole('button', { name: 'Load topology' }).click();
  await expect(page.getByRole('group', { name: 'Network map' })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await page.waitForLoadState('networkidle');
}

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`Topology loaded, 1280x800 ${scheme}`, () => {
    test.use({ viewport: { width: 1280, height: 800 }, colorScheme: scheme });

    test('topology loaded', async ({ page }) => {
      await loadTopology(page);
      await page.screenshot({
        path: join(DIR, `topology-loaded-1280x800-${scheme}.png`),
        fullPage: true,
      });
    });
  });

  test.describe(`Topology loaded, 375x812 ${scheme}`, () => {
    test.use({ viewport: { width: 375, height: 812 }, colorScheme: scheme });

    test('topology table card', async ({ page }) => {
      await loadTopology(page);
      const devices = page.getByRole('main').getByRole('region', { name: 'Devices' });
      await devices.locator('tbody tr').nth(5).scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(DIR, `topology-table-375x812-${scheme}.png`) });
    });

    test('topology dialog', async ({ page }) => {
      await loadTopology(page);
      await page.getByRole('group', { name: 'Network map' }).locator('g[data-id="r34"]').click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.screenshot({ path: join(DIR, `topology-dialog-375x812-${scheme}.png`) });
    });
  });
}
