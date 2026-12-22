import { expect, test } from '@playwright/test';
import { stubZigbee } from './board';

test.use({ viewport: { width: 1280, height: 800 } });

const GREETING = '# Connected to esp-otbr-a1b2c3 (OpenThread x, leader 0x7800)';

test.describe('Lazy page chunk', () => {
  test('On the page chunk request failing: the load-error text and Reload are shown; the sidebar still navigates', async ({
    page,
  }) => {
    await page.goto('/ui/');
    const main = page.getByRole('main');
    await expect(main.getByRole('heading', { name: 'Overview' })).toHaveCount(1);
    // The entry chunk is loaded; any script asked for from now on is the page chunk.
    await page.route(/\/ui\/a\/[^/]+\.js$/, (route) => route.abort());
    const sidebar = page.getByRole('navigation', { name: 'Pages' });
    await sidebar.getByRole('link', { name: 'Network' }).click();
    await expect(
      main.getByText(
        'This page could not be loaded. The board may have new firmware, or it does not answer.',
      ),
    ).toBeVisible();
    await expect(main.getByRole('button', { name: 'Reload' })).toBeVisible();
    await sidebar.getByRole('link', { name: 'Board' }).click();
    await expect(main.getByRole('heading', { name: 'Board', exact: true })).toHaveCount(1);
  });
});

test.describe('Thread network', () => {
  test('On /ui/thread/network with Thread running: the Home Assistant URL, the network rows and Leader are shown', async ({
    page,
  }) => {
    await page.goto('/ui/thread/network');
    const main = page.getByRole('main');
    const ha = main.getByRole('region', { name: 'Home Assistant' });
    await expect(ha.getByText(/^http:\/\//)).toBeVisible();
    await expect(ha.getByRole('button', { name: 'Copy' })).toBeVisible();
    const net = main.getByRole('region', { name: 'Thread network' });
    await expect(net.getByText('ha-thread-7c42')).toBeVisible();
    const leader = main.getByRole('region', { name: 'Leader' });
    await expect(leader.getByRole('slider')).toBeVisible();
    await expect(leader.getByRole('button', { name: 'Become leader', exact: true })).toBeVisible();
    await expect(main.getByRole('region', { name: 'Join another network' })).toBeVisible();
    await expect(main.getByRole('region', { name: 'Form a new network' })).toBeVisible();
  });
});

test.describe('Zigbee coordinator', () => {
  test('On /ui/zigbee with a running coordinator: the state, the ws:// path and the cards are shown', async ({
    page,
    baseURL,
  }) => {
    await stubZigbee(page);
    await page.goto('/ui/zigbee');
    const main = page.getByRole('main');
    await expect(main.getByRole('region', { name: 'Coordinator running' })).toBeVisible();
    // The page host (127.0.0.1) is on none of the board's interfaces, so the page names the recorded address of the
    // network that carries Zigbee, with the page's port (lib/network_roles.ts addressForRole).
    const port = new URL(baseURL ?? '').port;
    await expect(
      main
        .getByRole('region', { name: 'Connect Home Assistant' })
        .getByText(`ws://192.168.1.50:${port}/zigbee`),
    ).toBeVisible();
    await expect(
      main.getByRole('region', { name: 'Client' }).getByText('connected', { exact: true }),
    ).toBeVisible();
    await expect(main.getByRole('region', { name: 'Network' }).getByText('0x28f4')).toBeVisible();
    await expect(main.getByRole('region', { name: 'Radio traffic' })).toBeVisible();
    await expect(main.getByRole('region', { name: 'Memory' }).getByText('184 KB')).toBeVisible();
  });

  test('On /ui/zigbee with no radio in Zigbee mode: it says so and links Radios', async ({
    page,
  }) => {
    await page.goto('/ui/zigbee');
    const main = page.getByRole('main');
    await expect(main.getByText(/Zigbee is not active/)).toBeVisible();
    await expect(
      main.getByRole('link', { name: 'Set a radio to Zigbee on the Radios page' }),
    ).toHaveAttribute('href', '/ui/radios');
  });
});

test.describe('Console', () => {
  test.beforeEach(async ({ page }) => {
    await page.route(
      (url) => url.pathname === '/device/console',
      (route) => route.fulfill({ json: { enabled: true, session: null } }),
    );
  });

  test('On /ui/thread/console with a fake socket sending a greeting and 300 lines: the pill reads "Connected" and the last line is shown', async ({
    page,
  }) => {
    await page.routeWebSocket(/\/device\/console\/ws/, (ws) => {
      ws.send(GREETING);
      ws.send(`${Array.from({ length: 300 }, (_, i) => `line ${i}`).join('\r\n')}\r\n`);
    });
    await page.goto('/ui/thread/console');
    const main = page.getByRole('main');
    await expect(main.getByTestId('console-pill')).toHaveText('Connected');
    const log = main.getByRole('log', { name: 'Console output' });
    await expect(log.getByText('line 299', { exact: true })).toBeVisible();
    await expect(main.getByLabel('Command', { exact: true })).toBeEnabled();
  });

  test('On a command: it is sent as one frame and its answer is shown', async ({ page }) => {
    const got: string[] = [];
    await page.routeWebSocket(/\/device\/console\/ws/, (ws) => {
      ws.send(GREETING);
      ws.onMessage((m) => {
        got.push(String(m));
        ws.send('leader\r\nDone\r\n');
      });
    });
    await page.goto('/ui/thread/console');
    const main = page.getByRole('main');
    await expect(main.getByTestId('console-pill')).toHaveText('Connected');
    await main.getByLabel('Command', { exact: true }).fill('ot state');
    await main.getByLabel('Command', { exact: true }).press('Enter');
    const log = main.getByRole('log', { name: 'Console output' });
    await expect(log.getByText('> state', { exact: true })).toBeVisible();
    await expect(log.getByText('Done', { exact: true })).toBeVisible();
    expect(got).toEqual(['state']);
  });

  test('On leaving /ui/thread/console: the socket is closed', async ({ page }) => {
    let closed = false;
    await page.routeWebSocket(/\/device\/console\/ws/, (ws) => {
      ws.send(GREETING);
      ws.onClose(() => {
        closed = true;
      });
    });
    await page.goto('/ui/thread/console');
    const main = page.getByRole('main');
    await expect(main.getByTestId('console-pill')).toHaveText('Connected');
    await page
      .getByRole('navigation', { name: 'Pages' })
      .getByRole('link', { name: 'Board' })
      .click();
    await expect(main.getByRole('heading', { name: 'Board', exact: true })).toHaveCount(1);
    await expect.poll(() => closed).toBe(true);
  });
});

test.describe('Mesh tools', () => {
  test('On /ui/thread/tools on a network: the four sections and the address list are shown', async ({
    page,
  }) => {
    await page.goto('/ui/thread/tools');
    const main = page.getByRole('main');
    for (const name of ['Commission a device', 'Thread addresses', 'On-mesh prefix', 'Ping'])
      await expect(main.getByRole('region', { name })).toBeVisible();
    await expect(
      main.getByRole('region', { name: 'Thread addresses' }).getByRole('table'),
    ).toBeVisible();
    await expect(
      main.getByRole('region', { name: 'Commission a device' }).getByText('Off'),
    ).toBeVisible();
  });
});

test.describe('Routing', () => {
  test('On /ui/thread/routing: the method cards and the stored method are shown', async ({
    page,
  }) => {
    await page.goto('/ui/thread/routing');
    const main = page.getByRole('main');
    const method = main.getByRole('region', { name: 'How your router reaches the mesh' });
    await expect(method.getByRole('button', { name: /^DHCPv6 PD/ })).toBeVisible();
    await expect(method.getByText('In use now')).toHaveCount(1);
    await expect(main.getByRole('region', { name: 'OMR prefix' })).toBeVisible();
  });
});

test.describe('Sections on a phone', () => {
  test.use({ viewport: { width: 375, height: 812 }, colorScheme: 'light' });

  for (const route of ['/ui/thread/network', '/ui/ethernet']) {
    test(`On ${route}: a rule lies midway between section titles, and the open section ends as far from the next rule as a title starts after one`, async ({
      page,
    }) => {
      await page.goto(route);
      await expect(page.getByRole('main').getByRole('button', { expanded: true })).toHaveCount(1);
      const rows = await page.evaluate(() =>
        // A page section's row is a div with the section's id; a fold inside a section sits in another fold's body.
        [...document.querySelectorAll<HTMLElement>('main div[id] > section > h2 > button')]
          .filter((button) => button.closest('div[id]')?.parentElement?.tagName !== 'SECTION')
          .map((button) => {
            const row = button.closest('div[id]') as HTMLElement;
            const next = row.nextElementSibling as HTMLElement | null;
            const title = (button.firstElementChild as HTMLElement).getBoundingClientRect();
            const body = button.parentElement?.nextElementSibling?.lastElementChild;
            return {
              open: button.getAttribute('aria-expanded') === 'true',
              above: title.top - row.getBoundingClientRect().top,
              below: (next ?? row).getBoundingClientRect()[next ? 'top' : 'bottom'] - title.bottom,
              contentToRule: body
                ? (next ?? row).getBoundingClientRect()[next ? 'top' : 'bottom'] -
                  body.getBoundingClientRect().bottom
                : null,
            };
          }),
      );
      expect(rows.length).toBeGreaterThan(2);
      const above = rows[1]?.above ?? 0;
      for (const row of rows) {
        expect(Math.abs(row.above - above)).toBeLessThanOrEqual(1);
        if (row.open) expect(Math.abs((row.contentToRule ?? 0) - above)).toBeLessThanOrEqual(2);
        else expect(Math.abs(row.below - row.above)).toBeLessThanOrEqual(2);
      }
    });
  }

  for (const route of [
    '/ui/thread/network',
    '/ui/thread/routing',
    '/ui/thread/tools',
    '/ui/ethernet',
    '/ui/firmware',
  ]) {
    test(`On ${route} with every section open: no section is wider than the screen`, async ({
      page,
    }) => {
      await page.goto(route);
      const closed = page.locator('main div[id] > section > h2 > button[aria-expanded="false"]');
      await expect(page.getByRole('main').getByRole('button', { expanded: true })).toHaveCount(1);
      while (await closed.count()) await closed.first().click();
      // The page clips what sticks out instead of scrolling, so the document's own width says nothing.
      const [widest, screen] = await page.evaluate(() => [
        Math.max(
          ...[...document.querySelectorAll('main div[id] > section')].map(
            (section) => section.getBoundingClientRect().right,
          ),
        ),
        window.innerWidth,
      ]);
      expect(widest).toBeLessThanOrEqual(screen);
    });
  }
});
