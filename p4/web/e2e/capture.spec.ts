// The Capture page with the real analyzer and the captures of tests/captures, on a page as insecure as on a board.

import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { consoleErrors, smallFields } from './board';
import {
  CAPTURE_INFO,
  type CaptureServer,
  captureServer,
  records,
  smallWindow,
  stubBoard,
  stubCdn,
} from './capture_board';

const PHONE = { width: 390, height: 844 };

let server: CaptureServer;

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name });
const list = (page: Page) => page.getByRole('grid', { name: 'Frames' });
/** The rows whose first cell is this frame's number. */
const row = (page: Page, number: number): Locator =>
  list(page)
    .getByRole('row')
    .filter({ has: page.getByRole('gridcell', { name: String(number), exact: true }) });
const title = (page: Page, name: string) => page.getByRole('heading', { name, exact: true });

async function openPage(page: Page, cdn: 'ok' | 'blocked' | 'changed' = 'ok'): Promise<string[]> {
  const asked = await stubCdn(page, cdn);
  await stubBoard(page, server);
  await page.goto('/ui/capture');
  await expect(title(page, 'Packet capture').first()).toBeVisible();
  return asked;
}

async function startCapture(page: Page): Promise<void> {
  await button(page, 'Load packet analyzer').click();
  await button(page, 'Start capture').click({ timeout: 25_000 });
  await expect(title(page, 'Live')).toBeVisible();
}

async function capture(page: Page): Promise<void> {
  await openPage(page);
  await startCapture(page);
  server.feed(records('thread'));
  await expect(page.getByText('36 of 48 frames')).toBeVisible({ timeout: 10_000 });
}

/** The fields of a frame arrive late, as with a long capture: meanwhile the page is drawn without them. */
const slowFields = (page: Page) =>
  page.addInitScript(() => {
    const late = new WeakSet<Event>();
    window.addEventListener('message', (e) => {
      if (late.has(e) || !e.data?.value?.views) return;
      e.stopImmediatePropagation();
      const again = new MessageEvent('message', {
        data: e.data,
        origin: e.origin,
        source: e.source,
      });
      late.add(again);
      setTimeout(() => window.dispatchEvent(again), 300);
    });
  });

test.describe('capture', () => {
  test.beforeEach(async ({ page }) => {
    server = await captureServer(page);
  });
  test.afterEach(() => server.close());

  test('the page is not a secure context', async ({ page }) => {
    await openPage(page);
    expect(await page.evaluate(() => window.isSecureContext)).toBe(false);
  });

  test.describe('load and capture', () => {
    test('nothing goes to the CDN before the button', async ({ page }) => {
      const asked = await openPage(page);
      await expect(button(page, 'Load packet analyzer')).toBeVisible();
      await page.waitForLoadState('networkidle');
      expect(asked).toEqual([]);
      await button(page, 'Load packet analyzer').click();
      await expect(button(page, 'Start capture')).toBeVisible({ timeout: 25_000 });
      expect(asked).toHaveLength(3);
    });

    test('the test captures show decoded frames', async ({ page }) => {
      await capture(page);
      await expect(row(page, 47)).toContainText('CoAP');
      await expect(row(page, 44)).toContainText('Echo (ping) request');
      await expect(page.getByText(/^3 frames could not be decrypted/)).toBeVisible();
      await row(page, 44).click();
      await expect(title(page, 'Frame 44')).toBeVisible();
      await expect(
        page.getByRole('treeitem', { name: /^Internet Protocol Version 6/ }),
      ).toBeVisible();
    });

    test('a selected field stays selected while frames arrive', async ({ page }) => {
      await capture(page);
      await row(page, 44).click();
      await page.getByRole('treeitem', { name: /^Internet Protocol Version 6/ }).click();
      await expect(page.getByRole('treeitem', { selected: true })).toBeVisible();
      server.feed(records('thread', 10));
      await expect(page.getByText('72 of 96 frames')).toBeVisible({ timeout: 10_000 });
      await expect(page.getByRole('treeitem', { selected: true })).toContainText(
        'Internet Protocol Version 6',
      );
    });

    test('a click on a frame brings its details into view, and the page never jumps up', async ({
      page,
    }) => {
      await slowFields(page);
      await page.setViewportSize({ width: 1280, height: 700 });
      await capture(page);
      const details = page.locator('[data-details]');
      await row(page, 44).click();
      await expect(title(page, 'Frame 44')).toBeInViewport();
      await expect(details.getByRole('tree')).toBeInViewport();
      await expect(list(page)).toBeFocused();

      const before = await page.evaluate(() => {
        const w = window as unknown as { least: number };
        w.least = window.scrollY;
        const tick = () => {
          w.least = Math.min(w.least, window.scrollY);
          requestAnimationFrame(tick);
        };
        tick();
        return window.scrollY;
      });
      expect(before).toBeGreaterThan(0);
      // Not click(): that may scroll by itself.
      const next = await row(page, 47).boundingBox();
      await page.mouse.click((next?.x ?? 0) + 60, (next?.y ?? 0) + 10);
      await expect(title(page, 'Frame 47')).toBeInViewport();
      await expect(details.getByRole('tree')).toBeInViewport();
      const least = await page.evaluate(() => (window as unknown as { least: number }).least);
      expect(least).toBeGreaterThanOrEqual(before - 1);
    });

    test('a new frame appears within 3 s', async ({ page }) => {
      await capture(page);
      server.feed(records('thread', 10));
      await expect(row(page, 95)).toBeVisible({ timeout: 3000 });
    });
  });

  test('CDN blocked: the error shows, the menu and "In a file" work, the board got no capture request', async ({
    page,
  }) => {
    await openPage(page, 'blocked');
    await button(page, 'Load packet analyzer').click();
    await expect(title(page, 'The packet analyzer could not be loaded')).toBeFocused();
    await expect(page.getByText(/^No capture has started/)).toBeVisible();
    await button(page, 'Save to a file instead').click();
    await expect(button(page, 'In a file')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('link', { name: 'Start capture' })).toBeVisible();
    expect(server.started()).toBe(0);
    await page.getByRole('link', { name: 'About' }).click();
    await expect(title(page, 'About').first()).toBeVisible();
  });

  test('changed file: the analyzer is refused', async ({ page }) => {
    await openPage(page, 'changed');
    await button(page, 'Load packet analyzer').click();
    await expect(title(page, 'The packet analyzer was refused')).toBeVisible({ timeout: 25_000 });
    await expect(button(page, 'Start capture')).toHaveCount(0);
  });

  test('keys: the Zigbee capture decodes only after its key is added, and the capture goes on', async ({
    page,
  }) => {
    await openPage(page);
    await startCapture(page);
    // Without the join at its start, which would hand over the key.
    server.feed(records('zigbee', 0, 'second'));
    await expect(page.getByText(/ of 17 frames$/)).toBeVisible({ timeout: 10_000 });
    await expect(row(page, 13)).toContainText('Encrypted');

    await button(page, 'Keys').click();
    await button(page, 'Add Zigbee key').click();
    await page
      .getByRole('textbox', { name: 'Network key' })
      .fill(CAPTURE_INFO.zigbee.keys[0] ?? '');
    await button(page, 'Add key').click();
    await button(page, 'Close').click();
    await expect(row(page, 13)).toContainText('OnOff', { timeout: 20_000 });
    await expect(row(page, 13)).not.toContainText('Encrypted');

    server.feed(records('zigbee', 10));
    await expect(page.getByText(/ of 51 frames$/)).toBeVisible({ timeout: 10_000 });
    expect(server.started()).toBe(1);
  });

  for (const [size, viewport] of [
    ['wide', { width: 1280, height: 900 }],
    ['phone', PHONE],
  ] as const) {
    test(`filter help, ${size}: an example filters the list`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await capture(page);
      if (size === 'phone') await button(page, 'More').click();
      await button(page, /^Filter help/).click();
      const help = page.getByRole('dialog', { name: 'Filter help' });
      await expect(help).toBeVisible();
      await help.getByRole('button', { name: /^coap or dns/ }).click();
      await expect(help).toHaveCount(0);
      await expect(page.getByLabel('Filter', { exact: true })).toHaveValue('coap or dns');
      await expect(page.getByText(/^[1-9]\d? of 48 frames$/)).not.toHaveText('36 of 48 frames');
    });

    test(`clear filter, ${size}: the button in the field empties it`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await capture(page);
      const field = page.getByLabel('Filter', { exact: true });
      await field.fill('coap or dns');
      await expect(page.getByText(/^[1-9]\d? of 48 frames$/)).not.toHaveText('36 of 48 frames');
      const clear = button(page, 'Clear filter');
      const [inner, outer] = [await clear.boundingBox(), await field.boundingBox()];
      if (!inner || !outer) throw new Error('not drawn');
      expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width);
      expect(inner.y).toBeGreaterThanOrEqual(outer.y);
      expect(inner.y + inner.height).toBeLessThanOrEqual(outer.y + outer.height);
      await clear.click();
      await expect(field).toHaveValue('');
      await expect(field).toBeFocused();
      await expect(clear).toHaveCount(0);
      await expect(page.getByText('36 of 48 frames')).toBeVisible();
    });
  }

  test.describe('filter by this frame', () => {
    const dialog = (page: Page) => page.getByRole('dialog', { name: 'Filter by frame 34' });
    const filter = (page: Page) => page.getByRole('textbox', { name: 'Filter' });

    test('includes a sender by both addresses and then excludes a type', async ({ page }) => {
      await capture(page);
      await row(page, 34).click();
      await button(page, 'Filter by this frame').click();
      await expect(dialog(page).getByText('Ping reply')).toBeVisible();
      // The frame has only the short address of its receiver: another one tells the EUI64.
      await expect(
        dialog(page).getByText('0x0800 · 02:00:00:00:00:00:0b:02').first(),
      ).toBeVisible();
      await expect(dialog(page).getByText(/not known yet|Looking for/)).toBeHidden();
      await dialog(page).getByRole('button', { name: 'Include sender', exact: true }).click();
      await expect(dialog(page)).toBeHidden();
      const sender =
        '((wpan.src16 == 0x0400 and (wpan.dst_pan == 0x1234 or wpan.src_pan == 0x1234)) or wpan.src64 == 02:00:00:00:00:00:0a:01)';
      await expect(filter(page)).toHaveValue(sender);
      await expect(row(page, 31)).toBeHidden();
      // It has only the EUI64 of its sender.
      await list(page).evaluate((el) => el.scrollTo(0, 0));
      await expect(row(page, 1)).toBeVisible();

      await button(page, 'Filter by this frame').click();
      await dialog(page).getByRole('button', { name: 'Exclude type', exact: true }).click();
      await expect(filter(page)).toHaveValue(`${sender} and not (icmpv6.type == 129)`);
      await expect(row(page, 34)).toBeHidden();
      await expect(row(page, 29)).toBeVisible();
    });

    test('a right-click opens it, and a selected field filters by its value', async ({ page }) => {
      await capture(page);
      await row(page, 34).click({ button: 'right' });
      await expect(dialog(page).getByText('Ping reply')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog(page)).toBeHidden();
      await page.getByRole('treeitem', { name: /^Type: Echo/ }).click();
      await button(page, 'Include this value').click();
      await expect(filter(page)).toHaveValue('icmpv6.type == 129');
      await expect(row(page, 29)).toBeHidden();
      await expect(row(page, 31)).toBeVisible();
    });

    test.describe('on a phone', () => {
      test.use({ viewport: PHONE, hasTouch: true, isMobile: true });

      test('no field during a capture is so small that pressing it zooms the page', async ({
        page,
      }) => {
        await capture(page);
        await expect(filter(page)).toBeVisible();
        expect(await smallFields(page)).toEqual([]);
      });

      test('a choice goes back to the list, which shows it', async ({ page }) => {
        await capture(page);
        await list(page).getByRole('row').filter({ hasText: 'Echo (ping) reply' }).first().tap();
        await button(page, 'Filter by this frame').tap();
        const box = page.getByRole('dialog');
        await expect(box.getByText('Ping reply')).toBeVisible();
        await expect(box.getByText(/Looking for/)).toBeHidden();
        const target = await box.getByRole('button', { name: 'Include type' }).boundingBox();
        expect(target?.width).toBeGreaterThanOrEqual(44);
        expect(target?.height).toBeGreaterThanOrEqual(44);
        await box.getByRole('button', { name: 'Include type' }).tap();
        await expect(filter(page)).toHaveValue('icmpv6.type == 129');
        await expect(list(page).getByText(/Echo \(ping\) request/)).toHaveCount(0);
        await expect(
          list(page)
            .getByText(/Echo \(ping\) reply/)
            .first(),
        ).toBeVisible();
      });
    });
  });

  test.describe('sealed frame', () => {
    /** A server that only counts who reaches it. */
    async function probe() {
      const hits: string[] = [];
      const http = createServer((request, response) => {
        hits.push(request.url ?? '');
        response.end();
      });
      await new Promise<void>((done) => http.listen(0, '127.0.0.1', done));
      const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
      return { hits, url, close: () => http.close() };
    }
    const noCors = (url: string) =>
      fetch(url, { mode: 'no-cors' }).then(
        () => 'sent',
        () => 'refused',
      );

    test('from the worker, a no-cors request reaches no server', async ({ page }) => {
      const { hits, url, close } = await probe();
      const started = page.waitForEvent('worker', { timeout: 30_000 });
      await openPage(page);
      await button(page, 'Load packet analyzer').click();
      const worker = await started;
      await expect(button(page, 'Start capture')).toBeVisible({ timeout: 25_000 });
      expect(await worker.evaluate(noCors, `${url}/worker`)).toBe('refused');
      expect(await page.evaluate(noCors, `${url}/page`)).toBe('sent');
      expect(hits).toEqual(['/page']);
      close();
    });

    test('from the frame, neither a request nor a navigation reaches a server', async ({
      page,
    }) => {
      const { hits, url, close } = await probe();
      await openPage(page);
      await button(page, 'Load packet analyzer').click();
      await expect(button(page, 'Start capture')).toBeVisible({ timeout: 25_000 });
      const frame = page.frames().find((f) => f !== page.mainFrame());
      if (!frame) throw new Error('the analyzer has no frame');
      expect(await frame.evaluate(noCors, `${url}/frame`)).toBe('refused');
      await frame.evaluate((to) => {
        location.href = to;
      }, `${url}/navigation`);
      // The control goes last, so what the frame sent before it would have arrived.
      await page.waitForTimeout(500);
      expect(await page.evaluate(noCors, `${url}/page`)).toBe('sent');
      expect(hits).toEqual(['/page']);
      close();
    });
  });

  test.describe('crash', () => {
    test('the crash capture stops the analyzer, which starts again by itself and shows the frames after it', async ({
      page,
    }) => {
      await capture(page);
      server.feed(records('crash', 10));
      await expect(
        page.getByText(/are not decoded, because one or more of them stopped the analyzer/),
      ).toBeVisible({ timeout: 30_000 });
      await expect(title(page, 'The packet analyzer stopped')).toHaveCount(0);
      server.feed(records('thread', 20));
      await expect(row(page, 48 + 15 + 47)).toContainText('CoAP', { timeout: 20_000 });
      expect(server.active()).toBe(true);
    });

    test('"Save .pcap" has all its bytes', async ({ page }) => {
      await capture(page);
      server.feed(records('crash', 10));
      await expect(page.getByText(/^\d+ frames are not decoded/)).toBeVisible({ timeout: 30_000 });
      const download = page.waitForEvent('download');
      await button(page, 'Save .pcap').click();
      const file = await (await download).path();
      expect(readFileSync(file).equals(server.sent())).toBe(true);
    });
  });

  test.describe('rolling window with small numbers', () => {
    test('older frames leave, numbers stay, and encrypted frames stay readable', async ({
      page,
    }) => {
      await smallWindow(page, { keep: 19, trimAt: 48, stoppedMax: 48 });
      await openPage(page);
      await startCapture(page);
      server.feed(records('thread'));
      await expect(page.getByText(/^29 older frames have left this page/)).toBeVisible({
        timeout: 10_000,
      });
      await expect(row(page, 44)).toContainText('Echo (ping) request');
      await expect(row(page, 47)).toContainText('CoAP');
      await list(page).press('Home');
      await expect(title(page, 'Frame 31')).toBeVisible();
      await expect(page.getByText(/could not be decrypted/)).toHaveCount(0);
    });

    test('a list that does not follow stays in place', async ({ page }) => {
      await smallWindow(page, { keep: 60, trimAt: 90, stoppedMax: 90 });
      await capture(page);
      await row(page, 44).click();
      await expect(button(page, 'Follow new frames')).toBeVisible();
      const place = async () => {
        const [frame, box] = [await row(page, 44).boundingBox(), await list(page).boundingBox()];
        return Math.round((frame?.y ?? -1) - (box?.y ?? 0));
      };
      const before = await place();
      expect(before).toBeGreaterThan(0);
      server.feed(records('thread', 10));
      // 96 frames arrived: the oldest 36 are gone, from above the rows in view.
      await expect(page.getByText(/^36 older frames have left this page/)).toBeVisible({
        timeout: 10_000,
      });
      await expect.poll(place).toBe(before);
    });
  });

  for (const [size, viewport] of [
    ['a wide screen', { width: 1280, height: 900 }],
    ['phone size', PHONE],
  ] as const) {
    test.describe(`leaving, on ${size}`, () => {
      test.use({ viewport });
      const dialog = (page: Page) => page.getByRole('dialog', { name: 'Stop the capture?' });

      /** From another page, so that Back has somewhere to go. */
      async function captureFromAbout(page: Page): Promise<void> {
        await stubCdn(page, 'ok');
        await stubBoard(page, server);
        await page.goto('/ui/about');
        await expect(title(page, 'About').first()).toBeVisible();
        await search(page, 'Packet capture');
        await startCapture(page);
        server.feed(records('thread'));
        await expect(page.getByText('36 of 48 frames')).toBeVisible({ timeout: 10_000 });
      }
      async function search(page: Page, name: string): Promise<void> {
        await button(page, 'Search pages').click();
        await page.getByRole('combobox', { name: 'Search pages' }).fill(name);
        await page.keyboard.press('Enter');
      }
      const ways: [string, (page: Page) => Promise<void>, RegExp][] = [
        ['a link', (page) => page.locator('a[href="/ui/"]:visible').first().click(), /\/ui\/$/],
        ['the search', (page) => search(page, 'Logs'), /\/ui\/logs$/],
        [
          'Back twice',
          async (page) => {
            await page.evaluate(() => {
              history.back();
              setTimeout(() => history.back(), 30);
            });
          },
          /\/ui\/about$/,
        ],
      ];
      for (const [name, leave, address] of ways)
        test(`${name}: asks; "Stay" stays; "Leave and discard" goes there and closes the connection`, async ({
          page,
        }) => {
          await captureFromAbout(page);
          await leave(page);
          await expect(dialog(page)).toBeVisible();
          await button(page, 'Stay').click();
          await expect(dialog(page)).toBeHidden();
          await expect(page).toHaveURL(/\/ui\/capture$/);
          expect(server.active()).toBe(true);

          await leave(page);
          await button(page, 'Leave and discard').click();
          await expect(page).toHaveURL(address);
          await server.closed;
        });

      test('after the end the frames can be saved from the question, and then nothing is asked', async ({
        page,
      }) => {
        await captureFromAbout(page);
        server.end();
        await expect(button(page, 'New capture')).toBeVisible();
        const link = page.locator('a[href="/ui/"]:visible').first();
        await link.click();
        const asks = page.getByRole('dialog', { name: 'Leave without saving?' });
        const download = page.waitForEvent('download');
        await asks.getByRole('button', { name: 'Save .pcap' }).click();
        expect(readFileSync(await (await download).path()).equals(server.sent())).toBe(true);
        await expect(asks).toBeHidden();
        await expect(page).toHaveURL(/\/ui\/capture$/);
        await link.click();
        await expect(page).toHaveURL(/\/ui\/$/);
      });

      test("closing the page closes the capture's connection", async ({ page }) => {
        await captureFromAbout(page);
        await page.close();
        await server.closed;
      });
    });
  }

  test.describe('phone size', () => {
    test.use({ viewport: PHONE });

    test('list, frame, bytes and Back work', async ({ page }) => {
      await capture(page);
      await list(page).getByText('Echo (ping) request').last().click();
      await expect(page.getByRole('heading', { name: /^\d+ ICMPv6 Echo/ })).toBeFocused();
      await page.getByText(/^Internet Control Message Protocol/).click();
      await button(page, 'Bytes').click();
      await expect(page.getByRole('tab', { name: 'Bytes' })).toBeFocused();
      await expect(page.locator('mark').first()).toBeVisible();
      await page.goBack();
      await expect(list(page)).toBeFocused();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      expect(server.active()).toBe(true);
    });

    test('with a mouse, which cannot swipe, every quick filter is in view', async ({ page }) => {
      await capture(page);
      for (const name of ['Hide acks', 'CoAP', 'DNS', 'Not decrypted'])
        await expect(button(page, name)).toBeInViewport({ ratio: 1 });
    });

    test.describe('touch', () => {
      test.use({ hasTouch: true, isMobile: true });

      test('the quick filters are one row, which a finger scrolls to its end', async ({ page }) => {
        await capture(page);
        const last = button(page, 'Not decrypted');
        await expect(last).not.toBeInViewport({ ratio: 1 });
        const y = ((await last.boundingBox())?.y ?? 0) + 15;
        const cdp = await page.context().newCDPSession(page);
        const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number) =>
          cdp.send('Input.dispatchTouchEvent', {
            type,
            touchPoints: x === undefined ? [] : [{ x, y }],
          });
        await touch('touchStart', 340);
        for (let x = 320; x >= 60; x -= 20) {
          await touch('touchMove', x);
          await page.waitForTimeout(16);
        }
        await touch('touchEnd');
        await expect(last).toBeInViewport({ ratio: 1 });
      });
    });

    test.describe('scrolling the list', () => {
      test.use({ hasTouch: true, isMobile: true });

      /** Moves a finger from `from` to `to` in 16 ms steps, holds it still if asked to, and lets go. */
      async function swipe(page: Page, from: number, to: number, hold = true): Promise<void> {
        const cdp = await page.context().newCDPSession(page);
        const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', y?: number) =>
          cdp.send('Input.dispatchTouchEvent', {
            type,
            touchPoints: y === undefined ? [] : [{ x: 200, y }],
          });
        await touch('touchStart', from);
        for (let i = 1; i <= 12; i++) {
          await touch('touchMove', from + ((to - from) * i) / 12);
          await page.waitForTimeout(16);
        }
        if (hold) await page.waitForTimeout(150);
        await touch('touchEnd');
        await page.waitForTimeout(hold ? 300 : 1500);
      }
      /** Notes where the list and its rows are at every refresh of the screen, until `path()` takes the notes. */
      async function watch(page: Page): Promise<void> {
        await page.evaluate(() => {
          const w = window as unknown as { path: { top: number; height: number; row: number }[] };
          w.path = [];
          const tick = () => {
            const grid = document.querySelector('[role="grid"]') as HTMLElement;
            const first = grid.querySelector('[role="rowgroup"]') as HTMLElement;
            const { top, height } = grid.getBoundingClientRect();
            w.path.push({ top, height, row: first.getBoundingClientRect().top });
            requestAnimationFrame(tick);
          };
          tick();
        });
      }
      const path = (page: Page) =>
        page.evaluate(() => {
          const w = window as unknown as { path: { top: number; height: number; row: number }[] };
          return w.path.splice(0);
        });
      const filter = (page: Page) => page.getByLabel('Filter');
      const back = (page: Page) => page.getByRole('link', { name: 'Back to Overview' });

      test('down hides the top bar and the filters, up brings them back; Stop stays', async ({
        page,
      }) => {
        await capture(page);
        await swipe(page, 400, 780);
        await expect(filter(page)).toBeInViewport({ ratio: 1 });
        await swipe(page, 700, 600);
        await expect(filter(page)).not.toBeInViewport();
        await expect(back(page)).not.toBeInViewport();
        await expect(button(page, 'Stop')).toBeInViewport({ ratio: 1 });
        await swipe(page, 600, 660);
        await expect(filter(page)).toBeInViewport({ ratio: 1 });
        await expect(back(page)).toBeInViewport({ ratio: 1 });
      });

      test('the rows move with the finger only, whatever hides or arrives', async ({ page }) => {
        await capture(page);
        for (let i = 0; i < 2; i++) {
          server.feed(records('thread', 10 * (i + 1)));
          await page.waitForTimeout(1200);
        }
        await swipe(page, 300, 800, false);
        await watch(page);
        for (const [from, to] of [
          [700, 550],
          [550, 700],
          [700, 550],
          [500, 650],
        ] as const) {
          server.feed(records('thread', 40));
          await swipe(page, from, to, false);
          const seen = await path(page);
          expect(new Set(seen.map((s) => s.top)).size).toBe(1);
          expect(new Set(seen.map((s) => s.height)).size).toBe(1);
          const steps = seen.slice(1).map((s, i) => s.row - (seen[i]?.row ?? s.row));
          const against = steps.filter((step) => step * (to - from) < 0);
          expect(against.every((step) => Math.abs(step) < 2)).toBe(true);
          expect(Math.max(...steps.map(Math.abs))).toBeLessThan(80);
        }
      });

      test('at the top the first frame is below the filters, at the end the last one is in view', async ({
        page,
      }) => {
        await capture(page);
        const rows = list(page).getByRole('row');
        await expect(rows.last()).toBeInViewport({ ratio: 0.9 });
        for (let i = 0; i < 6; i++) await swipe(page, 300, 820, false);
        const under = (await page.locator('[data-filters]').boundingBox()) ?? { y: 0, height: 0 };
        const first = await rows.first().boundingBox();
        expect(first?.y).toBeGreaterThanOrEqual(under.y + under.height - 1);
        expect(first?.y).toBeLessThan(under.y + under.height + 20);
      });

      test('the page itself does not scroll', async ({ page }) => {
        await capture(page);
        const room = () =>
          page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
        expect(await room()).toBe(0);
        await swipe(page, 400, 780);
        await swipe(page, 700, 500);
        expect(await room()).toBe(0);
      });
    });
  });

  test('keyboard only: load, start, select a frame, reach its bytes, stop, new capture', async ({
    page,
  }) => {
    /** Tab until this has the focus. */
    async function tabTo(target: Locator): Promise<void> {
      await expect(target).toBeVisible({ timeout: 25_000 });
      for (let i = 0; i < 60; i++) {
        if (await target.evaluate((el) => el === document.activeElement)) return;
        await page.keyboard.press('Tab');
      }
      throw new Error('Tab does not reach it');
    }
    await openPage(page);
    await tabTo(button(page, 'Load packet analyzer'));
    await page.keyboard.press('Enter');
    await tabTo(button(page, 'Start capture'));
    await page.keyboard.press('Enter');
    await expect(title(page, 'Live')).toBeFocused();
    server.feed(records('thread'));
    await expect(page.getByText('36 of 48 frames')).toBeVisible({ timeout: 10_000 });
    await tabTo(list(page));
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowUp');
    await expect(title(page, 'Frame 47')).toBeVisible();
    await tabTo(page.getByRole('tree'));
    // The frame, its radio data, then the 802.15.4 header.
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('mark').first()).toBeVisible();
    await tabTo(page.getByRole('tab', { selected: true }));
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('tab').nth(1)).toBeFocused();
    await tabTo(button(page, 'Stop capture'));
    await page.keyboard.press('Enter');
    await expect(title(page, 'Ended')).toBeFocused();
    await tabTo(button(page, 'New capture'));
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Discard these frames?' })).toBeVisible();
    await tabTo(button(page, 'Discard and continue'));
    await page.keyboard.press('Enter');
    await expect(button(page, 'Start capture')).toBeVisible();
    await expect(title(page, 'Capture')).toBeFocused();
  });

  test('whole flow: no console error', async ({ page }) => {
    const errors = consoleErrors(page);
    await capture(page);
    await row(page, 47).click();
    await button(page, 'Stop capture').click();
    await expect(title(page, 'Ended')).toBeVisible();
    await button(page, 'New capture').click();
    await button(page, 'Discard and continue').click();
    await expect(button(page, 'Start capture')).toBeVisible();
    // The page tests with one byte that the browser refuses a wrong checksum, and Chromium reports the refusal.
    expect(errors.filter((text) => !/blob:.*integrity|integrity.*blob:/s.test(text))).toEqual([]);
  });
});
