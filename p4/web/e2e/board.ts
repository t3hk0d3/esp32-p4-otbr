// Shared pieces of the end-to-end specs: a changed /device/status, the answers the recording lacks, and what the
// page logs and requests.

import type { Page, Request, Route } from '@playwright/test';

const pathIs = (path: string) => (url: URL) => url.pathname === path;

/** Answers the recorded /device/status with `change` applied over it. */
export async function routeStatus(
  page: Page,
  change: (status: Record<string, unknown>) => Record<string, unknown>,
): Promise<void> {
  await page.route(pathIs('/device/status'), async (route: Route) => {
    const recorded = await route.fetch();
    const status = (await recorded.json()) as Record<string, unknown>;
    await route.fulfill({ response: recorded, json: change(status) });
  });
}

/** The GETs of the Thread pages that the committed recording lacks: the console is off, the commissioner too. */
export async function stubThreadAnswers(page: Page): Promise<void> {
  // stub until re-recorded in the on-board pass: /device/console and /node/commissioner/* are not recorded.
  await page.route(pathIs('/device/console'), (route) =>
    route.fulfill({ json: { enabled: false, session: null } }),
  );
  await page.route(pathIs('/node/commissioner/state'), (route) =>
    route.fulfill({ json: 'disabled' }),
  );
  await page.route(pathIs('/node/commissioner/joiner'), (route) => route.fulfill({ json: [] }));
}

/** GET /device/zigbee of a coordinator on the built-in radio with ZHA connected. */
export const ZIGBEE = {
  channel: 'builtin-c6',
  firmware: 'spinel 1.2 esp32c6',
  state: 'running',
  reason: '',
  client: { address: '192.168.1.20', since: 1796690000 },
  last_client: null,
  radio: {
    channel: 20,
    pan_id: 10484,
    short_address: 0,
    extended_address: 'd885acfffef9cb4c',
    tx_power_dbm: 8,
  },
  counters: {
    rx: 48913,
    rx_dropped: 1,
    tx: 9120,
    tx_no_ack: 12,
    tx_cca: 3,
    tx_failed: 4,
    energy_scans: 5,
    rcp_resets: 0,
    frames_in: 7400,
    frames_out: 8100,
  },
  heap: { current: 188416, peak: 236544 },
  started: 1796689000,
};

/** A board whose built-in radio runs Zigbee: the status says so and /device/zigbee answers. */
export async function stubZigbee(page: Page): Promise<void> {
  await routeStatus(page, (s) => ({ ...s, zigbee_channel: 'builtin-c6' }));
  await page.route(pathIs('/device/zigbee'), (route) => route.fulfill({ json: ZIGBEE }));
}

/** Console errors and uncaught exceptions of the page, collected from now on. */
export function consoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

/** Every request the page makes from now on. */
export function requests(page: Page): Request[] {
  const seen: Request[] = [];
  page.on('request', (r) => seen.push(r));
  return seen;
}
