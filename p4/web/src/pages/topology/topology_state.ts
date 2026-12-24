import { computed, type ReadonlySignal, signal } from '@preact/signals';
import { type ApiResult, request } from '../../api/client';
import { guiRequest, threadErrorMessage } from '../../api/thread';
import type { DeviceTopology, PingResult, TopologyProgress } from '../../api/types';
import { monotonicMs, wallMs } from '../../lib/clock';
import { errorMessage } from '../../lib/errors';
import { readNicknames } from '../../lib/nicknames';
import { refreshStatus, status } from '../../state/board';
import { whenUnlocked } from '../../state/lock';
import { nextDelay } from '../../state/poller';
import { threadGate } from '../../state/thread_gate';
import {
  canRename,
  PING_COUNT,
  PING_NO_ANSWER,
  PING_SIZE,
  PING_TIMEOUT_MS,
  pingSummary,
} from './dialog_logic';
import { layout, type MapLayout } from './layout';
import { ALL_LIT, type LitView, litId, litView } from './map_logic';
import { boardName, buildModel, type Filter, type Model, mapLabels } from './names';
import {
  conflictText,
  elapsedText,
  follow,
  GAVE_UP_TEXT,
  POLL_GIVE_UP,
  POLL_MS,
  pickLast,
  probeStorage,
  REQUEST_MS,
  type Store,
  type Stored,
  savedResult,
  saveName,
  saveResult,
  UNREADABLE_TEXT,
} from './scan_logic';

// The Topology page's state and actions (B 1.3, decisions 3 to 5). Module state: leaving the page keeps the shown
// result, the filter, the search text and the selection; the scan poll stops and is joined again on return. One poll
// timer at most, no request after the page is left, and the only POST is the one a Load button asks for.

export type View = 'none' | 'start' | 'loading' | 'loaded';

export const topologyState = {
  /** 'none' until the first scan state (or its failure) arrived. */
  view: signal<View>('none'),
  /** The start view's error line; '' for none. */
  note: signal(''),
  /** The last result: saved in this browser, or the board's newer one. */
  last: signal<Stored | null>(null),
  /**
   * The result on screen; `live` for a fresh scan, else it shows as a saved result. `visit` is the page visit in
   * which its scan ended (see `currentVisit`); null for a scan that ended while the page was away.
   */
  shown: signal<{ stored: Stored; live: boolean; visit: number | null } | null>(null),
  progress: signal<TopologyProgress | undefined>(undefined),
  /** `Elapsed: N s`, worked out again on every poll answer and failure. */
  elapsed: signal(''),
  /** Nicknames by ext address. */
  names: signal<Record<string, string>>({}),
  /** False when the browser storage cannot be written. */
  storageOk: signal(true),
  /** This board's host name from /device/names; null until known. */
  boardName: signal<string | null>(null),
  filter: signal<Filter>('all'),
  query: signal(''),
  /** The device of the dialog (open or last opened). */
  selected: signal<string | null>(null),
  dialogOpen: signal(false),
  /** The device that stays lit on the map after its dialog closed. */
  kept: signal<string | null>(null),
  /** The map node under a mouse pointer (never a touch or pen pointer). */
  hover: signal<string | null>(null),
  /** The map node that has keyboard focus that arrived by Tab (decision 10). */
  focused: signal<string | null>(null),
};

const s = topologyState;

/** The ping output of the dialog: the address, its lines, and whether it waits or failed. */
export type PingView = { address: string; lines: string[]; busy: boolean; error: boolean };

export const PINGING_TEXT = 'Pinging…';

/** What the device dialog shows besides the device: reset when another device opens, or the closed dialog opens. */
export const dialog = {
  showInternal: signal(false),
  rawOpen: signal(false),
  renaming: signal(false),
  ping: signal<PingView | null>(null),
};

/** Counts pings, device switches and closes: an answer to an older ping is dropped. */
let pingSeq = 0;
/** "Show on map" asked for the map step; the dialog does it once its close has given focus back. */
let mapScrollAsked = false;

function clearPing(): void {
  pingSeq += 1;
  dialog.ping.value = null;
}

/** The model of the shown result: built again only when the result, a nickname or the board's name changes. */
export const model: ReadonlySignal<Model | null> = computed(() => {
  const shown = s.shown.value;
  return shown ? buildModel(shown.stored.result, s.names.value, s.boardName.value) : null;
});

/** The map of the model; never worked out again for a filter, a search, a selection or hover. */
export const mapLayout: ReadonlySignal<MapLayout | null> = computed(() => {
  const m = model.value;
  return m ? layout(m.devices, m.links, mapLabels(m)) : null;
});

/** What the map lights: hover over focus over the kept device (decision 10); everything without a model. */
export const lit: ReadonlySignal<LitView> = computed(() => {
  const m = model.value;
  return m ? litView(litId(s.hover.value, s.focused.value, s.kept.value), m) : ALL_LIT;
});

/** A scan is followed: set by Load and by joining, cleared when the scan ends. It survives leaving the page. */
let scanning = false;
let failures = 0;
let startedMs = 0;
let pollTimer: ReturnType<typeof setTimeout> | undefined;
/** Counts page visits: an answer to a request of an earlier visit is dropped. */
let visit = 0;
/** The count of page visits now; a result shown with another count was shown before the page was left or reopened. */
export function currentVisit(): number {
  return visit;
}
/** The next poll is the first one after the page came back to a scan it was following. */
let rejoined = false;
/** Between openPage and leavePage: a second openPage then changes nothing (it would start a second poll). */
let pageOpen = false;

function stopPoll(): void {
  if (pollTimer !== undefined) clearTimeout(pollTimer);
  pollTimer = undefined;
}

/** The browser storage, or null when there is none or reading it throws. */
function store(): Store {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** The stored result when it can become a model (the damaged-result rule), else null. */
function usable(stored: Stored | null): Stored | null {
  return stored && buildModel(stored.result, {}, null) ? stored : null;
}

/** A scan state as the board sent it, or null for a body that is no object. */
function stateOf(r: ApiResult<DeviceTopology>): DeviceTopology | null {
  return r.ok && r.data !== null && typeof r.data === 'object' && !Array.isArray(r.data)
    ? r.data
    : null;
}

const getState = () =>
  request<DeviceTopology>('GET', '/device/topology', { timeoutMs: REQUEST_MS });

/** Back to the state before the first visit; for tests. */
export function resetTopology(): void {
  pageOpen = false;
  rejoined = false;
  stopPoll();
  visit += 1;
  scanning = false;
  failures = 0;
  startedMs = 0;
  s.view.value = 'none';
  s.note.value = '';
  s.last.value = null;
  s.shown.value = null;
  s.progress.value = undefined;
  s.elapsed.value = '';
  s.names.value = {};
  s.storageOk.value = true;
  s.boardName.value = null;
  s.filter.value = 'all';
  s.query.value = '';
  s.selected.value = null;
  s.dialogOpen.value = false;
  s.kept.value = null;
  s.hover.value = null;
  s.focused.value = null;
  resetDialog();
  mapScrollAsked = false;
}

function resetDialog(): void {
  dialog.showInternal.value = false;
  dialog.rawOpen.value = false;
  dialog.renaming.value = false;
  clearPing();
}

/** Closes the dialog as closeDevice() does and forgets the hover: the map is gone or shows another result. */
function dropDialog(): void {
  closeDevice();
  s.hover.value = null;
}

/** Sets the view; leaving `loaded` (no map any more) closes the dialog. */
function setView(view: View): void {
  if (s.view.value === 'loaded' && view !== 'loaded') dropDialog();
  s.view.value = view;
}

function toStart(note: string): void {
  scanning = false;
  stopPoll();
  setView('start');
  s.note.value = note;
}

/** Shows a result; a selected or kept device that is not in it is forgotten, and so are hover and focus lighting. */
function show(stored: Stored, live: boolean, endedIn: number | null = visit): void {
  s.hover.value = null;
  s.focused.value = null;
  s.shown.value = { stored, live, visit: endedIn };
  setView('loaded');
  const byId = model.value?.byId;
  if (s.selected.value !== null && !byId?.has(s.selected.value)) {
    s.selected.value = null;
    s.dialogOpen.value = false;
  }
  if (s.kept.value !== null && !byId?.has(s.kept.value)) s.kept.value = null;
}

function schedule(ms: number): void {
  stopPoll();
  pollTimer = setTimeout(() => void poll(), ms);
}

/** Acts on a scan state. `fromPost`: it is the POST's own reply. */
function followState(state: DeviceTopology, fromPost: boolean, unseen = false): void {
  const f = follow(state, fromPost, scanning, wallMs());
  if (f.kind === 'running') {
    s.progress.value = state.progress;
    s.elapsed.value = elapsedText(startedMs, monotonicMs());
    setView('loading');
    schedule(POLL_MS);
    return;
  }
  if (f.kind === 'start') {
    toStart(f.note);
    return;
  }
  // A result that cannot become a model is no result: the saved one stays (the damaged-result rule).
  if (!usable(f.stored)) {
    toStart(UNREADABLE_TEXT);
    return;
  }
  scanning = false;
  stopPoll();
  s.last.value = f.stored;
  saveResult(store(), f.stored.result, f.stored.savedAt);
  show(f.stored, f.live, unseen ? null : visit);
}

async function poll(): Promise<void> {
  pollTimer = undefined;
  const mine = visit;
  const unseen = rejoined;
  rejoined = false;
  // A login is needed: the scan goes on without the page, which asks again at once after the login.
  await whenUnlocked();
  if (mine !== visit || !scanning) return;
  const r = await getState();
  if (mine !== visit || !scanning) return;
  s.elapsed.value = elapsedText(startedMs, monotonicMs());
  const state = stateOf(r);
  if (state) {
    failures = 0;
    followState(state, false, unseen);
    return;
  }
  // A 401 is an answer: the login ended, and the lock follows.
  if (r.ok || r.status !== 401) failures += 1;
  if (failures >= POLL_GIVE_UP) toStart(GAVE_UP_TEXT);
  else schedule(nextDelay(POLL_MS, failures));
}

/** Follows a scan that runs on the board: the page did not start it (another tab, or before leaving the page). */
function join(): void {
  scanning = true;
  failures = 0;
}

async function readNames(mine: number): Promise<void> {
  const r = await request<unknown>('GET', '/device/names', { timeoutMs: REQUEST_MS });
  if (mine === visit && r.ok) s.boardName.value = boardName(r.data);
}

/**
 * Opens the page. The first visit reads the storage, the board's name and the scan state once; a later visit reads
 * the scan state once and joins a running scan, keeping what is on screen. Never POSTs.
 */
export async function openPage(): Promise<void> {
  if (pageOpen) return;
  pageOpen = true;
  rejoined = false;
  stopPoll();
  visit += 1;
  const mine = visit;
  if (s.view.value !== 'none') {
    if (scanning) {
      // The scan followed before leaving: the next answer tells how it went while the page was away.
      failures = 0;
      // A `done` this first answer brings ended while the page was away.
      rejoined = true;
      await poll();
      return;
    }
    const state = stateOf(await getState());
    // A Load pressed while this GET was on its way follows the scan already.
    if (mine !== visit || !state || scanning) return;
    s.last.value = pickLast(s.last.value, usableBoard(state), wallMs());
    if (state.state === 'running') {
      join();
      startedMs = monotonicMs();
      followState(state, false);
    }
    return;
  }
  const local = store();
  s.storageOk.value = probeStorage(local);
  s.names.value = readNicknames(local);
  const saved = usable(savedResult(local));
  const names = readNames(mine);
  const state = stateOf(await getState());
  if (mine === visit) {
    s.last.value = pickLast(saved, state && usableBoard(state), wallMs());
    if (state?.state === 'running') {
      join();
      startedMs = monotonicMs();
      followState(state, false);
    } else {
      toStart('');
    }
  }
  await names;
}

/** The board's state for pickLast: a `done` result that cannot become a model does not count. */
function usableBoard(state: DeviceTopology): DeviceTopology | null {
  if (state.state !== 'done' || !state.result) return state;
  return buildModel(state.result, {}, null) ? state : null;
}

/** Leaves the page: the poll stops, answers still on their way are dropped, an open dialog closes. */
export function leavePage(): void {
  pageOpen = false;
  rejoined = false;
  stopPoll();
  visit += 1;
  // The map goes away without a pointerleave or a blur: nothing may stay lit by them on return.
  dropDialog();
}

/** Starts a scan (the Load buttons). Ignored while a scan is followed and while Thread cannot scan. */
export async function load(): Promise<void> {
  if (scanning || threadGate(status.value, 'network')) return;
  join();
  startedMs = monotonicMs();
  s.progress.value = undefined;
  s.elapsed.value = elapsedText(startedMs, startedMs);
  s.note.value = '';
  setView('loading');
  const mine = visit;
  const r = await request<DeviceTopology>('POST', '/device/topology', { timeoutMs: REQUEST_MS });
  if (mine !== visit) return;
  const state = stateOf(r);
  if (state) {
    followState(state, true);
    return;
  }
  if (r.ok) {
    toStart('');
    return;
  }
  if (r.status === 503) {
    toStart('');
    await refreshStatus();
    if (mine !== visit) return;
    // The gate line explains a Thread network that is not there; the note would say it twice.
    if (!threadGate(status.value, 'network')) s.note.value = conflictText(503, r.detail, r.error);
    return;
  }
  toStart(
    r.status === 0 || r.status === 401 || r.error === 'bad_json'
      ? errorMessage(r)
      : conflictText(r.status, r.detail, r.error),
  );
}

/** Shows the last result as a saved one, without a request. */
export function showLast(): void {
  const last = s.last.value;
  if (last) show(last, false);
}

export function setFilter(f: Filter): void {
  s.filter.value = f;
}

export function setQuery(text: string): void {
  s.query.value = text;
}

/** Opens the dialog of a device of the shown result; it stays lit on the map after the dialog closes. */
export function openDevice(id: string): void {
  if (!model.value?.byId.has(id)) return;
  // Another device, or the closed dialog: it starts plain (B 5, "Open a device").
  if (!s.dialogOpen.value || s.selected.value !== id) resetDialog();
  mapScrollAsked = false;
  // The dialog's device is lit, not a node the pointer was on (it may sit behind the backdrop).
  s.hover.value = null;
  s.selected.value = id;
  s.dialogOpen.value = true;
  s.kept.value = id;
}

/** Closes the dialog; the device it showed stays lit, and the focus lighting goes (decision 10). */
export function closeDevice(): void {
  s.dialogOpen.value = false;
  s.focused.value = null;
  dialog.renaming.value = false;
  clearPing();
}

/** The device of the dialog, when it is in the shown result. */
function selectedDevice() {
  const id = s.selected.value;
  return id === null ? undefined : model.value?.byId.get(id);
}

/** Opens the rename form; a device without an ext address cannot get a nickname. */
export function startRename(): void {
  const d = selectedDevice();
  if (d && canRename(d)) dialog.renaming.value = true;
}

/**
 * Saves the trimmed text as the nickname of the dialog's device (empty removes it) and closes the form. The page keeps
 * it for its life when the storage refuses it.
 */
export function saveRename(text: string): void {
  const ext = selectedDevice()?.ext;
  if (!ext) return;
  const name = text.trim();
  saveName(store(), ext, name);
  // Built as entries, so a key such as "__proto__" stays an own property.
  const entries = Object.entries(s.names.value).filter(([k]) => k !== ext);
  if (name) entries.push([ext, name]);
  s.names.value = Object.fromEntries(entries);
  dialog.renaming.value = false;
}

export function toggleInternal(): void {
  dialog.showInternal.value = !dialog.showInternal.value;
}

export function toggleRaw(): void {
  dialog.rawOpen.value = !dialog.rawOpen.value;
}

/** Pings `address` from the board: 4 pings of 32 bytes, 10 s. An older ping's answer is dropped. */
export async function ping(address: string): Promise<void> {
  pingSeq += 1;
  const mine = pingSeq;
  const sleepy = selectedDevice()?.sleepy ?? false;
  dialog.ping.value = { address, lines: [PINGING_TEXT], busy: true, error: false };
  const r = await guiRequest<PingResult>('POST', '/ping', {
    body: { address, count: PING_COUNT, size: PING_SIZE },
    timeoutMs: PING_TIMEOUT_MS,
  });
  if (mine !== pingSeq) return;
  if (r.ok) {
    dialog.ping.value = { address, lines: pingSummary(r.data, sleepy), busy: false, error: false };
    return;
  }
  const text = r.status === 0 ? PING_NO_ANSWER : threadErrorMessage(r);
  dialog.ping.value = { address, lines: [text], busy: false, error: true };
}

/** Closes the dialog and asks for the map step after the close: focus on the device's node, the card in view. */
export function showOnMap(): void {
  closeDevice();
  mapScrollAsked = true;
}

/** True once after showOnMap(): the dialog does the map step once its close has given focus back. */
export function takeMapScroll(): boolean {
  const asked = mapScrollAsked;
  mapScrollAsked = false;
  return asked;
}

/** Forgets the device kept lit and the focus lighting (Esc, a click on the empty map); the selection stays. */
export function clearKept(): void {
  s.kept.value = null;
  s.focused.value = null;
}

/** The node under a mouse pointer, or null when it left. */
export function setHover(id: string | null): void {
  s.hover.value = id;
}

/** The node that got keyboard focus by Tab, or null on blur. */
export function setFocused(id: string | null): void {
  s.focused.value = id;
}
