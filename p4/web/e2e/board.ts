// Shared pieces of the end-to-end specs: answers the recording lacks, and what the page logs and requests.

import type { Page, Request, Route } from '@playwright/test';

/** `thread` of /device/status as the current firmware sends it; a recorded board answer has none yet. */
export const THREAD = {
  role: 'leader',
  network_name: 'OpenThread-docs',
  channel: 26,
  pan_id: '0x4f2a',
  ext_pan_id: '5965b57e30c0def4',
};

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

/** The GETs the pages read that the committed recording lacks or answers in an older shape. */
export async function stubMissingAnswers(page: Page): Promise<void> {
  // stub until re-recorded in the on-board pass: the recording predates `thread` and `uptime_s` in /device/status.
  await routeStatus(page, (s) => ({ thread: THREAD, uptime_s: 29990, ...s }));
  // stub until re-recorded in the on-board pass: /device/topology (Overview's mesh row) is not in the recording.
  await page.route(pathIs('/device/topology'), (route) =>
    route.fulfill({ json: { state: 'idle', age_s: null, result: null } }),
  );
  await stubDevicePages(page);
}

/** GET /device/usbip of a board that exports a CP2102 to one computer. */
export const USBIP = {
  enabled: true,
  active: true,
  pending_reboot: false,
  state: 'attached',
  reason: null,
  port: 3240,
  interface: 'mgmt',
  device: {
    busid: '1-1',
    vid: '10c4',
    pid: 'ea60',
    speed: 'full',
    manufacturer: 'Silicon Labs',
    product: 'CP2102N USB to UART Bridge Controller',
    serial: 'abc123',
    interfaces: 1,
    endpoints: 2,
  },
  client: { addr: '192.168.10.20:51322', since: 1800000000 },
  counters: {
    sessions: 3,
    refused: 1,
    submits: 12000,
    completed: 11950,
    errors: 2,
    unlinks: 48,
    bytes_in: 1048576,
    bytes_out: 65536,
    sessions_ended_overload: 0,
  },
  memory: { inflight_bytes: 4096, inflight_peak: 16384, waiting_bytes: 0, waiting_peak: 2048 },
  last_error: null,
};

/** GET /device/logging of a test build: syslog to a host, one component override. */
export const LOGGING = {
  max_level: 'verbose',
  channels: {
    uart: { level: 'info' },
    jtag: { level: 'off', host: false },
    syslog: { level: 'warning', target: '192.168.1.10', state: 'sending' },
  },
  components: { '*': 'info', ziggurat: 'debug' },
  known_tags: ['radio_mux', 'zigbee', 'ziggurat', 'OPENTHREAD'],
  viewers: 0,
  counters: {
    uart: { sent: 0, dropped: 0 },
    jtag: { sent: 0, dropped: 0 },
    syslog: { sent: 0, dropped: 0 },
    live: { sent: 0, dropped: 0 },
  },
};

/** The answers of the hardware and system pages that the recording lacks. */
export async function stubDevicePages(page: Page): Promise<void> {
  // stub until re-recorded in the on-board pass: /device/usbip, /device/usb and /device/logging are not recorded.
  await page.route(pathIs('/device/usbip'), (route) => route.fulfill({ json: USBIP }));
  await page.route(pathIs('/device/usb'), (route) =>
    route.fulfill({ json: { speed: 'full', default: 'full', active: 'full', hub: false } }),
  );
  await page.route(pathIs('/device/logging'), (route) => route.fulfill({ json: LOGGING }));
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
