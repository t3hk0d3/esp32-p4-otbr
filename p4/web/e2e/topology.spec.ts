import { test as base, expect, type Locator, type Page, type Request } from '@playwright/test';
import { consoleErrors, requests, routeStatus, stubTopology } from './board';

// The Topology page against a board stubbed with the preview's sample scan (tools/topology_preview/sample.json).
// Every test also checks that the console shows no error and that no request goes to Thread REST (/node...).

const ROUTE = '/ui/thread/topology';
const WIDE = { width: 1280, height: 800 };
const PHONE = { width: 375, height: 812 };
/** A 64-character nickname with no space to break at. */
const LONG_NAME = 'Living-room-ceiling-light-above-the-sofa-next-to-the-big-window1';

const test = base.extend<{ watch: Request[] }>({
  watch: [
    async ({ page }, use) => {
      const errors = consoleErrors(page);
      const seen = requests(page);
      await use(seen);
      expect(errors).toEqual([]);
      const rest = seen.map((r) => new URL(r.url()).pathname).filter((p) => p.startsWith('/node'));
      expect(rest).toEqual([]);
    },
    { auto: true },
  ],
});

const main = (page: Page) => page.getByRole('main');
const map = (page: Page) => page.getByRole('group', { name: 'Network map' });
const node = (page: Page, id: string) => map(page).locator(`g[data-id="${id}"]`);
/** The ids of the map nodes that carry the dimming class. */
const dimmedNodes = (page: Page) =>
  map(page)
    .locator('g[data-id]')
    .evaluateAll((nodes) =>
      nodes
        .filter((n) => (n.getAttribute('class') ?? '').includes('dimmed'))
        .map((n) => n.getAttribute('data-id')),
    );
const deviceDialog = (page: Page, name: string) => page.getByRole('dialog', { name });

async function openTopology(page: Page): Promise<void> {
  await page.goto(ROUTE);
  await expect(main(page).getByRole('heading', { name: 'Topology', exact: true })).toHaveCount(1);
}

/** Opens the page on a board that scans the sample at once, and loads it. */
async function loadSample(page: Page): Promise<void> {
  await stubTopology(page);
  await openTopology(page);
  await main(page).getByRole('button', { name: 'Load topology' }).click();
  await expect(map(page)).toBeVisible();
}

test.describe('Topology', () => {
  test.use({ viewport: WIDE });

  test.describe('On /ui/thread/topology with an idle board', () => {
    test('shows the start view and sends no POST', async ({ page }) => {
      const posts = await stubTopology(page);
      await openTopology(page);
      await expect(main(page).getByRole('button', { name: 'Load topology' })).toBeEnabled();
      await page.waitForLoadState('networkidle');
      expect(posts).toEqual([]);
    });
  });

  test.describe('On a first visit', () => {
    test('makes at most 7 requests under /ui/', async ({ page, watch }) => {
      await stubTopology(page);
      await page.goto(ROUTE, { waitUntil: 'load' });
      await expect(main(page).getByRole('heading', { name: 'Topology', exact: true })).toHaveCount(
        1,
      );
      await page.evaluate(() => document.fonts.ready);
      await page.waitForLoadState('networkidle');
      const ui = watch.map((r) => new URL(r.url()).pathname).filter((p) => /^\/ui(\/|$)/.test(p));
      expect(ui.length, ui.join('\n')).toBeLessThanOrEqual(7);
    });
  });

  test.describe('On "Load topology" with a scan that runs for two polls', () => {
    test('shows a progress text, then the map, the tiles and the table', async ({ page }) => {
      const posts = await stubTopology(page, { running: 2 });
      await openTopology(page);
      await main(page).getByRole('button', { name: 'Load topology' }).click();
      await expect(
        main(page).getByRole('region', { name: 'Loading topology' }).getByRole('status'),
      ).toHaveText(/^Asking each router about its children: \d+ of \d+$/);
      await expect(map(page)).toBeVisible();
      for (const tile of ['network', 'devices', 'leader', 'routable-prefixes'])
        await expect(page.getByTestId(`tile-${tile}`)).toBeVisible();
      await expect(
        main(page).getByRole('region', { name: 'Devices' }).getByRole('row'),
      ).not.toHaveCount(0);
      expect(posts.map((p) => p.path)).toEqual(['/device/topology']);
    });
  });

  test.describe('On a click on a map node', () => {
    test("opens the dialog with that device's name; Esc closes it and the device stays lit; a click beside the map undims everything", async ({
      page,
    }) => {
      await loadSample(page);
      await node(page, 'r40').click();
      const dialog = deviceDialog(page, 'Unknown 0xa000');
      await expect(dialog).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect.poll(() => dimmedNodes(page)).toContain('r53');
      expect(await dimmedNodes(page)).not.toContain('r40');
      // The card's room beside the narrower map counts as the empty map.
      await map(page)
        .locator('xpath=..')
        .click({ position: { x: 4, y: 4 } });
      await expect.poll(() => dimmedNodes(page)).toEqual([]);
    });
  });

  test.describe('On the pointer over a router', () => {
    test("dims another router's end devices", async ({ page }) => {
      await loadSample(page);
      await node(page, 'r23').hover();
      await expect.poll(() => dimmedNodes(page)).toContain('c34817');
      expect(await dimmedNodes(page)).not.toContain('c23553');
    });
  });

  test.describe('On the keyboard alone', () => {
    test('Tab reaches a map node, Enter opens the dialog, and focus returns to the node after Close', async ({
      page,
    }) => {
      await loadSample(page);
      // The button before the map; focus() presses nothing.
      await main(page).getByRole('button', { name: 'Load again' }).focus();
      await page.keyboard.press('Tab');
      const focused = map(page).locator('g[data-id]:focus');
      await expect(focused).toHaveCount(1);
      const id = (await focused.getAttribute('data-id')) ?? '';
      const name = ((await focused.getAttribute('aria-label')) ?? '').split(', ')[0] ?? '';
      await page.keyboard.press('Enter');
      const dialog = deviceDialog(page, name);
      await expect(dialog).toBeVisible();
      await dialog.getByRole('button', { name: 'Close', exact: true }).focus();
      await page.keyboard.press('Enter');
      await expect(dialog).toBeHidden();
      await expect(node(page, id)).toBeFocused();
      // The device stays lit until Esc.
      await expect.poll(() => dimmedNodes(page)).not.toEqual([]);
      expect(await dimmedNodes(page)).not.toContain(id);
      await page.keyboard.press('Escape');
      await expect.poll(() => dimmedNodes(page)).toEqual([]);
    });

    test('Esc on the dialog closes it and the device stays lit', async ({ page }) => {
      await loadSample(page);
      await main(page).getByRole('button', { name: 'Load again' }).focus();
      await page.keyboard.press('Tab');
      const focused = map(page).locator('g[data-id]:focus');
      const id = (await focused.getAttribute('data-id')) ?? '';
      await page.keyboard.press('Enter');
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toBeHidden();
      await expect(node(page, id)).toBeFocused();
      await expect.poll(() => dimmedNodes(page)).not.toEqual([]);
      expect(await dimmedNodes(page)).not.toContain(id);
    });
  });

  test.describe('On "Rename" and "Save"', () => {
    test('shows the new name in the table and on the map, also after a reload', async ({
      page,
    }) => {
      // Counts the writes of the nicknames: Enter in the field saves once.
      await page.addInitScript(() => {
        const set = Storage.prototype.setItem;
        (window as unknown as { nameWrites: number }).nameWrites = 0;
        Storage.prototype.setItem = function (key: string, value: string) {
          if (key === 'topology:names') (window as unknown as { nameWrites: number }).nameWrites++;
          set.call(this, key, value);
        };
      });
      await loadSample(page);
      await node(page, 'r40').click();
      const dialog = deviceDialog(page, 'Unknown 0xa000');
      await dialog.getByRole('button', { name: 'Rename' }).click();
      const field = dialog.getByRole('textbox');
      await expect(field).toBeFocused();
      await field.fill('Hall router');
      await page.keyboard.press('Enter');
      await expect(deviceDialog(page, 'Hall router')).toBeVisible();
      expect(
        await page.evaluate(() => (window as unknown as { nameWrites: number }).nameWrites),
      ).toBe(1);
      await page.keyboard.press('Escape');
      const devices = main(page).getByRole('region', { name: 'Devices' });
      await expect(devices.getByRole('button', { name: 'Hall router', exact: true })).toBeVisible();
      await expect(node(page, 'r40')).toHaveAttribute('aria-label', /^Hall router, /);
      await expect(node(page, 'r40').locator('text[data-label]')).toHaveText('Hall router');

      await page.reload();
      await main(page).getByRole('button', { name: 'Show last result' }).click();
      await expect(devices.getByRole('button', { name: 'Hall router', exact: true })).toBeVisible();
      await expect(node(page, 'r40')).toHaveAttribute('aria-label', /^Hall router, /);
    });
  });

  test.describe('On "Show on map" in a dialog opened from a table row far down the page', () => {
    test("the map card is in view afterwards, with focus on the device's node", async ({
      page,
    }) => {
      await loadSample(page);
      const devices = main(page).getByRole('region', { name: 'Devices' });
      const row = devices.getByRole('row').last();
      const id = await row.getAttribute('data-id');
      const last = row.getByRole('button').first();
      await last.scrollIntoViewIfNeeded();
      await expect(page.locator('#topology-map')).not.toBeInViewport();
      await last.click();
      await page.getByRole('dialog').getByRole('button', { name: 'Show on map' }).click();
      await expect(page.getByRole('dialog')).toBeHidden();
      await expect(page.locator('#topology-map')).toBeInViewport({ ratio: 0.5 });
      await expect(node(page, id ?? '')).toBeFocused();
    });
  });

  test.describe('On a tap on a node (a touch screen), then Close', () => {
    test.use({ hasTouch: true });

    test('the device stays lit; a tap on the empty map undims everything', async ({ page }) => {
      await loadSample(page);
      await node(page, 'r40').tap();
      const dialog = deviceDialog(page, 'Unknown 0xa000');
      await expect(dialog).toBeVisible();
      await dialog.getByRole('button', { name: 'Close', exact: true }).tap();
      await expect(dialog).toBeHidden();
      await expect.poll(() => dimmedNodes(page)).toContain('r53');
      expect(await dimmedNodes(page)).not.toContain('r40');
      await map(page).tap({ position: { x: 4, y: 4 } });
      await expect.poll(() => dimmedNodes(page)).toEqual([]);
    });
  });

  test.describe('On "Load topology" while the gate says Thread is stopped (a stubbed status)', () => {
    test('the button is disabled and the gate line shows', async ({ page }) => {
      const posts = await stubTopology(page);
      await routeStatus(page, (s) => ({ ...s, mode: 'SNIFFER' }));
      await openTopology(page);
      await expect(
        main(page).getByText(
          'A packet capture is running: the Thread network is stopped until it ends.',
        ),
      ).toBeVisible();
      await expect(main(page).getByRole('button', { name: 'Load topology' })).toBeDisabled();
      expect(posts).toEqual([]);
    });
  });

  test.describe('On the light and the dark theme', () => {
    test("the map's router fill and label colour differ between the themes (they come from tokens)", async ({
      browser,
    }) => {
      const colours: Record<string, string[]> = {};
      for (const scheme of ['light', 'dark'] as const) {
        const context = await browser.newContext({ viewport: WIDE, colorScheme: scheme });
        const page = await context.newPage();
        const errors = consoleErrors(page);
        await loadSample(page);
        await expect(page.locator('html')).toHaveAttribute('data-theme', scheme);
        const disc = node(page, 'r40').locator('circle').first();
        const label = node(page, 'r40').locator('text[data-label]');
        colours[scheme] = [
          await disc.evaluate((e) => getComputedStyle(e).fill),
          await label.evaluate((e) => getComputedStyle(e).fill),
        ];
        expect(errors).toEqual([]);
        await context.close();
      }
      expect(colours.light?.[0]).not.toBe(colours.dark?.[0]);
      expect(colours.light?.[1]).not.toBe(colours.dark?.[1]);
    });
  });

  for (const scheme of ['light', 'dark'] as const) {
    test.describe(`On a phone (375 px), ${scheme}`, () => {
      test.use({ viewport: PHONE, colorScheme: scheme });

      test('the page does not scroll sideways and the map scrolls inside its card', async ({
        page,
      }) => {
        await loadSample(page);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow).toBeLessThanOrEqual(0);
        const wrap = map(page).locator('xpath=..');
        expect(await wrap.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true);
        expect(await wrap.evaluate((e) => getComputedStyle(e).overflowX)).toBe('auto');
      });

      test('table rows are cards, and the dialog fits the screen', async ({ page }) => {
        await loadSample(page);
        const devices = main(page).getByRole('region', { name: 'Devices' });
        const row = devices.locator('tbody tr').first();
        expect(await row.evaluate((e) => getComputedStyle(e).display)).toBe('block');
        const cell = row.locator('td').nth(1);
        expect(await cell.evaluate((e) => getComputedStyle(e, '::before').content)).toBe('"Type"');
        await row.getByRole('button').first().click();
        const box = await page.getByRole('dialog').boundingBox();
        expect(box).not.toBeNull();
        expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
        expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(PHONE.width);
      });

      test("a 64-character nickname wraps in its row and in the dialog's title", async ({
        page,
      }) => {
        const ext = 'dd0000000000a000';
        await page.addInitScript(
          ({ key, name }) =>
            localStorage.setItem('topology:names', JSON.stringify({ [key]: name })),
          { key: ext, name: LONG_NAME },
        );
        await loadSample(page);
        const name = main(page)
          .getByRole('region', { name: 'Devices' })
          .getByRole('button', { name: LONG_NAME, exact: true });
        await expectWrapped(name);
        await name.click();
        const title = page.getByRole('dialog').getByRole('heading', { name: LONG_NAME });
        await expectWrapped(title);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow).toBeLessThanOrEqual(0);
      });
    });
  }
});

/** The element's text takes more than one line and ends inside the screen. */
async function expectWrapped(el: Locator): Promise<void> {
  const m = await el.evaluate((e) => {
    const r = e.getBoundingClientRect();
    return {
      right: r.right,
      height: r.height,
      line: Number.parseFloat(getComputedStyle(e).lineHeight) || 20,
      width: e.ownerDocument.documentElement.clientWidth,
    };
  });
  expect(m.height).toBeGreaterThan(m.line * 1.5);
  expect(m.right).toBeLessThanOrEqual(m.width);
}
