import { expect, type Page, test } from '@playwright/test';
import { consoleErrors, requests, stubWired, WIRED_RADIO } from './board';

const TX = 'Board TX → radio RX';
const RX = 'Board RX ← radio TX';
const LONG_NAME = 'A wired radio with a name of forty-seven chars!';
const LONG_REASON =
  'used by an on-board part whose description is far longer than any reason the firmware has today, to see that it cannot widen the page';
const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function openAdd(page: Page) {
  await page.goto('/ui/radios');
  await page.getByRole('button', { name: 'Add a wired radio' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a wired radio' });
  await expect(dialog.getByLabel(TX)).toBeVisible();
  return dialog;
}

test.describe('Wired radios', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test.describe('On "Add a wired radio" with a name and TX and RX picked', () => {
    test('the POST body holds the label and the GPIO numbers; the dialog closes and the page line says the radio was added', async ({
      page,
    }) => {
      const errors = consoleErrors(page);
      const writes = await stubWired(page);
      const dialog = await openAdd(page);
      await dialog.getByLabel('Name').fill('Hall radio');
      await dialog.getByLabel(TX).selectOption('23');
      await dialog.getByLabel(RX).selectOption('21');
      await dialog.getByRole('button', { name: 'Add radio' }).click();
      await expect(dialog).toHaveCount(0);
      expect(writes).toEqual([
        {
          method: 'POST',
          path: '/device/channels',
          body: {
            kind: 'uart',
            label: 'Hall radio',
            pins: { tx: 23, rx: 21, rts: null, cts: null, reset: null },
          },
        },
      ]);
      await expect(
        page.getByText('Added Hall radio. The board is checking its firmware (about 3 s).'),
      ).toBeVisible();
      const row = page.getByRole('row', { name: /Hall radio/ });
      await expect(row).toContainText('uart-1 · pins 7 TX, 11 RX');
      await expect(row).toContainText('Checking…');
      expect(errors).toEqual([]);
    });
  });

  test.describe('On a pin the board uses', () => {
    test('its option is disabled and names the reason', async ({ page }) => {
      await stubWired(page);
      const dialog = await openAdd(page);
      const option = dialog.getByLabel(TX).locator('option[value="6"]');
      await expect(option).toHaveText('Pin 15 · GPIO 6 — built-in radio');
      await expect(option).toBeDisabled();
      await expect(dialog.getByLabel(TX).locator('option[value="4"]')).toHaveText(
        'Pin 18 · GPIO 4 — maintenance jumper',
      );
      await expect(dialog.getByLabel(TX).locator('option[value="23"]')).toBeEnabled();
    });
  });

  test.describe('On a refusal with "pins.tx: …"', () => {
    test('the dialog stays open, shows the detail and marks the TX dropdown', async ({ page }) => {
      const detail = 'pins.tx: GPIO 23 is used by uart-2';
      await stubWired(page, {
        refuse: { status: 409, body: { error: 'pin_taken', detail } },
      });
      const dialog = await openAdd(page);
      await dialog.getByLabel('Name').fill('Hall radio');
      await dialog.getByLabel(TX).selectOption('23');
      await dialog.getByLabel(RX).selectOption('21');
      await dialog.getByRole('button', { name: 'Add radio' }).click();
      await expect(dialog.getByText(`Refused: ${detail}.`)).toBeVisible();
      await expect(dialog.getByLabel(TX)).toHaveAttribute('aria-invalid', 'true');
      await expect(dialog.getByLabel(RX)).not.toHaveAttribute('aria-invalid', 'true');
      await expect(dialog).toBeVisible();
    });
  });

  test.describe("On a wired radio's Configure with the mode Off", () => {
    test('the new pins are sent in a PUT without a mode', async ({ page }) => {
      const writes = await stubWired(page, { radios: [WIRED_RADIO] });
      await page.goto('/ui/radios');
      await page
        .getByRole('row', { name: /ESP32-H2 RCP/ })
        .getByRole('button', { name: 'Configure' })
        .click();
      const dialog = page.getByRole('dialog', { name: 'ESP32-H2 RCP' });
      await expect(dialog.getByLabel(TX)).toHaveValue('23');
      await dialog.getByLabel(TX).selectOption('3');
      await dialog.getByRole('button', { name: 'Save' }).click();
      await expect(dialog).toHaveCount(0);
      expect(writes).toEqual([
        {
          method: 'PUT',
          path: '/device/channels/uart-1',
          body: { pins: { tx: 3, rx: 21, rts: null, cts: null, reset: 20 } },
        },
      ]);
      await expect(page.getByText('Saved ESP32-H2 RCP.')).toBeVisible();
      await expect(page.getByRole('row', { name: /ESP32-H2 RCP/ })).toContainText('19 TX');
    });
  });

  test.describe('On "Delete this radio" and its confirm', () => {
    test('a DELETE is sent', async ({ page }) => {
      const writes = await stubWired(page, { radios: [WIRED_RADIO] });
      await page.goto('/ui/radios');
      await page.getByRole('row', { name: /ESP32-H2 RCP/ }).click();
      await page
        .getByRole('dialog', { name: 'ESP32-H2 RCP', exact: true })
        .getByRole('button', { name: 'Delete this radio' })
        .click();
      const ask = page.getByRole('dialog', { name: 'Delete ESP32-H2 RCP' });
      await expect(ask).toContainText('Delete ESP32-H2 RCP? Its wiring and settings are deleted.');
      await ask.getByRole('button', { name: 'Delete', exact: true }).click();
      await expect(page.getByText('Deleted ESP32-H2 RCP.')).toBeVisible();
      expect(writes).toEqual([{ method: 'DELETE', path: '/device/channels/uart-1', body: null }]);
      await expect(page.getByRole('row', { name: /ESP32-H2 RCP/ })).toHaveCount(0);
    });
  });

  test.describe('On the keyboard alone', () => {
    test('the Add dialog can be filled and sent, and focus returns to the button after it closes', async ({
      page,
    }) => {
      const writes = await stubWired(page);
      await page.goto('/ui/radios');
      const button = page.getByRole('button', { name: 'Add a wired radio' });
      await button.focus();
      await page.keyboard.press('Enter');
      const dialog = page.getByRole('dialog', { name: 'Add a wired radio' });
      await expect(dialog.getByLabel('Name')).toBeFocused();
      await page.keyboard.type('Keys');
      await page.keyboard.press('Tab');
      await expect(dialog.getByLabel(TX)).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await expect(dialog.getByLabel(TX)).toHaveValue('23');
      await page.keyboard.press('Tab');
      await expect(dialog.getByLabel(RX)).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await expect(dialog.getByLabel(RX)).toHaveValue('21');
      const add = dialog.getByRole('button', { name: 'Add radio' });
      for (let i = 0; i < 12 && !(await add.evaluate((b) => b === document.activeElement)); i++)
        await page.keyboard.press('Tab');
      await expect(add).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(dialog).toHaveCount(0);
      expect(writes.map((w) => w.method)).toEqual(['POST']);
      await expect(button).toBeFocused();
    });
  });

  test.describe('On the Radios page with a wired radio', () => {
    test('no request goes to Thread REST or the Thread web GUI', async ({ page }) => {
      await stubWired(page, { radios: [WIRED_RADIO] });
      const seen = requests(page);
      await page.goto('/ui/radios');
      await page.getByRole('row', { name: /ESP32-H2 RCP/ }).click();
      await expect(page.getByRole('dialog', { name: 'ESP32-H2 RCP' })).toBeVisible();
      await page.getByRole('button', { name: 'Cancel' }).click();
      await page.getByRole('button', { name: 'Add a wired radio' }).click();
      await expect(page.getByRole('dialog', { name: 'Add a wired radio' })).toBeVisible();
      const calls = seen
        .map((r) => new URL(r.url()).pathname)
        .filter((p) => !/^\/ui(\/|$)/.test(p) && p !== '/favicon.ico');
      expect(calls).toContain('/device/pins');
      expect(calls.filter((p) => !p.startsWith('/device/') && p !== '/auth/state')).toEqual([]);
    });
  });
});

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`Wired radios on a phone (375 px), ${scheme}`, () => {
    test.use({ viewport: { width: 375, height: 812 }, colorScheme: scheme });

    test('the Add dialog does not scroll sideways, also with a long reason in a dropdown', async ({
      page,
    }) => {
      await stubWired(page, { reasons: { 6: LONG_REASON } });
      const dialog = await openAdd(page);
      await expect(dialog.getByLabel(TX).locator('option[value="6"]')).toHaveText(
        `Pin 15 · GPIO 6 — ${LONG_REASON}`,
      );
      await dialog.getByLabel('Name').fill(LONG_NAME);
      await dialog.getByLabel(TX).selectOption('23');
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      const box = await dialog.boundingBox();
      expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
      expect((box?.x ?? 0) + (box?.width ?? 999)).toBeLessThanOrEqual(375);
      const overflow = await dialog.evaluate((d) => {
        const body = d.firstElementChild as HTMLElement;
        return body.scrollWidth - body.clientWidth;
      });
      expect(overflow).toBeLessThanOrEqual(0);
      for (const label of [TX, RX]) {
        const select = await dialog.getByLabel(label).boundingBox();
        expect((select?.x ?? 0) + (select?.width ?? 999)).toBeLessThanOrEqual(375);
      }
    });

    test('the Wiring panel does not scroll sideways, and a 47-character name wraps in its row', async ({
      page,
    }) => {
      expect(LONG_NAME).toHaveLength(47);
      await stubWired(page, {
        radios: [{ ...WIRED_RADIO, label: LONG_NAME }],
        reasons: { 6: LONG_REASON },
      });
      await page.goto('/ui/radios');
      const row = page.getByRole('row', { name: new RegExp(LONG_NAME.slice(0, 20)) });
      await expect(row).toBeVisible();
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      const name = await row.getByText(LONG_NAME).boundingBox();
      expect(name?.height ?? 0).toBeGreaterThan(30);
      await row.getByRole('button', { name: 'Configure' }).click();
      const dialog = page.getByRole('dialog', { name: LONG_NAME });
      await expect(dialog.getByRole('heading', { name: 'Wiring' })).toBeVisible();
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      const overflow = await dialog.evaluate((d) => {
        const body = d.firstElementChild as HTMLElement;
        return body.scrollWidth - body.clientWidth;
      });
      expect(overflow).toBeLessThanOrEqual(0);
      const select = await dialog.getByLabel(TX).boundingBox();
      expect((select?.x ?? 0) + (select?.width ?? 999)).toBeLessThanOrEqual(375);
    });
  });
}
