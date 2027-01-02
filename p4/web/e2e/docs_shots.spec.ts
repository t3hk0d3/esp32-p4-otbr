// The documentation screenshots: every web UI image the guides show, written into $OTBR_DOCS_SHOTS (docs/images/ by
// `make docs-screenshots`). Runs only when that is set (playwright.config.ts), never in `make web-e2e`. With
// $OTBR_DOCS_IMAGE set to one file name (`make docs-screenshots IMAGE=leader.png`) only that image is written.
//
// The board is the docs preview's recording (tools/docs_preview/recording.json, the board esp-otbr-a1b2c3 on the
// Thread network ha-thread-7c42); states the recording cannot give come from the stubs of board.ts or the small ones
// below. Wide shots are 1280 px, phone shots 375 px, all at device scale 1 and in the light theme except
// overview-dark.png. The landing page's tabs (docs/overrides/home.html) are 1280x900 at scale 1.25, as WebP.
//
// | File                       | Route               | State                                         | Crop               |
// | -------------------------- | ------------------- | --------------------------------------------- | ------------------ |
// | dashboard.png              | /ui/                | recording                                     | full page          |
// | dashboard-zigbee.png (1)   | /ui/zigbee          | NO_RADIO, Zigbee on the C6, ZHA connected     | full page          |
// | dashboard-radio-fault.png  | /ui/                | RADIO_FAULT, rcp incompatible                 | full page          |
// | diagnostics.png (2)        | /ui/board           | recording                                     | full page          |
// | firmware.png               | /ui/firmware        | recording (up to date)                        | full page          |
// | firmware-update.png        | /ui/firmware        | release v1.0.0 on offer                       | #updates           |
// | firmware-recovery.png      | /ui/firmware        | maintenance jumper fitted                     | #recovery          |
// | firmware-radio-fault.png   | /ui/firmware        | RADIO_FAULT, no rcp firmware                  | full page          |
// | security.png (new)         | /ui/security        | login on, three tokens, two of them used      | full page          |
// | network.png                | /ui/thread/network  | recording                                     | full page          |
// | leader.png                 | /ui/thread/network  | weight adjustment +1 (66 against 65)          | #leader            |
// | leader-confirm.png         | /ui/thread/network  | as leader.png, Become leader pressed          | the dialog         |
// | topology.png               | /ui/thread/topology | the topology preview's sample, loaded         | the map panel      |
// | topology-ban.png (new)     | /ui/thread/topology | sample loaded, router Unknown 0xa000 opened   | the dialog         |
// | router-bans.png (new)      | /ui/thread/tools    | this board leader, two bans in force          | #router-bans       |
// | console.png                | /ui/thread/console  | console on, `state` and `router table` run    | full page          |
// | routing.png                | /ui/thread/routing  | recording                                     | full page          |
// | radios.png                 | /ui/radios          | USB dongle plugged in, off                    | full page          |
// | radios-configure.png       | /ui/radios          | as radios.png, the dongle's Configure open    | the dialog         |
// | radios-move.png            | /ui/radios          | as radios-configure.png, Thread picked        | the dialog         |
// | capture.png                | /ui/capture         | recording                                     | full page          |
// | capture-running.png        | /ui/capture         | a 1 min capture on channel 15 into a file     | full page          |
// | capture-live.png (new)     | /ui/capture         | the tests' Thread capture, one frame selected | full page          |
// | capture-phone.png (new)    | /ui/capture (375 px)| as capture-live.png, no frame selected        | the viewport       |
// | ethernet.png               | /ui/ethernet        | recording (one untagged network)              | #networks          |
// | ethernet-edit.png          | /ui/ethernet        | issue 83: VLAN 20 added, static, backbone     | #networks          |
// | ethernet-review.png        | /ui/ethernet        | as ethernet-edit.png, Review changes, ticked  | the review card    |
// | ethernet-trial.png         | /ui/ethernet        | issue 83 on trial, 4:08 left                  | top to #networks   |
// | ethernet-trel.png          | /ui/ethernet        | TREL with one peer of this network            | #trel              |
// | ethernet-mdns.png          | /ui/ethernet        | recording                                     | #mdns              |
// | ethernet-mdns-conflict.png | /ui/ethernet        | renamed to esp-otbr-a1b2c3-2 after a conflict | #mdns              |
// | ethernet-hostname.png      | /ui/ethernet        | recording                                     | #hostname          |
// | ethernet-time.png          | /ui/ethernet        | recording                                     | #time              |
// | overview-phone.png (new)   | /ui/ (375 px)       | recording                                     | full page          |
// | menu-phone.png (new) (3)   | /ui/ (375x1400)     | page search open, empty: all 16 pages         | the search dialog  |
// | overview-dark.png (new)    | /ui/ (dark)         | recording                                     | full page          |
// | home/dashboard.webp        | /ui/                | recording                                     | viewport 1280x900  |
// | home/capture.webp (new)    | /ui/capture         | as capture-live.png                           | viewport 1280x900  |
// | home/topology.webp         | /ui/thread/topology | sample loaded                                 | viewport 1280x900  |
// | home/diagnostics.webp (2)  | /ui/board           | recording                                     | viewport 1280x900  |
// | home/ethernet.webp         | /ui/ethernet        | recording                                     | viewport 1280x900  |
//
// (1) The old Dashboard's Zigbee section is the Zigbee › Coordinator page now; the name stays so the guide's link holds.
// (2) Diagnostics is the Board page now; the name stays.
// (3) Phones have no separate menu: the Overview list leads to every page, and page search lists them all.

import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { expect, type Locator, type Page, test } from '@playwright/test';
import config from '../playwright.config';
import { stubTopology, TOPOLOGY_SAMPLE, ZIGBEE } from './board';
import { CAPTURE_INFO, captureServer, records, stubCdn } from './capture_board';

const DIR = process.env.OTBR_DOCS_SHOTS ?? '';
const ONLY = process.env.OTBR_DOCS_IMAGE ?? '';

/** The wall clock of every shot: a minute after the recording's /device/time `now`. */
const NOW_MS = (1796691394 + 60) * 1000;

/** The name the pages see the board under: the browser resolves it to the preview server. */
const BOARD = 'esp-otbr-a1b2c3.local';
const PREVIEW_PORT = new URL(config.use?.baseURL ?? '').port;
/** Room around a cropped section or dialog. */
const MARGIN = 12;

const SIZES = {
  wide: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 },
  phone: { viewport: { width: 375, height: 812 }, deviceScaleFactor: 1 },
  /** A phone with a finger, for what looks different with a mouse. */
  phoneTouch: {
    viewport: { width: 375, height: 812 },
    deviceScaleFactor: 1,
    hasTouch: true,
    isMobile: true,
  },
  /** A phone tall enough for page search to list every page (the list is at most half the screen high). */
  phoneTall: { viewport: { width: 375, height: 1400 }, deviceScaleFactor: 1 },
  home: { viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1.25 },
} as const;

/** A full page, the viewport, a section or dialog with a margin, or the page from its top down to a section. */
type Target = Locator | 'page' | 'viewport' | { downTo: Locator };

interface Shot {
  file: string;
  route: string;
  size?: keyof typeof SIZES;
  theme?: 'light' | 'dark';
  /** Stubs set up before the page loads. */
  stub?: (page: Page) => Promise<unknown>;
  /** After the page loaded: the clicks that make the state, and a wait for what the shot shows. */
  open: (page: Page) => Promise<void>;
  /** A request stays open, so the network never gets quiet: `open` waits for everything the shot shows. */
  streams?: boolean;
  target: (page: Page) => Target;
}

const main = (page: Page) => page.getByRole('main');
const heading = (page: Page, name: string) =>
  expect(main(page).getByRole('heading', { name, exact: true })).toHaveCount(1);
const section = (page: Page, id: string) => page.locator(`main #${id}`);

/* ---- states ---- */

// The pages ask the board by name, which only the browser resolves (to the preview), so a stub cannot pass a request
// on with route.fetch(): it answers from the recording itself.
const RECORDING = JSON.parse(
  readFileSync(resolve(process.cwd(), '../../tools/docs_preview/recording.json'), 'utf8'),
) as Record<string, { body: string }>;

/** The recorded JSON answer of GET `path`. */
function recorded<T = Record<string, unknown>>(path: string): T {
  const entry = RECORDING[path];
  if (!entry) throw new Error(`${path} is not in the recording`);
  return JSON.parse(Buffer.from(entry.body, 'base64').toString('utf8')) as T;
}

/** Answers GET `path` with the recorded answer and `change` applied over it. */
function answer<T = Record<string, unknown>>(
  page: Page,
  path: string,
  change: (body: T) => unknown,
): Promise<unknown> {
  return page.route(
    (url) => url.pathname === path,
    (route) =>
      route.request().method() === 'GET'
        ? route.fulfill({ json: change(recorded<T>(path)) })
        : route.fallback(),
  );
}

/**
 * A board whose built-in radio runs Zigbee and no radio runs Thread: mode NO_RADIO, no `otbr_channel`, `thread` null
 * (docs/api.md), the C6 in `ziggurat` on the Radios list, and /device/zigbee as board.ts ZIGBEE.
 */
async function zigbee(page: Page): Promise<void> {
  await answer(page, '/device/status', (s) => ({
    ...s,
    mode: 'NO_RADIO',
    otbr_channel: null,
    zigbee_channel: 'builtin-c6',
    thread: null,
  }));
  await answer<{ channels: Record<string, unknown>[] }>(page, '/device/channels', (list) => ({
    ...list,
    channels: list.channels.map((c) =>
      c.kind === 'builtin' ? { ...c, mode: 'ziggurat', stored_mode: 'ziggurat' } : c,
    ),
    modes: [
      {
        mode: 'otbr',
        channel: null,
        state: 'idle',
        reason: 'no channel in otbr',
        reboot_on_change: false,
      },
      {
        mode: 'ziggurat',
        channel: 'builtin-c6',
        state: 'running',
        reason: null,
        reboot_on_change: true,
      },
    ],
  }));
  await page.route(
    (url) => url.pathname === '/device/zigbee',
    (route) => route.fulfill({ json: ZIGBEE }),
  );
}

/** This board is the leader: the status, /node and the properties say so (the ban list is then in force). */
async function leader(page: Page): Promise<void> {
  await answer<{ thread: Record<string, unknown> }>(page, '/device/status', (st) => ({
    ...st,
    thread: { ...st.thread, role: 'leader' },
  }));
  await answer<{ leaderData: Record<string, unknown> }>(page, '/node', (n) => ({
    ...n,
    state: 'leader',
    leaderData: { ...n.leaderData, leaderRouterId: 15 },
  }));
  await answer(page, '/node/state', () => 'leader');
  await answer<{ result: Record<string, unknown> }>(page, '/get_properties', (r) => ({
    ...r,
    result: { ...r.result, 'Thread:Role': 'leader' },
  }));
  await answer(page, '/device/thread/router_bans', (b) => ({ ...b, active: true }));
}

/** GET /device/topology: the scan of the topology preview's sample, done two minutes ago (the Overview's mesh size). */
const scanned = (page: Page) =>
  page.route(
    (url) => url.pathname === '/device/topology',
    (route) => route.fulfill({ json: { state: 'done', age_s: 120, result: TOPOLOGY_SAMPLE } }),
  );

/** A radio fault of the built-in radio: Thread does not run. */
const radioFault = (reason: string, installed: string | null) => (page: Page) =>
  answer(page, '/device/status', (s) => ({
    ...s,
    mode: 'RADIO_FAULT',
    fault_reason: reason,
    thread: null,
    rcp: { installed, compatible: false },
  }));

/** GET /device/update with a newer release than the board runs. */
const updateOnOffer = (page: Page) =>
  answer(page, '/device/update', (u) => ({
    ...u,
    checked_age_s: 0,
    release: {
      tag: 'v1.0.0',
      app: '20261214T101500Z-3e8a2f1',
      rcp: '20261214T101342Z-3e8a2f1',
      url: 'https://github.com/t3hk0d3/esp32-p4-otbr/releases/tag/v1.0.0',
      installer_url:
        'https://github.com/t3hk0d3/esp32-p4-otbr/releases/download/v1.0.0/c6_installer.bin',
    },
    app: 'newer',
    rcp_differs: true,
    available: true,
  }));

/** GET /device/update of a board whose radio has no firmware: the release's radio firmware differs. */
const noRadioFirmware = (page: Page) =>
  answer<{ running: Record<string, unknown> }>(page, '/device/update', (u) => ({
    ...u,
    running: { ...u.running, rcp: null },
    rcp_differs: true,
  }));

/** A board with the login on, this browser logged in, and a token for each of three programs. */
async function loginOn(page: Page): Promise<void> {
  const now = NOW_MS / 1000;
  const day = 86400;
  const token = { last_used: null, connected: false };
  await answer(page, '/auth/state', () => ({ enabled: true, authenticated: true, scope: 'admin' }));
  await answer(page, '/device/auth', () => ({
    enabled: true,
    clock_set: true,
    tokens: [
      {
        ...token,
        id: '1',
        name: 'Home Assistant',
        scope: 'thread',
        created: now - 3 * day,
        last_used: now - 60,
      },
      {
        ...token,
        id: '2',
        name: 'Prometheus',
        scope: 'read',
        created: now - 2 * day,
        last_used: now - 15,
      },
      { ...token, id: '3', name: 'Backup script', scope: 'admin', created: now - 2 * day },
    ],
    sessions: 1,
  }));
}

/** GET /device/thread: this board's leader weight raised by one, above the leader's 65. */
const leaderWeight = (page: Page) =>
  page.route(
    (url) => url.pathname === '/device/thread',
    (route) =>
      route.fulfill({
        json: { leader_weight_adjustment: 1, leader_weight: 66, leader_weight_base: 65 },
      }),
  );

/** GET /device/channels with the USB dongle plugged in and off. */
const donglePlugged = (page: Page) =>
  answer<{ channels: Record<string, unknown>[] }>(page, '/device/channels', (list) => ({
    ...list,
    channels: list.channels.map((c) =>
      c.kind === 'usb'
        ? {
            ...c,
            mode: 'off',
            stored_mode: 'off',
            state: 'idle',
            error: null,
            channel_state: 'ready',
            open: false,
          }
        : c,
    ),
  }));

/** The board's console: on, with a socket that greets and answers `state` and `router table`. */
async function consoleSession(page: Page): Promise<void> {
  await page.route(
    (url) => url.pathname === '/device/console',
    (route) => route.fulfill({ json: { enabled: true, session: null } }),
  );
  const answers: Record<string, string> = {
    state: 'router\r\nDone\r\n',
    'router table': [
      '| ID | RLOC16 | Next Hop | Path Cost | LQ In | LQ Out | Age | Extended MAC     | Link |',
      '+----+--------+----------+-----------+-------+--------+-----+------------------+------+',
      '|  4 | 0x1000 |       15 |         0 |     3 |      3 |   4 | d61a7c03f4e2b918 |    1 |',
      '| 15 | 0x3c00 |       63 |         0 |     0 |      0 |   0 | a6c13e570b926d18 |    0 |',
      '| 23 | 0x5c00 |        4 |         1 |     0 |      0 |  11 | aa00000000005c00 |    0 |',
      '| 29 | 0x7400 |       29 |         1 |     2 |      3 |   7 | f200000000007400 |    1 |',
      'Done',
      '',
    ].join('\r\n'),
  };
  await page.routeWebSocket(/\/device\/console\/ws/, (ws) => {
    ws.send('# Connected to esp-otbr-a1b2c3 (OpenThread openthread-esp32/fff9895c, router 0x3c00)');
    ws.onMessage((m) => ws.send(answers[String(m)] ?? 'Error 35: InvalidCommand\r\n'));
  });
}

/** Runs `command` in the console and waits for its Done. */
async function run(page: Page, command: string, done: number): Promise<void> {
  const input = main(page).getByLabel('Command', { exact: true });
  await input.fill(command);
  await input.press('Enter');
  await expect(
    main(page).getByRole('log', { name: 'Console output' }).getByText('Done', { exact: true }),
  ).toHaveCount(done);
}

/** Topology with the sample scan loaded. */
async function loadTopology(page: Page): Promise<void> {
  await main(page).getByRole('button', { name: 'Load topology' }).click();
  await expect(page.getByRole('group', { name: 'Network map' })).toBeVisible();
}

/** GET /device/status with a 1 min capture on channel 15 that has run 22 s. */
const captureRunning = (page: Page) =>
  answer(page, '/device/status', (s) => ({
    ...s,
    mode: 'SNIFFER',
    thread: null,
    sniffer: {
      active: true,
      ended_by_fault: false,
      channel: 15,
      frames: 1342,
      drops: 0,
      elapsed_s: 22,
      duration_s: 60,
    },
  }));

/** A board that answers a capture with the Thread frames the tests use (invented key), and the packet analyzer. */
async function captureLive(page: Page): Promise<void> {
  const server = await captureServer(page);
  page.once('close', () => server.close());
  await stubCdn(page, 'ok');
  await answer(page, '/device/status', (s) =>
    server.active()
      ? {
          ...s,
          mode: 'SNIFFER',
          thread: null,
          sniffer: {
            active: true,
            ended_by_fault: false,
            channel: 26,
            frames: 48,
            drops: 0,
            elapsed_s: 22,
            duration_s: 600,
          },
        }
      : s,
  );
  await page.route(
    (url) => url.pathname === '/node/dataset/active',
    (route) => route.fulfill({ body: CAPTURE_INFO.thread.dataset ?? '' }),
  );
  await page.exposeFunction('sendFrames', () => server.feed(records('thread')));
}

/** The capture of captureLive() running, with its frames in the list. */
async function startCapture(page: Page): Promise<void> {
  await main(page).getByRole('button', { name: 'Load packet analyzer' }).click();
  await main(page).getByRole('button', { name: 'Start capture' }).click({ timeout: 30_000 });
  await expect(main(page).getByRole('heading', { name: 'Live' })).toBeVisible();
  await page.evaluate(() => (window as unknown as { sendFrames(): Promise<void> }).sendFrames());
  await expect(main(page).getByRole('grid').getByText('MLE', { exact: true }).first()).toBeVisible({
    timeout: 20_000,
  });
  await page.mouse.move(0, 0);
}

/** As startCapture(), with the list stopped at its first frames and one frame opened. */
async function openFrame(p: Page): Promise<void> {
  await startCapture(p);
  // The list stops following the newest frames, so the row stays under the click.
  const list = main(p).getByRole('grid');
  await list.evaluate((el) => {
    el.scrollTop = 0;
  });
  await expect(list.getByRole('gridcell', { name: '1', exact: true })).toBeVisible();
  await list.getByRole('gridcell', { name: 'MLE' }).first().click();
  await main(p)
    .getByText(/^Command: /)
    .first()
    .click();
  await expect(main(p).getByRole('treeitem', { selected: true })).toBeVisible();
  await expect(main(p).getByRole('button', { name: 'Follow new frames' })).toBeVisible();
  // The status sticks to the top of the window, which the clicks have scrolled.
  await p.evaluate(() => window.scrollTo(0, 0));
}

/** The roles of the untagged network in issue 83's setup: everything but the Thread backbone. */
const ISSUE83_ROLES = ['admin', 'thread-mgmt', 'rcp-proxy', 'usb-ip', 'zigbee'];

/**
 * /device/network after the reboot into issue 83's setup: the untagged network keeps Admin and Thread management,
 * VLAN 20 (static) carries the Thread backbone.
 */
const ISSUE83 = {
  mode: 'split',
  active: {
    vlans: [
      { vlan: 0, ipv4: { dhcp: true }, roles: ISSUE83_ROLES },
      {
        vlan: 20,
        ipv4: { dhcp: false, addr: '192.168.20.5', mask: '255.255.255.0', gw: '192.168.20.1' },
        roles: ['thread-backbone'],
      },
    ],
    trel: true,
  },
  vlan_rx_dropped: 0,
  fallback: false,
  dns_servers: ['192.168.1.1', null, 'fdaa:1::1'],
  interfaces: [
    {
      name: 'mgmt',
      vlan: 0,
      link: true,
      ipv4: '192.168.1.50',
      ipv6: ['fe80:0000:0000:0000:82f1:b2ff:fea1:b2c3', '2001:db8:00c7:aa01:82f1:b2ff:fea1:b2c3'],
      roles: ISSUE83_ROLES,
    },
    {
      name: 'thread_bb',
      vlan: 20,
      link: true,
      ipv4: '192.168.20.5',
      ipv6: ['fe80:0000:0000:0000:82f1:b2ff:fea1:b2c3', 'fdaa:0001:0000:0000:82f1:b2ff:fea1:b2c3'],
      roles: ['thread-backbone'],
    },
  ],
};

/** GET /device/network: issue 83's setup on trial with 4:08 left. */
const issue83OnTrial = (page: Page) =>
  page.route(
    (url) => url.pathname === '/device/network',
    (route) =>
      route.request().method() === 'GET'
        ? route.fulfill({ json: { ...ISSUE83, trial: { ...ISSUE83.active, remaining_s: 248 } } })
        : route.fallback(),
  );

/** TREL with one peer of this Thread network besides the two of another one. */
const trelPeer = (page: Page) =>
  answer(page, '/device/status', (s) => {
    const trel = s.trel as { peer_list: unknown[] };
    return {
      ...s,
      trel: {
        ...trel,
        peers: 1,
        peer_list: [
          {
            ext_address: '5a3c19d27e4b0ee6',
            ext_pan_id: '2f7c4a91d03e6b58',
            same_network: true,
            preference: { ieee802154: 255, trel: 255 },
            address: '[fe80:0:0:0:5c3a:19ff:fed2:7e4b]:49191',
          },
          ...trel.peer_list,
        ],
      },
    };
  });

/** GET /device/names after an mDNS conflict: the board answers as esp-otbr-a1b2c3-2. */
const mdnsConflict = (page: Page) =>
  answer(page, '/device/names', (names) => ({ ...names, hostname_live: 'esp-otbr-a1b2c3-2' }));

/**
 * Issue 83's setup from one network: Add network, VLAN 20 with a static address and gateway, and the Thread backbone
 * moved to it in the matrix.
 */
async function editIssue83(page: Page): Promise<void> {
  const networks = section(page, 'networks');
  await networks.getByRole('button', { name: 'Add network' }).click();
  const added = networks.getByRole('region', { name: 'New network', exact: true });
  await added.getByLabel('VLAN ID (1–4094)').fill('20');
  const vlan20 = networks.getByRole('region', { name: 'VLAN 20', exact: true });
  await vlan20
    .getByRole('group', { name: 'IPv4' })
    .getByRole('button', { name: 'Static', exact: true })
    .click();
  await vlan20.getByLabel('Address and prefix length').fill('192.168.20.5/24');
  await vlan20.getByLabel('Gateway (optional)').fill('192.168.20.1');
  await networks.getByLabel('Thread backbone on VLAN 20').check();
  await expect(networks.getByTestId('action-bar')).toContainText('not applied yet');
}

/* ---- the shots ---- */

const SHOTS: Shot[] = [
  {
    file: 'dashboard.png',
    route: '/ui/',
    stub: scanned,
    open: (p) => expect(main(p).getByText('Shown as')).toBeVisible(),
    target: () => 'page',
  },
  {
    file: 'dashboard-zigbee.png',
    route: '/ui/zigbee',
    stub: zigbee,
    open: (p) =>
      expect(main(p).getByText('ZHA is connected', { exact: false }).first()).toBeVisible(),
    target: () => 'page',
  },
  {
    file: 'dashboard-radio-fault.png',
    route: '/ui/',
    stub: radioFault('rcp incompatible', '20261115T210414Z-4c2c09b'),
    open: (p) =>
      expect(
        p.getByRole('region', { name: 'Status' }).getByText('Radio fault', { exact: false }),
      ).toBeVisible(),
    target: () => 'page',
  },
  {
    file: 'diagnostics.png',
    route: '/ui/board',
    open: (p) => expect(main(p).getByRole('region', { name: 'Board status' })).toBeVisible(),
    target: () => 'page',
  },
  {
    file: 'firmware.png',
    route: '/ui/firmware',
    open: (p) => expect(section(p, 'updates').getByText('Up to date')).toBeVisible(),
    target: () => 'page',
  },
  {
    file: 'firmware-update.png',
    route: '/ui/firmware',
    stub: updateOnOffer,
    open: (p) => expect(section(p, 'updates').getByText('v1.0.0 available')).toBeVisible(),
    target: (p) => section(p, 'updates'),
  },
  {
    file: 'firmware-recovery.png',
    route: '/ui/firmware',
    stub: (p) =>
      answer(p, '/device/status', (s) => ({
        ...s,
        jumper: { ...(s.jumper as object), present: true },
      })),
    open: (p) => expect(section(p, 'recovery').getByText('Jumper fitted')).toBeVisible(),
    target: (p) => section(p, 'recovery'),
  },
  {
    file: 'firmware-radio-fault.png',
    route: '/ui/firmware',
    stub: async (p) => {
      await radioFault('no rcp firmware', null)(p);
      await noRadioFirmware(p);
    },
    open: (p) =>
      expect(
        section(p, 'radio').getByText('has no valid firmware', { exact: false }),
      ).toBeVisible(),
    target: () => 'page',
  },
  {
    file: 'security.png',
    route: '/ui/security',
    stub: loginOn,
    open: (p) => expect(main(p).getByText('Backup script')).toBeVisible(),
    target: () => 'page',
  },
  {
    file: 'network.png',
    route: '/ui/thread/network',
    open: (p) => expect(section(p, 'addresses').getByText('slaac')).toBeVisible(),
    target: () => 'page',
  },
  {
    file: 'leader.png',
    route: '/ui/thread/network',
    stub: leaderWeight,
    open: (p) =>
      expect(
        section(p, 'leader').getByRole('button', { name: 'Become leader', exact: true }),
      ).toBeEnabled(),
    target: (p) => section(p, 'leader'),
  },
  {
    file: 'leader-confirm.png',
    route: '/ui/thread/network',
    stub: leaderWeight,
    open: async (p) => {
      await section(p, 'leader')
        .getByRole('button', { name: 'Become leader', exact: true })
        .click();
      await expect(p.getByRole('dialog', { name: 'Become leader?' })).toBeVisible();
    },
    target: (p) => p.getByRole('dialog', { name: 'Become leader?' }),
  },
  {
    file: 'topology.png',
    route: '/ui/thread/topology',
    stub: stubTopology,
    open: loadTopology,
    target: (p) =>
      main(p).locator('section', { has: p.getByRole('group', { name: 'Network map' }) }),
  },
  {
    file: 'topology-ban.png',
    route: '/ui/thread/topology',
    stub: stubTopology,
    open: async (p) => {
      await loadTopology(p);
      await main(p)
        .getByRole('region', { name: 'Devices' })
        .getByRole('button', { name: /^Unknown 0xa000(,|$)/ })
        .click();
      await expect(
        p
          .getByRole('dialog', { name: 'Unknown 0xa000' })
          .getByRole('button', { name: 'Ban as router' }),
      ).toBeVisible();
    },
    target: (p) => p.getByRole('dialog', { name: 'Unknown 0xa000' }),
  },
  {
    file: 'router-bans.png',
    route: '/ui/thread/tools',
    stub: leader,
    open: (p) =>
      expect(
        section(p, 'router-bans').getByText('Devices this board refuses as routers'),
      ).toBeVisible(),
    target: (p) => section(p, 'router-bans'),
  },
  {
    file: 'console.png',
    route: '/ui/thread/console',
    stub: consoleSession,
    open: async (p) => {
      await expect(main(p).getByTestId('console-pill')).toHaveText('Connected');
      await run(p, 'state', 1);
      await run(p, 'router table', 2);
    },
    target: () => 'page',
  },
  {
    file: 'routing.png',
    route: '/ui/thread/routing',
    open: (p) =>
      expect(
        main(p).getByRole('region', { name: 'How your router reaches the mesh' }),
      ).toBeVisible(),
    target: () => 'page',
  },
  {
    file: 'radios.png',
    route: '/ui/radios',
    stub: donglePlugged,
    open: (p) => expect(main(p).getByRole('row', { name: /USB2.0-Serial/ })).toBeVisible(),
    target: () => 'page',
  },
  {
    file: 'radios-configure.png',
    route: '/ui/radios',
    stub: donglePlugged,
    open: async (p) => {
      await main(p)
        .getByRole('row', { name: /USB2.0-Serial/ })
        .getByRole('button', { name: 'Configure' })
        .click();
      await expect(p.getByRole('dialog', { name: 'USB2.0-Serial' })).toBeVisible();
    },
    target: (p) => p.getByRole('dialog', { name: 'USB2.0-Serial' }),
  },
  {
    file: 'radios-move.png',
    route: '/ui/radios',
    stub: donglePlugged,
    open: async (p) => {
      await main(p)
        .getByRole('row', { name: /USB2.0-Serial/ })
        .getByRole('button', { name: 'Configure' })
        .click();
      const dialog = p.getByRole('dialog', { name: 'USB2.0-Serial' });
      await dialog.getByRole('radio', { name: /Thread border router/ }).click();
      await expect(dialog.getByRole('button', { name: 'Move Thread here' })).toBeVisible();
    },
    target: (p) => p.getByRole('dialog', { name: 'USB2.0-Serial' }),
  },
  {
    file: 'capture.png',
    route: '/ui/capture',
    open: (p) => heading(p, 'Packet capture'),
    target: () => 'page',
  },
  {
    file: 'capture-running.png',
    route: '/ui/capture',
    stub: captureRunning,
    open: (p) => expect(main(p).getByText('1342', { exact: true })).toBeVisible(),
    target: () => 'page',
  },
  {
    file: 'capture-live.png',
    route: '/ui/capture',
    stub: captureLive,
    streams: true,
    open: openFrame,
    target: () => 'page',
  },
  {
    file: 'capture-phone.png',
    route: '/ui/capture',
    size: 'phoneTouch',
    stub: captureLive,
    streams: true,
    open: startCapture,
    target: () => 'viewport',
  },
  {
    file: 'ethernet.png',
    route: '/ui/ethernet',
    open: (p) => expect(section(p, 'networks').getByText('Link up')).toBeVisible(),
    target: (p) => section(p, 'networks'),
  },
  {
    file: 'ethernet-edit.png',
    route: '/ui/ethernet',
    open: async (p) => {
      await expect(section(p, 'networks').getByText('Link up')).toBeVisible();
      await editIssue83(p);
    },
    target: (p) => section(p, 'networks'),
  },
  {
    file: 'ethernet-review.png',
    route: '/ui/ethernet',
    open: async (p) => {
      await expect(section(p, 'networks').getByText('Link up')).toBeVisible();
      await editIssue83(p);
      await section(p, 'networks').getByRole('button', { name: 'Review changes' }).click();
      const review = section(p, 'networks').getByRole('region', { name: 'Review and apply' });
      await review.getByRole('checkbox').check();
      await expect(review.getByRole('button', { name: 'Apply and reboot' })).toBeEnabled();
    },
    target: (p) => section(p, 'networks').getByRole('region', { name: 'Review and apply' }),
  },
  {
    file: 'ethernet-trial.png',
    route: '/ui/ethernet',
    stub: issue83OnTrial,
    open: (p) =>
      expect(p.getByRole('region', { name: 'Network settings trial' })).toContainText('4:08'),
    target: (p) => ({ downTo: section(p, 'networks') }),
  },
  {
    file: 'ethernet-trel.png',
    route: '/ui/ethernet',
    stub: trelPeer,
    open: (p) => expect(section(p, 'trel').getByText('5a3c19d27e4b0ee6')).toBeVisible(),
    target: (p) => section(p, 'trel'),
  },
  {
    file: 'ethernet-mdns.png',
    route: '/ui/ethernet',
    open: (p) => expect(section(p, 'mdns').getByText('Announced')).toBeVisible(),
    target: (p) => section(p, 'mdns'),
  },
  {
    file: 'ethernet-mdns-conflict.png',
    route: '/ui/ethernet',
    stub: mdnsConflict,
    open: (p) =>
      expect(
        section(p, 'mdns').getByText('esp-otbr-a1b2c3-2', { exact: false }).first(),
      ).toBeVisible(),
    target: (p) => section(p, 'mdns'),
  },
  {
    file: 'ethernet-hostname.png',
    route: '/ui/ethernet',
    open: (p) => expect(section(p, 'hostname').getByText('DHCP client name')).toBeVisible(),
    target: (p) => section(p, 'hostname'),
  },
  {
    file: 'ethernet-time.png',
    route: '/ui/ethernet',
    open: (p) => expect(section(p, 'time').getByText('Synced', { exact: true })).toBeVisible(),
    target: (p) => section(p, 'time'),
  },
  {
    file: 'overview-phone.png',
    route: '/ui/',
    stub: scanned,
    size: 'phone',
    open: (p) => expect(main(p).getByText('192.168.1.50')).toBeVisible(),
    target: () => 'page',
  },
  {
    file: 'menu-phone.png',
    route: '/ui/',
    stub: scanned,
    size: 'phoneTall',
    open: async (p) => {
      await expect(main(p).getByText('192.168.1.50')).toBeVisible();
      await p.getByRole('button', { name: 'Search pages' }).click();
      await expect(p.getByRole('listbox', { name: 'Pages' }).getByRole('option')).toHaveCount(16);
    },
    target: (p) => p.getByRole('listbox', { name: 'Pages' }).locator('xpath=ancestor::dialog'),
  },
  {
    file: 'overview-dark.png',
    route: '/ui/',
    stub: scanned,
    theme: 'dark',
    open: (p) => expect(main(p).getByText('Shown as')).toBeVisible(),
    target: () => 'page',
  },
  {
    file: 'home/dashboard.webp',
    route: '/ui/',
    stub: scanned,
    size: 'home',
    open: (p) => expect(main(p).getByText('Shown as')).toBeVisible(),
    target: () => 'viewport',
  },
  {
    file: 'home/capture.webp',
    route: '/ui/capture',
    size: 'home',
    stub: captureLive,
    streams: true,
    open: openFrame,
    target: () => 'viewport',
  },
  {
    file: 'home/topology.webp',
    route: '/ui/thread/topology',
    size: 'home',
    stub: stubTopology,
    open: loadTopology,
    target: () => 'viewport',
  },
  {
    file: 'home/diagnostics.webp',
    route: '/ui/board',
    size: 'home',
    open: (p) => expect(main(p).getByRole('region', { name: 'Board status' })).toBeVisible(),
    target: () => 'viewport',
  },
  {
    file: 'home/ethernet.webp',
    route: '/ui/ethernet',
    size: 'home',
    open: (p) => expect(section(p, 'networks').getByText('Link up')).toBeVisible(),
    target: () => 'viewport',
  },
];

if (ONLY && !SHOTS.some((s) => s.file === ONLY))
  throw new Error(`No documentation image ${ONLY}; known: ${SHOTS.map((s) => s.file).join(', ')}`);

/** Every random number of the page from a fixed seed, so the Form section's suggested values stay the same. */
function seedRandom(): void {
  let seed = 0x2f6e2b1;
  const next = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed;
  };
  Math.random = () => next() / 0x80000000;
  crypto.getRandomValues = <T extends ArrayBufferView | null>(array: T): T => {
    if (array) {
      const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
      for (let i = 0; i < bytes.length; i++) bytes[i] = next() & 0xff;
    }
    return array;
  };
}

/** A PNG made into WebP by the page's own encoder. */
async function toWebp(page: Page, png: Buffer): Promise<Buffer> {
  const url = await page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    canvas.getContext('2d')?.drawImage(img, 0, 0);
    return canvas.toDataURL('image/webp', 0.85);
  }, png.toString('base64'));
  return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
}

test.use({
  baseURL: `http://${BOARD}`,
  launchOptions: { args: [`--host-resolver-rules=MAP ${BOARD}:80 127.0.0.1:${PREVIEW_PORT}`] },
});

for (const shot of SHOTS.filter((s) => !ONLY || s.file === ONLY)) {
  test.describe(shot.file, () => {
    test.use({
      ...SIZES[shot.size ?? 'wide'],
      colorScheme: shot.theme ?? 'light',
      locale: 'en-US',
      timezoneId: 'UTC',
    });

    test(shot.file, async ({ page }) => {
      await page.addInitScript(seedRandom);
      await page.clock.install({ time: NOW_MS });
      if (shot.stub) await shot.stub(page);
      await page.goto(shot.route);
      await shot.open(page);
      if (!shot.streams) await page.waitForLoadState('networkidle');
      await page.evaluate(() => document.fonts.ready);
      // From here no timer runs: countdowns and "ago" texts stay as they are.
      await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 100);

      const target = shot.target(page);
      const options = { animations: 'disabled', caret: 'hide', scale: 'device' } as const;
      let png: Buffer;
      if (target === 'page') png = await page.screenshot({ ...options, fullPage: true });
      else if (target === 'viewport') png = await page.screenshot(options);
      else if ('downTo' in target) {
        const bottom = await target.downTo.evaluate(
          (el) => el.getBoundingClientRect().bottom + window.scrollY,
        );
        const width = await page.evaluate(() => document.documentElement.scrollWidth);
        png = await page.screenshot({
          ...options,
          fullPage: true,
          clip: { x: 0, y: 0, width, height: Math.ceil(bottom + MARGIN) },
        });
      } else {
        // The section or dialog with a margin of what is around it, in page coordinates.
        const box = await target.evaluate((el) => {
          const r = el.getBoundingClientRect();
          return {
            x: r.x + window.scrollX,
            y: r.y + window.scrollY,
            width: r.width,
            height: r.height,
          };
        });
        const width = await page.evaluate(() => document.documentElement.scrollWidth);
        const x = Math.max(0, Math.floor(box.x - MARGIN));
        const y = Math.max(0, Math.floor(box.y - MARGIN));
        png = await page.screenshot({
          ...options,
          fullPage: true,
          clip: {
            x,
            y,
            width: Math.min(width, Math.ceil(box.x + box.width + MARGIN)) - x,
            height: Math.ceil(box.y + box.height + MARGIN) - y,
          },
        });
      }
      const out = join(DIR, shot.file);
      await writeFile(out, shot.file.endsWith('.webp') ? await toWebp(page, png) : png);
    });
  });
}
