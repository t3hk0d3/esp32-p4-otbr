// The scan's browser storage, states and texts (B 1.3, B 2.1 to 2.3, B 4.9, B 4.10): pure. The clock and the storage
// object are passed in; nothing here throws, whatever the storage or the board hands over.

import type { DeviceTopology, TopologyProgress, TopologyResult } from '../../api/types';
import { counts, devices } from './model';

/** The old page's keys, so a saved result and the nicknames carry over. */
export const LAST_KEY = 'topology:last';
export const NAMES_KEY = 'topology:names';
export const PROBE_KEY = 'topology:probe';

/** A `done` that is the POST's own reply is live only when at most this old. */
export const FRESH_AGE_S = 5;
/** The wait between the answer to one scan poll and the next GET. */
export const POLL_MS = 1000;
/** Failed polls in a row before the page gives up. */
export const POLL_GIVE_UP = 5;
/** The timeout of every request to /device/topology. */
export const REQUEST_MS = 5000;

export type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
export type Stored = { savedAt: number; result: TopologyResult };
export type Followed =
  | { kind: 'running' }
  | { kind: 'done'; stored: Stored; live: boolean }
  | { kind: 'start'; note: string };

export const INTERRUPTED_TEXT = 'The scan was interrupted (the board restarted). Load again.';
export const UNREADABLE_TEXT = "The board's scan result could not be read. Load again.";
export const GAVE_UP_TEXT = "The board stopped answering. Load again when it's back.";
const NO_SAVED_TEXT = 'No saved result in this browser yet.';

const FAILED_TEXT: Record<string, string> = {
  busy: 'Another mesh scan is running, try again in a few seconds',
  stopped: 'The scan stopped: the Thread network went down',
  no_memory: 'The board ran out of memory for the scan',
};

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/* ---- browser storage ---- */

/** Whether the storage can be written: a probe key is set and removed again. */
export function probeStorage(store: Store): boolean {
  try {
    if (!store) return false;
    store.setItem(PROBE_KEY, '1');
    store.removeItem(PROBE_KEY);
    return true;
  } catch {
    return false;
  }
}

/** The top-level check of a result: an object whose `routers` is an array. Deeper damage is the model's to skip. */
export function isResult(value: unknown): value is TopologyResult {
  return isObject(value) && Array.isArray(value.routers);
}

/** The saved result with its time, or null when missing, unreadable or of another shape. */
export function savedResult(store: Store): Stored | null {
  try {
    const raw = store?.getItem(LAST_KEY);
    if (typeof raw !== 'string') return null;
    const value: unknown = JSON.parse(raw);
    if (!isObject(value) || typeof value.saved_at !== 'number' || !isResult(value.result))
      return null;
    return { savedAt: value.saved_at, result: value.result };
  } catch {
    return null;
  }
}

/** Saves the result as `{"saved_at", "result"}`; false when the storage refuses it (missing, off, full). */
export function saveResult(store: Store, result: TopologyResult, atMs: number): boolean {
  try {
    if (!store) return false;
    store.setItem(LAST_KEY, JSON.stringify({ saved_at: atMs, result }));
    return true;
  } catch {
    return false;
  }
}

/** `{ext: nickname}`, only non-empty strings; {} for anything unreadable. Keys are own properties, `__proto__` too. */
export function loadNames(store: Store): Record<string, string> {
  try {
    const raw = store?.getItem(NAMES_KEY);
    if (typeof raw !== 'string') return {};
    const value: unknown = JSON.parse(raw);
    if (!isObject(value)) return {};
    return Object.fromEntries(
      Object.entries(value).filter((entry): entry is [string, string] => {
        return typeof entry[1] === 'string' && entry[1] !== '';
      }),
    );
  } catch {
    return {};
  }
}

/** Stores the trimmed nickname of `ext`; a blank one removes it, the last one removed takes the key with it. */
export function saveName(store: Store, ext: string | null, name: string): boolean {
  try {
    if (!store || typeof ext !== 'string' || ext === '') return false;
    const clean = name.trim();
    const names = Object.entries(loadNames(store)).filter(([key]) => key !== ext);
    if (clean !== '') names.push([ext, clean]);
    if (names.length === 0) store.removeItem(NAMES_KEY);
    else store.setItem(NAMES_KEY, JSON.stringify(Object.fromEntries(names)));
    return true;
  } catch {
    return false;
  }
}

/** The last result: the board's `done` result when strictly newer than the saved one, else the saved one. */
export function pickLast(
  saved: Stored | null,
  board: DeviceTopology | null,
  nowMs: number,
): Stored | null {
  if (board?.state === 'done' && isResult(board.result)) {
    const at = nowMs - (Number(board.age_s) || 0) * 1000;
    if (!saved || at > saved.savedAt) return { savedAt: at, result: board.result };
  }
  return saved;
}

/* ---- scan states ---- */

/**
 * What a scan state means for the page. `fromPost`: the state is the POST's own reply, and only then does the age
 * decide between live and saved. `wasScanning`: the page was following a scan.
 */
export function follow(
  state: DeviceTopology,
  fromPost: boolean,
  wasScanning: boolean,
  nowMs: number,
): Followed {
  switch (state.state) {
    case 'running':
      return { kind: 'running' };
    case 'done': {
      if (!isResult(state.result)) return { kind: 'start', note: '' };
      const age = Number(state.age_s) || 0;
      return {
        kind: 'done',
        stored: { savedAt: nowMs - age * 1000, result: state.result },
        live: !fromPost || age <= FRESH_AGE_S,
      };
    }
    case 'idle':
      return { kind: 'start', note: wasScanning ? INTERRUPTED_TEXT : '' };
    case 'failed':
      return { kind: 'start', note: failedText(state.error) };
    default:
      return { kind: 'start', note: '' };
  }
}

/** The text of a failed scan's `error`. */
export function failedText(error: string | undefined): string {
  const known =
    error !== undefined && Object.hasOwn(FAILED_TEXT, error) ? FAILED_TEXT[error] : undefined;
  return known ?? `The scan failed (${error || 'unknown'})`;
}

/** The note for a refused Load. `error` is ApiResult's code; the client's own `http_<status>` counts as none. */
export function conflictText(status: number, detail: string | null, error: string): string {
  if (detail) {
    if (status === 409 && detail.startsWith('mode '))
      return `The Thread network isn't running (${detail})`;
    if (status === 409 && detail === 'mesh diagnostics are in use')
      return 'Another mesh scan is running, try again in a few seconds';
    return detail;
  }
  if (error && !/^http_\d+$/.test(error)) return error;
  return `Request failed (${status})`;
}

/* ---- texts ---- */

/** `1 router`, `6 routers`. */
export function countOf(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function percentOf(done: number, total: number): number {
  return Math.min(100, Math.round((100 * done) / total));
}

/** The loading view's headline and bar (null: no bar); the first step that has a count wins. */
export function progressView(p: TopologyProgress | undefined): {
  text: string;
  percent: number | null;
} {
  const info = p?.info;
  const infoTotal = info?.total ?? 0;
  if (info && infoTotal > 0) {
    // awake_left and done: newer firmware. Older firmware only has answered, so the wait is guessed from what is left.
    const answered = info.answered ?? 0;
    const sleepy = info.sleepy_waiting ?? 0;
    const newer = typeof info.awake_left === 'number' && typeof info.done === 'number';
    const done = newer ? (info.done ?? 0) : answered;
    const waiting = newer
      ? info.awake_left === 0 && sleepy > 0
      : sleepy > 0 && sleepy >= infoTotal - answered;
    const waitS = info.wait_s ?? 0;
    const upTo = waitS > 0 ? `, up to ${Math.ceil(waitS / 60)} min` : '';
    const text = waiting
      ? `Waiting for ${countOf(sleepy, 'sleepy device')} (they answer when they next wake${upTo})`
      : `Asking devices for details: ${done} of ${infoTotal}`;
    return { text, percent: percentOf(done, infoTotal) };
  }
  const kidsTotal = p?.children?.total ?? 0;
  if (kidsTotal > 0) {
    const queried = p?.children?.queried ?? 0;
    return {
      text: `Asking devices for their addresses: ${queried} of ${kidsTotal}`,
      percent: percentOf(queried, kidsTotal),
    };
  }
  const routers = p?.routers ?? 0;
  if (routers > 0) {
    const queried = p?.queried ?? 0;
    return {
      text: `Asking each router about its children: ${queried} of ${routers}`,
      percent: percentOf(queried, routers),
    };
  }
  return { text: 'Finding routers…', percent: null };
}

/** Whole seconds since the scan started, never negative. */
export function elapsedText(startedMs: number, nowMs: number): string {
  return `Elapsed: ${Math.max(0, Math.floor((nowMs - startedMs) / 1000))} s`;
}

/** Local `HH:MM`. */
export function clockText(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** `just now`, `38 min ago`, `5 h ago`, `2 d ago`: whole minutes, never negative. */
export function agoText(ms: number, nowMs: number): string {
  const min = Math.floor(Math.max(0, nowMs - ms) / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (min < 1440) return `${Math.floor(min / 60)} h ago`;
  return `${Math.floor(min / 1440)} d ago`;
}

/** The pill and the button beside it in the loaded view. */
export function pillView(
  stored: Stored,
  live: boolean,
  nowMs: number,
): { text: string; tone: 'ok' | 'warn'; button: 'Load again' | 'Load fresh' } {
  const at = clockText(stored.savedAt);
  const base = live
    ? `Loaded at ${at}`
    : `Saved result from ${at}, ${agoText(stored.savedAt, nowMs)}`;
  return {
    text: stored.result.partial === true ? `${base}, some routers didn't answer` : base,
    tone: live ? 'ok' : 'warn',
    button: live ? 'Load again' : 'Load fresh',
  };
}

/** The start view's line about the last result; routers include those that didn't answer. */
export function lastLine(stored: Stored | null, nowMs: number): string {
  if (!stored) return NO_SAVED_TEXT;
  const c = counts(devices(stored.result));
  return (
    `Last result: ${clockText(stored.savedAt)} (${agoText(stored.savedAt, nowMs)}), ` +
    `${countOf(c.routers, 'router')} and ${countOf(c.end, 'end device')}`
  );
}
