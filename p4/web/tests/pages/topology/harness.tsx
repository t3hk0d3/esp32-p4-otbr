// The Topology page's test harness: a fake board behind `fetch`, a fake localStorage that can throw, opening the page
// and moving the fake clock. Used by the state, page, map, table and dialog tests.
//
// Usage: `startHarness()` in beforeEach (fake timers at NOW, a board on a Thread network, fresh page state, a working
// empty storage, a fake board with its default answers), `stopHarness()` in afterEach.

import { act, cleanup, render } from '@testing-library/preact';
import { vi } from 'vitest';
import type { DeviceStatus, ThreadIdentity, TopologyResult } from '../../../src/api/types';
import { resetBans } from '../../../src/pages/router_bans/bans_state';
import { LAST_KEY } from '../../../src/pages/topology/scan_logic';
import { TopologyPage } from '../../../src/pages/topology/topology_page';
import { resetTopology } from '../../../src/pages/topology/topology_state';
import { status } from '../../../src/state/board';

/** The fake clock's start: 12 Dec 2026, 10:19 local time. */
export const NOW = new Date(2026, 11, 12, 10, 19).getTime();
/** 38 minutes before NOW (09:41): the saved result's time in the old page's tests. */
export const AT_9_41 = new Date(2026, 11, 12, 9, 41).getTime();

const THREAD: ThreadIdentity = {
  role: 'leader',
  network_name: 'MyHome',
  channel: 26,
  pan_id: '0x1234',
  ext_pan_id: 'aa',
};
/** A border router on a Thread network: the gate is open. */
export const ON_NETWORK: DeviceStatus = {
  mode: 'BR_RUNNING',
  app: { version: '0.8.0', slot: 0 },
  zigbee_channel: null,
  otbr_channel: 'builtin-c6',
  fault_reason: null,
  thread: THREAD,
};
/** A border router that is on no Thread network: the gate at level `network` is shut. */
export const DETACHED: DeviceStatus = { ...ON_NETWORK, thread: { ...THREAD, role: 'detached' } };

/* ---- the fake board ---- */

/**
 * One answer of the fake board: a status with a JSON body (`delayMs`: it arrives that much later on the fake clock;
 * keep it under the 5 s request timeout), or 'drop': the request fails at once, without an answer.
 */
export type Answer = { status: number; body?: unknown; delayMs?: number } | 'drop';

/** A request as `METHOD /path`, e.g. `GET /device/topology`. */
export type Route = string;

export interface FakeBoard {
  /** Answers for the next requests of `route`, in order; when they run out the route answers its default. */
  queue(route: Route, ...answers: Answer[]): void;
  /** Sets the answer `route` gives whenever its queue is empty. */
  answer(route: Route, answer: Answer): void;
  /** How many requests `route` got so far. */
  count(route: Route): number;
  /** Every request so far as `METHOD /path`, in order. */
  log: Route[];
}

/** The router ban list when nobody banned anything: in force, nothing listed. */
export const EMPTY_BANS = { active: true, capacity: 16, bans: [] };

/** The answers of a fake board that nobody changed; GET /device/status answers the board store's current status. */
function defaults(): Map<Route, () => Answer> {
  return new Map<Route, () => Answer>([
    ['GET /device/topology', () => ({ status: 200, body: { state: 'idle' } })],
    ['POST /device/topology', () => ({ status: 202, body: { state: 'running', progress: {} } })],
    ['GET /device/names', () => ({ status: 200, body: { hostname: '' } })],
    ['GET /device/thread/router_bans', () => ({ status: 200, body: EMPTY_BANS })],
    ['GET /device/status', () => ({ status: 200, body: status.value })],
    [
      'POST /ping',
      () => ({
        status: 200,
        body: {
          error: 0,
          message: 'OK',
          result: {
            replies: [],
            statistics: {
              sent: 4,
              received: 0,
              loss_percent: 100,
              rtt_min: 0,
              rtt_avg: 0,
              rtt_max: 0,
            },
          },
        },
      }),
    ],
  ]);
}

/** Replaces `fetch` with a fake board (the default answers above; any other route is a 404). */
export function fakeBoard(): FakeBoard {
  const fallback = defaults();
  const queues = new Map<Route, Answer[]>();
  const log: Route[] = [];
  const respond = (answer: Answer): Promise<Response> => {
    if (answer === 'drop') return Promise.reject(new TypeError('Failed to fetch'));
    const response = () =>
      new Response(answer.body === undefined ? '' : JSON.stringify(answer.body), {
        status: answer.status,
      });
    if (!answer.delayMs) return Promise.resolve(response());
    return new Promise((resolve) => setTimeout(() => resolve(response()), answer.delayMs));
  };
  vi.stubGlobal(
    'fetch',
    vi.fn((path: string, init?: RequestInit) => {
      const route = `${init?.method ?? 'GET'} ${path}`;
      log.push(route);
      const next = queues.get(route)?.shift() ?? fallback.get(route)?.();
      return respond(next ?? { status: 404, body: { error: 'not_found' } });
    }),
  );
  return {
    queue: (route, ...answers) => queues.set(route, [...(queues.get(route) ?? []), ...answers]),
    answer: (route, answer) => fallback.set(route, () => answer),
    count: (route) => log.filter((r) => r === route).length,
    log,
  };
}

/** A scan state as the board sends it: `{status: 200, body}`. */
export const scan = (body: Record<string, unknown>): Answer => ({ status: 200, body });

/* ---- the fake localStorage ---- */

/**
 * `works`: a plain storage. `throws`: every call throws (storage off). `full`: everything works but saving a result
 * (`topology:last`) throws, as a full storage does.
 */
export type StorageMode = 'works' | 'throws' | 'full';

export interface FakeStorage extends Storage {
  /** What the storage holds, by key. */
  items: Map<string, string>;
}

/** Installs a fake localStorage holding `items`, and returns it. */
export function installStorage(
  items: Record<string, string> = {},
  mode: StorageMode = 'works',
): FakeStorage {
  const map = new Map(Object.entries(items));
  const guard = () => {
    if (mode === 'throws') throw new DOMException('The operation is insecure.', 'SecurityError');
  };
  const store: FakeStorage = {
    items: map,
    get length() {
      guard();
      return map.size;
    },
    key: (i) => {
      guard();
      return [...map.keys()][i] ?? null;
    },
    getItem: (key) => {
      guard();
      return map.get(key) ?? null;
    },
    setItem: (key, value) => {
      guard();
      if (mode === 'full' && key === LAST_KEY)
        throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      map.set(key, String(value));
    },
    removeItem: (key) => {
      guard();
      map.delete(key);
    },
    clear: () => {
      guard();
      map.clear();
    },
  };
  vi.stubGlobal('localStorage', store);
  return store;
}

/** The text of `topology:last` for `result` saved at `savedAt`. */
export const savedJson = (result: unknown, savedAt: number): string =>
  JSON.stringify({ saved_at: savedAt, result });

/** A storage holding `result` as the last result, saved at 09:41. */
export const storageWith = (result: TopologyResult, savedAt = AT_9_41): FakeStorage =>
  installStorage({ [LAST_KEY]: savedJson(result, savedAt) });

/* ---- the clock and the page ---- */

/** Runs the fake clock `ms` forward, with every answer and render it brings. */
export async function advance(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/** Renders the Topology page and lets the answers of its first requests arrive. */
export async function openTopology(): Promise<ReturnType<typeof render>> {
  const view = render(<TopologyPage />);
  await advance();
  return view;
}

/** Fake timers at NOW, a visible tab, a board on a Thread network, fresh page state, an empty storage, a fake board. */
export function startHarness(): FakeBoard {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  status.value = ON_NETWORK;
  resetTopology();
  resetBans();
  installStorage();
  return fakeBoard();
}

/** Unmounts what was rendered, stops the poll and gives back the real timers and globals. */
export function stopHarness(): void {
  act(() => cleanup());
  resetTopology();
  resetBans();
  status.value = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
}
