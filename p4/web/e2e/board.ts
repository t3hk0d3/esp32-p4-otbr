// Shared pieces of the end-to-end specs: a changed /device/status, a board that runs Zigbee, wired radios, a board that
// scans the Topology sample, and what the page logs and requests.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page, Request, Route } from '@playwright/test';

const pathIs = (path: string) => (url: URL) => url.pathname === path;

/** Answers the recorded /device/status with `change` applied over it. */
export async function routeStatus(
  page: Page,
  change: (status: Record<string, unknown>) => Record<string, unknown>,
): Promise<void> {
  await page.route(pathIs('/device/status'), async (route: Route) => {
    // Only the browser of the capture specs knows the name board.test.
    const url = route.request().url().replace('//board.test:', '//127.0.0.1:');
    const recorded = await route.fetch({ url });
    const status = (await recorded.json()) as Record<string, unknown>;
    await route.fulfill({ response: recorded, json: change(status) });
  });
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
    extended_address: 'd885acfffea1b2c4',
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

/* ---- wired radios: the recording has none yet (it is recorded again in the on-board pass) ---- */

/** A wired radio of the stubbed channel list. */
export type WiredRadio = Record<string, unknown> & {
  id: string;
  label: string;
  uart: { port: number; pins: Record<string, number | null>; locked: boolean };
};

/** A wired radio as GET /device/channels lists it: off, an OpenThread RCP detected, TX 23, RX 21, reset 20. */
export const WIRED_RADIO: WiredRadio = {
  id: 'uart-1',
  kind: 'uart',
  label: 'ESP32-H2 RCP',
  mode: 'off',
  stored_mode: 'off',
  state: 'idle',
  error: null,
  line: { baud: 460800, flow_control: false },
  usb: null,
  uart: { port: 2, pins: { tx: 23, rx: 21, rts: null, cts: null, reset: 20 }, locked: false },
  caps: { firmware_update: false, hw_reset: true, flow_control: false },
  rcp_proxy: {
    direction: 'listen',
    adapter: 'tcp',
    port: 6638,
    host: '',
    framing: 'hdlc',
    state: null,
    peer: null,
    last_error: null,
  },
  firmware: {
    type: 'spinel',
    version: '1.4.0',
    chip: null,
    baud: 460800,
    source: 'probe',
    at: null,
  },
  counters: {
    frames_in: 0,
    frames_out: 0,
    bytes_in: 0,
    bytes_out: 0,
    drops: 0,
    resets: 0,
    rx_errors: 0,
    uart_errors: 0,
  },
  channel_state: 'ready',
  channel_reason: null,
  mode_state: null,
  mode_reason: null,
  open: true,
  usb_owner: null,
};

const headerPin = (gpio: number, header: string, reason: string | null = null) => ({
  gpio,
  header,
  usable: reason === null,
  reason,
  used_by: null as string | null,
});
/** GET /device/pins of an ESP32-P4-WIFI6-POE-ETH with the maintenance jumper on and no wired radio. */
export const HEADER_PINS = {
  board: 'ESP32-P4-WIFI6-POE-ETH',
  mapped: true,
  pins: [
    headerPin(7, '3', 'on-board part'),
    headerPin(23, '7'),
    headerPin(37, '8', 'console'),
    headerPin(21, '11'),
    headerPin(22, '12', 'maintenance jumper'),
    headerPin(20, '13'),
    headerPin(6, '15', 'built-in radio'),
    headerPin(5, '16', 'maintenance jumper'),
    headerPin(4, '18', 'maintenance jumper'),
    headerPin(3, '19'),
    headerPin(2, '21'),
    headerPin(32, '26'),
    headerPin(33, '29'),
  ],
};

export type BoardWrite = { method: string; path: string; body: unknown };

/**
 * A board with wired radios: GET /device/channels is the recorded list with `uart_max` and the given wired radios
 * after the built-in one, GET /device/pins answers the header with their pins marked used. POST, PUT and DELETE of
 * channels are recorded in the returned list and answered as the board would (`refuse`: the answer of the next
 * write instead).
 */
export async function stubWired(
  page: Page,
  opts: {
    radios?: WiredRadio[];
    refuse?: { status: number; body: unknown };
    /** Reasons to answer instead of the header's own, by GPIO. */
    reasons?: Record<number, string>;
  } = {},
): Promise<BoardWrite[]> {
  const writes: BoardWrite[] = [];
  let radios = [...(opts.radios ?? [])];
  let refuse = opts.refuse ?? null;
  const bodyOf = (r: Request): unknown => {
    const text = r.postData();
    return text ? JSON.parse(text) : null;
  };
  const refused = async (route: Route): Promise<boolean> => {
    if (!refuse) return false;
    const answer = refuse;
    refuse = null;
    await route.fulfill({ status: answer.status, json: answer.body });
    return true;
  };

  await page.route(pathIs('/device/channels'), async (route) => {
    const request = route.request();
    if (request.method() === 'GET') {
      const recorded = await route.fetch();
      const list = (await recorded.json()) as { channels: { kind: string }[] };
      const builtin = list.channels.filter((c) => c.kind === 'builtin');
      const others = list.channels.filter((c) => c.kind !== 'builtin');
      await route.fulfill({
        response: recorded,
        json: { ...list, uart_max: 2, channels: [...builtin, ...radios, ...others] },
      });
      return;
    }
    const body = bodyOf(request) as { label: string; pins: Record<string, number | null> };
    writes.push({ method: request.method(), path: '/device/channels', body });
    if (await refused(route)) return;
    const added: WiredRadio = {
      ...WIRED_RADIO,
      id: radios.some((r) => r.id === 'uart-1') ? 'uart-2' : 'uart-1',
      label: body.label,
      uart: {
        port: 2,
        pins: { ...WIRED_RADIO.uart.pins, reset: null, ...body.pins },
        locked: false,
      },
      firmware: null,
      state: 'starting',
      channel_state: 'reinit',
      channel_reason: 'detecting firmware',
    };
    radios = [...radios, added];
    await route.fulfill({ status: 201, json: added });
  });
  await page.route(
    (url) => url.pathname.startsWith('/device/channels/uart-'),
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      const id = path.split('/').pop();
      writes.push({ method: request.method(), path, body: bodyOf(request) });
      if (await refused(route)) return;
      if (request.method() === 'DELETE') {
        radios = radios.filter((r) => r.id !== id);
        await route.fulfill({ status: 204 });
        return;
      }
      const patch = bodyOf(request) as Record<string, unknown>;
      radios = radios.map((r) =>
        r.id === id
          ? {
              ...r,
              ...(typeof patch.label === 'string' ? { label: patch.label } : {}),
              ...(patch.pins
                ? { uart: { ...r.uart, pins: patch.pins as WiredRadio['uart']['pins'] } }
                : {}),
            }
          : r,
      );
      await route.fulfill({ json: radios.find((r) => r.id === id) ?? {} });
    },
  );
  await page.route(pathIs('/device/pins'), (route) => {
    const pins = HEADER_PINS.pins.map((p) => {
      const owner = radios.find((r) => Object.values(r.uart.pins).includes(p.gpio));
      const reason = opts.reasons?.[p.gpio];
      const pin = reason ? { ...p, usable: false, reason } : p;
      return owner ? { ...pin, used_by: owner.id } : pin;
    });
    return route.fulfill({ json: { ...HEADER_PINS, pins } });
  });
  return writes;
}

/* ---- topology: the preview's sample scan (tools/topology_preview/sample.json) ---- */

/** The sample scan result of tools/topology_preview.py, read from the file as the preview does. */
export const TOPOLOGY_SAMPLE: Record<string, unknown> = JSON.parse(
  readFileSync(resolve(process.cwd(), '../../tools/topology_preview/sample.json'), 'utf8'),
);

/** POST /ping's canned answer (tools/topology_preview.py, PING). */
export const PING_REPLY = {
  error: 0,
  message: 'OK',
  result: {
    replies: [0, 1, 2].map((i) => ({ seq: i, size: 32, hlim: 64, rtt: 20 + i })),
    statistics: {
      sent: 4,
      received: 3,
      loss_percent: 25.0,
      rtt_min: 20,
      rtt_avg: 21,
      rtt_max: 22,
    },
  },
};

/**
 * A board that scans the sample: GET /device/topology is `idle` until a POST, then `running` (with growing progress)
 * for the POST and the next `running` GETs, then `done` with the sample. POST /ping answers the canned ping. The POSTs
 * are recorded in the returned list.
 */
export async function stubTopology(
  page: Page,
  opts: { running?: number } = {},
): Promise<BoardWrite[]> {
  const posts: BoardWrite[] = [];
  const steps = opts.running ?? 0;
  let started = false;
  let left = steps;
  const routers = (TOPOLOGY_SAMPLE.routers as unknown[]).length;
  const state = () => {
    if (!started) return { state: 'idle' };
    if (left <= 0) return { state: 'done', age_s: 0, result: TOPOLOGY_SAMPLE };
    const queried = Math.round(((steps - left) * routers) / steps);
    return {
      state: 'running',
      progress: { routers, queried, children: { total: 0, queried: 0 } },
    };
  };
  const bodyOf = (r: Request): unknown => {
    const text = r.postData();
    return text ? JSON.parse(text) : null;
  };

  await page.route(pathIs('/device/topology'), async (route) => {
    const request = route.request();
    if (request.method() === 'POST') {
      posts.push({ method: 'POST', path: '/device/topology', body: bodyOf(request) });
      started = true;
      left = steps;
      await route.fulfill({ status: 202, json: state() });
      return;
    }
    const answer = state();
    if (started && left > 0) left -= 1;
    await route.fulfill({ json: answer });
  });
  await page.route(pathIs('/ping'), async (route) => {
    posts.push({ method: 'POST', path: '/ping', body: bodyOf(route.request()) });
    await route.fulfill({ json: PING_REPLY });
  });
  return posts;
}

/* ---- router bans: the recording answers GET only, so the writes are stubbed ---- */

/** An entry of GET /device/thread/router_bans. */
export type StubBan = {
  ext_address: string;
  router_id?: number;
  refused: number;
  last_refused_s?: number;
};

/** The list of GET /device/thread/router_bans, in force and with room for 16. */
export type StubBans = { active: boolean; reason?: string; capacity: number; bans: StubBan[] };

/**
 * The router ban list of a board: GET answers the list, POST adds the address (201 with the new list, and `released`
 * when `release` was sent) and DELETE removes it (204). Each write is recorded in `writes` (the DELETE with its path
 * and no body). With `missing` the board has no such route (older firmware) and answers 404 to everything.
 */
export async function stubBans(
  page: Page,
  list: StubBans,
  writes: BoardWrite[],
  opts: { missing?: boolean } = {},
): Promise<void> {
  const path = '/device/thread/router_bans';
  const bodyOf = (r: Request): Record<string, unknown> => {
    const text = r.postData();
    return text ? (JSON.parse(text) as Record<string, unknown>) : {};
  };
  await page.route(
    (url) => url.pathname === path || url.pathname.startsWith(`${path}/`),
    async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (opts.missing) {
        await route.fulfill({ status: 404, json: { error: 'not_found' } });
        return;
      }
      if (request.method() === 'GET') {
        await route.fulfill({ json: list });
        return;
      }
      const body = bodyOf(request);
      writes.push({ method: request.method(), path: url.pathname, body });
      if (request.method() === 'POST') {
        const ext = String(body.ext_address).toLowerCase();
        if (!list.bans.some((b) => b.ext_address === ext))
          list.bans.push({ ext_address: ext, refused: 0 });
        await route.fulfill({
          status: 201,
          json: { ...list, ...(body.release === true ? { released: true } : {}) },
        });
        return;
      }
      const ext = decodeURIComponent(url.pathname.slice(path.length + 1));
      list.bans = list.bans.filter((b) => b.ext_address !== ext);
      await route.fulfill({ status: 204 });
    },
  );
}

/** Fields with text under 16 px: Safari on an iPhone zooms the page when one of them is pressed. */
export const smallFields = (page: Page) =>
  page
    .locator('input:not([type="checkbox"], [type="radio"], [type="file"]), select, textarea')
    .evaluateAll((fields) =>
      fields
        .filter((el) => Number.parseFloat(getComputedStyle(el).fontSize) < 16)
        .map((el) => el.outerHTML.slice(0, 120)),
    );
