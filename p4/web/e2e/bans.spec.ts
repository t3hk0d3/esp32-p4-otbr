import { test as base, expect, type Page } from '@playwright/test';
import { type BoardWrite, type StubBans, stubBans, stubTopology } from './board';

// The router ban list in the web UI: the Mesh tools section and the Topology dialog, against a stubbed board, at the
// desktop width and on a phone. The Mesh tools gate opens because the recording says Thread is a router.

const WIDTHS = [
  { name: '1280 px', size: { width: 1280, height: 800 } },
  { name: '375 px', size: { width: 375, height: 812 } },
];
const TOOLS = '/ui/thread/tools';
const TOPOLOGY = '/ui/thread/topology';
/** Two routers of the sample scan (tools/topology_preview/sample.json). */
const BANNED = 'aa00000000005c00';
const OTHER = 'f4ce36a1b2c3d4e5';
const FREE = 'dd0000000000a000';

const freshList = (): StubBans => ({
  active: true,
  capacity: 16,
  bans: [
    { ext_address: BANNED, router_id: 23, refused: 3, last_refused_s: 95 },
    { ext_address: OTHER, refused: 0 },
  ],
});

const test = base.extend<{ errors: string[]; writes: BoardWrite[] }>({
  errors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('console', (m) => {
        // The browser itself logs a 404 of the ban list ("Failed to load resource"); that is not the page's error.
        if (m.type() === 'error' && !m.location().url.endsWith('/device/thread/router_bans'))
          errors.push(m.text());
      });
      page.on('pageerror', (e) => errors.push(e.message));
      await use(errors);
      expect(errors).toEqual([]);
    },
    { auto: true },
  ],
  writes: async ({ page: _page }, use) => {
    await use([]);
  },
});

const main = (page: Page) => page.getByRole('main');

/** The "Router bans" section of the Mesh tools page, its fold open (on a phone it starts closed). */
async function bansSection(page: Page) {
  const section = page.locator('main #router-bans');
  await expect(section).toBeVisible();
  const fold = section.getByRole('button', { name: /Router bans/ });
  if ((await fold.count()) > 0 && (await fold.getAttribute('aria-expanded')) === 'false')
    await fold.click();
  await expect(section.getByText('Devices this board refuses as routers')).toBeVisible();
  return section;
}

/** The name button of a device in the Devices table; its accessible name adds the device's type. */
const deviceButton = (page: Page, name: string) =>
  main(page)
    .getByRole('region', { name: 'Devices' })
    .getByRole('button', { name: new RegExp(`^${name}(,|$)`) });

/** Opens Topology on a board that scans the sample, loads it and opens the dialog of the device named `name`. */
async function openDevice(page: Page, name: string) {
  await stubTopology(page);
  await page.goto(TOPOLOGY);
  await main(page).getByRole('button', { name: 'Load topology' }).click();
  await deviceButton(page, name).click();
  const dialog = page.getByRole('dialog', { name });
  await expect(dialog).toBeVisible();
  return dialog;
}

for (const { name, size } of WIDTHS) {
  test.describe(`Router bans at ${name}`, () => {
    test.use({ viewport: size });

    test.describe('On the Mesh tools page', () => {
      test('the section lists the stubbed entries and the status line', async ({
        page,
        writes,
      }) => {
        await stubBans(page, freshList(), writes);
        await page.goto(TOOLS);
        const section = await bansSection(page);
        await expect(section.getByText('2 of 16')).toBeVisible();
        await expect(section.getByText('In force: this board leads the network.')).toBeVisible();
        await expect(section.getByRole('row')).toHaveCount(3);
        await expect(section.getByText(BANNED)).toBeVisible();
        await expect(section.getByText(OTHER)).toBeVisible();
        await expect(section.getByText('Router now')).toHaveCount(1);
        expect(writes).toEqual([]);
      });

      test('Add sends POST with the typed address in lower case and the new row shows', async ({
        page,
        writes,
      }) => {
        await stubBans(page, freshList(), writes);
        await page.goto(TOOLS);
        const section = await bansSection(page);
        await section.getByLabel('Extended address').fill('AB:CD:EF:01:23:45:67:89');
        await section.getByRole('button', { name: 'Add' }).click();
        await expect(section.getByText('abcdef0123456789')).toBeVisible();
        await expect(section.getByText('3 of 16')).toBeVisible();
        await expect(section.getByText('Banned.')).toBeVisible();
        expect(writes).toEqual([
          {
            method: 'POST',
            path: '/device/thread/router_bans',
            body: { ext_address: 'abcdef0123456789' },
          },
        ]);
      });

      test("Remove sends DELETE for that row's address and the row leaves", async ({
        page,
        writes,
      }) => {
        await stubBans(page, freshList(), writes);
        await page.goto(TOOLS);
        const section = await bansSection(page);
        const row = section.getByRole('row').filter({ hasText: OTHER });
        await row.getByRole('button', { name: /^Remove router ban of/ }).click();
        await expect(section.getByText(OTHER)).toHaveCount(0);
        await expect(section.getByText('1 of 16')).toBeVisible();
        expect(writes).toEqual([
          { method: 'DELETE', path: `/device/thread/router_bans/${OTHER}`, body: {} },
        ]);
      });
    });

    test.describe('On the Topology page, with the sample result', () => {
      test('"Ban as router" on a router sends POST with ext_address, and the confirmation works on top of the dialog', async ({
        page,
        writes,
      }) => {
        await stubBans(page, freshList(), writes);
        const dialog = await openDevice(page, 'Unknown 0xa000');
        await dialog.getByRole('button', { name: 'Ban as router', exact: true }).click();
        const confirm = page.getByRole('dialog', { name: 'Ban as router?' });
        await expect(confirm).toBeVisible();
        // On top: its confirm button is what a click at its centre reaches.
        const button = confirm.getByRole('button', { name: 'Ban as router', exact: true });
        const box = await button.boundingBox();
        expect(box).not.toBeNull();
        const onTop = await page.evaluate(
          ([x, y]) =>
            document.elementFromPoint(x as number, y as number)?.closest('button')?.textContent,
          [(box?.x ?? 0) + (box?.width ?? 0) / 2, (box?.y ?? 0) + (box?.height ?? 0) / 2],
        );
        expect(onTop).toBe('Ban as router');
        // Escape closes the confirmation only.
        await page.keyboard.press('Escape');
        await expect(confirm).toBeHidden();
        await expect(dialog).toBeVisible();
        expect(writes).toEqual([]);
        await dialog.getByRole('button', { name: 'Ban as router', exact: true }).click();
        await confirm.getByRole('button', { name: 'Ban as router', exact: true }).click();
        await expect(confirm).toBeHidden();
        await expect(dialog).toBeVisible();
        await expect(dialog.getByText('Banned.')).toBeVisible();
        await expect(dialog.getByRole('button', { name: 'Remove router ban' })).toBeVisible();
        expect(writes).toEqual([
          { method: 'POST', path: '/device/thread/router_bans', body: { ext_address: FREE } },
        ]);
      });

      test('with the tick box, release and router_id are sent', async ({ page, writes }) => {
        await stubBans(page, freshList(), writes);
        const dialog = await openDevice(page, 'Unknown 0xa000');
        await dialog.getByRole('button', { name: 'Ban as router', exact: true }).click();
        const confirm = page.getByRole('dialog', { name: 'Ban as router?' });
        await confirm.getByLabel('Demote it now').check();
        await confirm.getByRole('button', { name: 'Ban as router', exact: true }).click();
        await expect(dialog.getByText('Banned and demoted.')).toBeVisible();
        expect(writes).toEqual([
          {
            method: 'POST',
            path: '/device/thread/router_bans',
            body: { ext_address: FREE, release: true, router_id: 40 },
          },
        ]);
      });

      test('the banned device shows the "Banned" chip in the table', async ({ page, writes }) => {
        await stubBans(page, freshList(), writes);
        await stubTopology(page);
        await page.goto(TOPOLOGY);
        await main(page).getByRole('button', { name: 'Load topology' }).click();
        const devices = main(page).getByRole('region', { name: 'Devices' });
        const row = devices.getByRole('row').filter({ hasText: 'Nanoleaf Essentials A19' });
        await expect(row.getByText('Banned', { exact: true })).toBeVisible();
        const other = devices.getByRole('row').filter({ hasText: 'Unknown 0xa000' });
        await expect(other.getByText('Banned', { exact: true })).toHaveCount(0);
      });

      test('the page shows no "Router bans" list, and the dialog\'s link opens the Mesh tools page at the section', async ({
        page,
        writes,
      }) => {
        await stubBans(page, freshList(), writes);
        const dialog = await openDevice(page, 'Nanoleaf Essentials A19');
        // The list has been read on this page (the dialog offers the remove), and still the page shows no list.
        await expect(dialog.getByRole('button', { name: 'Remove router ban' })).toBeVisible();
        await expect(page.locator('main #router-bans')).toHaveCount(0);
        await expect(page.getByRole('region', { name: 'Router bans' })).toHaveCount(0);
        await expect(page.getByText(/\d+ of 16/)).toHaveCount(0);
        await expect(page.getByRole('columnheader', { name: 'Refusals' })).toHaveCount(0);
        await dialog.getByRole('link', { name: 'Router bans' }).click();
        await expect(page).toHaveURL(new RegExp(`${TOOLS}#router-bans$`));
        await expect(
          main(page).getByRole('heading', { name: 'Mesh tools', exact: true }),
        ).toHaveCount(1);
        // Open without a click: on a phone the fold of the linked section opens by itself.
        const section = page.locator('main #router-bans');
        await expect(section.getByText('2 of 16')).toBeVisible();
        // Scrolled into view: the section's title is within the screen.
        await expect
          .poll(() =>
            page.evaluate(() => {
              const r = document.getElementById('router-bans')?.getBoundingClientRect();
              return r ? r.top >= 0 && r.top < window.innerHeight : false;
            }),
          )
          .toBe(true);
      });
    });

    test.describe('On a board that answers 404', () => {
      test('neither page shows "Router bans", and the console has no error', async ({
        page,
        writes,
      }) => {
        await stubBans(page, freshList(), writes, { missing: true });
        const answered404 = () =>
          page.waitForResponse(
            (r) => r.url().endsWith('/device/thread/router_bans') && r.status() === 404,
          );
        // After the answer, two frames: the page has drawn what it made of it.
        const drawn = () =>
          page.evaluate(
            () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
          );
        let answer = answered404();
        await page.goto(TOOLS);
        await answer;
        await drawn();
        await expect(
          main(page).getByRole('heading', { name: 'Mesh tools', exact: true }),
        ).toHaveCount(1);
        await expect(main(page).getByText('Commission a device').first()).toBeVisible();
        await expect(page.locator('main #router-bans')).toHaveCount(0);
        await expect(main(page).getByText('Router bans', { exact: true })).toHaveCount(0);
        await stubTopology(page);
        answer = answered404();
        await page.goto(TOPOLOGY);
        await answer;
        await main(page).getByRole('button', { name: 'Load topology' }).click();
        await deviceButton(page, 'Unknown 0xa000').click();
        const dialog = page.getByRole('dialog', { name: 'Unknown 0xa000' });
        await expect(dialog).toBeVisible();
        await drawn();
        await expect(page.getByText('Router bans')).toHaveCount(0);
        await expect(dialog.getByRole('button', { name: 'Ban as router' })).toHaveCount(0);
        expect(writes).toEqual([]);
      });
    });
  });
}
