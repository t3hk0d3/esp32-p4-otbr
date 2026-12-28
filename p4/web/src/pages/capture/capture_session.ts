// One capture on this page: the analyzer, the keys, the frames that arrive and how it ends. Module state, so that a
// loaded analyzer stays when a person moves between pages.

import { effect, signal } from '@preact/signals';
import { request } from '../../api/client';
import { monotonicMs } from '../../lib/clock';
import { networkOf } from '../../lib/dataset';
import { errorMessage } from '../../lib/errors';
import { storageOf } from '../../lib/theme';
import { reachable, refreshStatus, status } from '../../state/board';
import { type Analyzer, type AnalyzerStopped, startAnalyzer } from './analyzer_client';
import { loadAnalyzerFiles } from './analyzer_files';
import type { AnalyzerFiles, AnalyzerSetup, LoadFailure } from './analyzer_types';
import { openCapture } from './capture_stream';
import { DEFAULT_LIMITS, FrameWindow, type WindowLimits } from './frame_window';
import { addKey, type KeyKind, keyFiles, type NetworkKey, readRemembered, removeKey } from './keys';
import { BAD_CHANNEL, captureUrl, startBlock } from './logic';

declare global {
  interface Window {
    /** Set by the end-to-end tests: a window small enough to fill. */
    __captureLimits?: WindowLimits;
  }
}

export type LoadState =
  | { state: 'idle' }
  | { state: 'loading'; done: number; total: number }
  | { state: 'starting' }
  | { state: 'failed'; failure: LoadFailure }
  | { state: 'loaded' };
export type Phase = 'none' | 'starting' | 'capturing' | 'ended';
export type EndReason = 'finished' | 'radio_fault' | 'connection';
export type BoardNetwork =
  | { state: 'unread' | 'unreadable' | 'none' }
  | { state: 'known'; name: string; key: string; meshLocalPrefix: string | null };

export const captureSession = {
  load: signal<LoadState>({ state: 'idle' }),
  phase: signal<Phase>('none'),
  /** Null while a capture runs, and until the board has said why it ended. */
  end: signal<EndReason | null>(null),
  analyzer: signal<'none' | 'running' | 'restarting' | 'stopped'>('none'),
  stopped: signal<{ cause: 'crash' | 'silent'; reason: string } | null>(null),
  keys: signal<NetworkKey[]>([]),
  boardNetwork: signal<BoardNetwork>({ state: 'unread' }),
  channel: signal(''),
  duration: signal(60),
  /** Monotonic ms. */
  startedAt: signal<number | null>(null),
  endedAt: signal<number | null>(null),
  /** Frames the board could not send fast enough. */
  drops: signal(0),
  /** Whether frames arrived since the last "Save .pcap". */
  unsaved: signal(false),
  line: signal<{ text: string; error: boolean } | null>(null),
};
const session = captureSession;

const STARTING = 'Starting the capture. Thread is stopping.';
const STILL_STARTING =
  'Thread is still starting after the last capture. Try again in a few seconds.';
const CLOSED_HERE =
  'The board did not answer, so this page closed the capture itself. The board ends it when it notices.';
/** How long a stream may stay open after the board said that no capture runs. */
const STREAM_END_MS = 3000;
/** How long a stream must be silent before a board that does not answer counts as gone. */
const SILENT_MS = 10_000;
const OVERTIME_MS = 15_000;
const REVOKE_MS = 30_000;
/** So often within this time an analyzer that stopped is started again without a person asking. */
const AUTO_RESTARTS = 3;
const AUTO_RESTARTS_MS = 60_000;

let hooks = {
  frames: () => {},
  analyzer: (_: Analyzer | null) => {},
  capture: () => {},
};
/** Called when frames were added to the window. One hook each: a later one replaces it. */
export function onFrames(hook: () => void): void {
  hooks.frames = hook;
}
/** Called with every analyzer that starts, and with null when there is none any more. */
export function onAnalyzer(hook: (analyzer: Analyzer | null) => void): void {
  hooks.analyzer = hook;
}
/** Called when a capture has begun, and when its frames were dropped. */
export function onCapture(hook: () => void): void {
  hooks.capture = hook;
}

// --- the analyzer ---

let files: AnalyzerFiles | null = null;
let loadAbort: AbortController | null = null;
let running: Analyzer | null = null;
/** What the running analyzer was started with. */
let usedSetup = '';
/** Goes up when starts that are under way no longer count. */
let generation = 0;
let restarting: Promise<LoadFailure | null> | null = null;
/** When the last automatic restarts were. Monotonic ms. */
let autoRestarts: number[] = [];

function setupNow(): AnalyzerSetup {
  const network = session.boardNetwork.peek();
  const board = network.state === 'known' ? network : null;
  return {
    keyFiles: keyFiles(board?.key ?? null, session.keys.peek()),
    meshLocalPrefix: board?.meshLocalPrefix ?? null,
  };
}

function setRunning(analyzer: Analyzer | null): void {
  running = analyzer;
  hooks.analyzer(analyzer);
}

async function runStart(startFiles: AnalyzerFiles): Promise<LoadFailure | null> {
  const mine = generation;
  running?.stop();
  setRunning(null);
  for (;;) {
    const setup = setupNow();
    const result = await startAnalyzer(startFiles, setup);
    if (mine !== generation) {
      if (result.ok) result.analyzer.stop();
      return { kind: 'unsupported', detail: 'cancelled' };
    }
    if (!result.ok) return result.failure;
    // Keys, or the board's network, may have changed while it started.
    if (JSON.stringify(setup) === JSON.stringify(setupNow())) {
      usedSetup = JSON.stringify(setup);
      session.analyzer.value = 'running';
      session.stopped.value = null;
      // From here on a changed key needs a start of its own.
      restarting = null;
      setRunning(result.analyzer);
      return null;
    }
    result.analyzer.stop();
  }
}

/** The one way an analyzer starts: callers that come while it does share that start, which ends with the last keys. */
function start(startFiles: AnalyzerFiles): Promise<LoadFailure | null> {
  if (!restarting) {
    const own = runStart(startFiles).finally(() => {
      if (restarting === own) restarting = null;
    });
    restarting = own;
  }
  return restarting;
}

/** Starts the loaded analyzer again, with the keys of now. False when it did not start. */
async function restart(): Promise<boolean> {
  if (!files) return false;
  const mine = generation;
  session.analyzer.value = 'restarting';
  const failure = await start(files);
  if (mine !== generation) return false;
  if (failure) {
    session.stopped.value = { cause: 'crash', reason: failure.detail };
    session.analyzer.value = 'stopped';
  }
  return failure === null;
}

export async function restartAnalyzer(): Promise<void> {
  await restart();
}

/**
 * The analyzer failed at a request. An error of one that was replaced since is nothing. It starts again by itself: what
 * it failed at is left out then. Not when the typed filter did it, which a person must know, and not for ever.
 */
export function reportStopped(analyzer: Analyzer, error: AnalyzerStopped, byFilter: boolean): void {
  if (analyzer !== running || error.cause === 'closed') return;
  const now = monotonicMs();
  autoRestarts = autoRestarts.filter((at) => now - at < AUTO_RESTARTS_MS);
  if (!byFilter && autoRestarts.length < AUTO_RESTARTS) {
    autoRestarts.push(now);
    void restart();
    return;
  }
  session.stopped.value = { cause: error.cause, reason: error.message };
  session.analyzer.value = 'stopped';
  setRunning(null);
}

/** Downloads the analyzer and starts it. The only thing that asks the CDN for anything. */
export async function loadAnalyzer(): Promise<void> {
  const before = session.load.peek();
  if (before.state !== 'idle' && before.state !== 'failed') return;
  const fresh = before.state === 'failed' && before.failure.kind === 'refused';
  const abort = new AbortController();
  loadAbort = abort;
  session.load.value = { state: 'loading', done: 0, total: 0 };
  const network = readBoardNetwork();
  const result = await loadAnalyzerFiles({
    onProgress(done, total) {
      if (loadAbort === abort) session.load.value = { state: 'loading', done, total };
    },
    signal: abort.signal,
    fresh,
  });
  if (loadAbort !== abort || 'cancelled' in result) return;
  if (!result.ok) {
    session.load.value = { state: 'failed', failure: result.failure };
    return;
  }
  session.load.value = { state: 'starting' };
  await network;
  if (loadAbort !== abort) return;
  const failure = await start(result.files);
  if (loadAbort !== abort) return;
  if (failure) {
    session.load.value = { state: 'failed', failure };
    return;
  }
  files = result.files;
  session.load.value = { state: 'loaded' };
}

export function cancelLoad(): void {
  const { state } = session.load.peek();
  if (state !== 'loading' && state !== 'starting') return;
  loadAbort?.abort();
  loadAbort = null;
  generation += 1;
  restarting = null;
  session.load.value = { state: 'idle' };
}

/** Reads the board's Thread network, for its key. A network that is known stays known when a later read fails. */
async function readBoardNetwork(): Promise<void> {
  const r = await request<string>('GET', '/node/dataset/active', { as: 'text' });
  const hex = r.ok ? r.data.trim() : null;
  const network = hex ? networkOf(hex) : null;
  if (network) session.boardNetwork.value = { state: 'known', ...network };
  else if (hex === '') session.boardNetwork.value = { state: 'none' };
  else if (session.boardNetwork.peek().state !== 'known')
    session.boardNetwork.value = { state: 'unreadable' };
}

// --- keys ---

/** Restarts a running analyzer when it was started with other keys. One that is starting sees them by itself. */
function useKeys(): void {
  if (running && usedSetup !== JSON.stringify(setupNow())) void restart();
}

/** Gives the problem with the key, or '' when it was added. */
export function addNetworkKey(add: {
  kind: KeyKind;
  text: string;
  name: string;
  remember: boolean;
}): string {
  const network = session.boardNetwork.peek();
  const boardKey = network.state === 'known' ? network.key : null;
  const result = addKey(session.keys.peek(), add, boardKey, storageOf(window));
  if (!result.ok) return result.problem;
  session.keys.value = result.list;
  useKeys();
  return '';
}

export function removeNetworkKey(id: string): void {
  session.keys.value = removeKey(session.keys.peek(), id, storageOf(window));
  useKeys();
}

// --- the capture ---

type Capture = { window: FrameWindow };
/** One request to the board, from its start to its end. */
type Run = {
  abort: AbortController;
  stopping: boolean;
  unwatch: () => void;
  /** When frames arrived last. Monotonic ms. */
  heardAt: number;
};

let held: Capture | null = null;
let run: Run | null = null;
/** Whether this page ended a capture and Thread has not run again since. */
let threadReturning = false;
effect(() => {
  if (status.value?.mode === 'BR_RUNNING') threadReturning = false;
});

/** The frames on the page, also after the capture; null when there are none, and before the first bytes arrive. */
export function currentCapture(): { window: FrameWindow; analyzer: Analyzer | null } | null {
  return held && { window: held.window, analyzer: running };
}

function dropFrames(): void {
  held = null;
  session.end.value = null;
  session.startedAt.value = null;
  session.endedAt.value = null;
  session.drops.value = 0;
  session.unsaved.value = false;
  hooks.capture();
}

const showProblem = (text: string) => {
  session.line.value = { text, error: true };
};

/** Why the board cannot capture now, or null. The last status may be older than the end of the last capture. */
async function blocked(): Promise<string | null> {
  if (!startBlock(status.peek())) return null;
  await refreshStatus();
  const now = status.peek();
  return threadReturning && now?.mode === 'STARTING' ? STILL_STARTING : startBlock(now);
}

export async function startCapture(channel: string, duration: number): Promise<void> {
  const phase = session.phase.peek();
  if (phase === 'starting' || phase === 'capturing') return;
  const url = captureUrl(channel, duration);
  if (!url) {
    showProblem(BAD_CHANNEL);
    return;
  }
  const mine: Run = {
    abort: new AbortController(),
    stopping: false,
    unwatch: () => {},
    heardAt: 0,
  };
  run = mine;
  session.channel.value = channel;
  session.duration.value = duration;
  session.phase.value = 'starting';
  session.line.value = { text: STARTING, error: false };
  /** Back to where Start was pressed. */
  const giveUp = (problem: string | null) => {
    run = null;
    session.phase.value = phase;
    session.line.value = problem === null ? null : { text: problem, error: true };
  };

  const reason = await blocked();
  if (run !== mine) return;
  if (reason) {
    giveUp(reason);
    return;
  }
  await readBoardNetwork();
  if (run !== mine) return;
  if (!running || usedSetup !== JSON.stringify(setupNow())) {
    const ready = await restart();
    if (run !== mine) return;
    if (!ready) {
      giveUp(null);
      return;
    }
  }

  dropFrames();
  const answer = await openCapture(
    url,
    {
      start(header) {
        held = { window: new FrameWindow(header, window.__captureLimits ?? DEFAULT_LIMITS) };
        hooks.capture();
      },
      frames(records) {
        mine.heardAt = monotonicMs();
        if (!held) return;
        held.window.add(records);
        if (!running) held.window.trimStopped();
        session.unsaved.value = true;
        hooks.frames();
      },
      end: (how) => void finish(mine, how === 'lost' ? 'connection' : 'closed'),
    },
    mine.abort.signal,
  );
  if (run !== mine) return;
  if (!answer.ok) {
    // The board may have started it all the same.
    if (answer.status === 0) await refreshStatus();
    if (run !== mine) return;
    session.phase.value = 'none';
    run = null;
    showProblem(errorMessage(answer));
    return;
  }
  mine.heardAt = Math.max(mine.heardAt, monotonicMs());
  session.startedAt.value = monotonicMs();
  session.phase.value = 'capturing';
  session.line.value = null;
  watch(mine);
  void refreshStatus();
}

/** The board's counter goes on until its next capture, so the last value is read after the end. */
function readDrops(active: boolean): void {
  const sniffer = status.peek()?.sniffer;
  if (sniffer?.active === active)
    session.drops.value = Math.max(session.drops.peek(), sniffer.drops ?? 0);
}

/** A connection that dies silently looks like a quiet channel, so the board's status is watched too. */
function watch(mine: Run): void {
  let asked = false;
  type Reason = 'connection' | 'radio_fault';
  /** Ends the run once no frame has arrived for `ms` from `since` on. Gives what calls it off. */
  const endWhenSilent = (ms: number, since: number, reason: Reason): (() => void) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      const left = Math.max(since, mine.heardAt) + ms - monotonicMs();
      if (left > 0) timer = setTimeout(look, left);
      else void finish(mine, reason);
    };
    look();
    return () => clearTimeout(timer);
  };
  let keepStream = () => {};
  let keepBoard: (() => void) | null = null;
  /** A status said that no capture runs: true only when one asked for now says so too. */
  const check = async () => {
    const read = await refreshStatus();
    const sniffer = status.peek()?.sniffer;
    if (!read || sniffer?.active !== false || run !== mine) {
      asked = false;
      return;
    }
    const reason = sniffer.ended_by_fault ? 'radio_fault' : 'connection';
    keepStream = endWhenSilent(STREAM_END_MS, monotonicMs(), reason);
  };
  const stopEffect = effect(() => {
    if (reachable.value) {
      keepBoard?.();
      keepBoard = null;
    } else {
      keepBoard ??= endWhenSilent(SILENT_MS, mine.heardAt, 'connection');
    }
    if (status.value) readDrops(true);
    if (status.value?.sniffer?.active === false && !asked) {
      asked = true;
      void check();
    }
  });
  const overtime = setTimeout(
    () => void finish(mine, 'connection'),
    session.duration.peek() * 1000 + OVERTIME_MS,
  );
  mine.unwatch = () => {
    stopEffect();
    keepStream();
    keepBoard?.();
    clearTimeout(overtime);
  };
}

/** Ends the run once. 'closed': the board closed the stream, and its status says whether a radio fault did it. */
async function finish(mine: Run, how: 'closed' | 'connection' | 'radio_fault'): Promise<void> {
  if (run !== mine) return;
  run = null;
  threadReturning = true;
  mine.abort.abort();
  // An effect cannot be disposed of while it runs for the first time.
  queueMicrotask(() => mine.unwatch());
  session.endedAt.value = monotonicMs();
  session.phase.value = 'ended';
  if (how !== 'closed') session.end.value = mine.stopping ? 'finished' : how;
  const read = (await refreshStatus()) || (await refreshStatus());
  // Another capture may have begun, or the frames were dropped.
  if (run !== null || session.phase.peek() !== 'ended') return;
  if (read) readDrops(false);
  if (how !== 'closed') return;
  const fault = read && status.peek()?.sniffer?.ended_by_fault === true;
  session.end.value = fault ? 'radio_fault' : 'finished';
}

/** Stops the capture on the board, whoever started it. This page's own ends in any case. */
export async function stopCapture(): Promise<void> {
  const mine = run;
  if (mine) mine.stopping = true;
  const r = await request('DELETE', '/device/sniffer');
  if (!mine) {
    session.line.value = r.ok
      ? { text: 'Capture stopped.', error: false }
      : { text: errorMessage(r), error: true };
    await refreshStatus();
    return;
  }
  if (r.ok || run !== mine) return;
  await finish(mine, 'connection');
  session.line.value =
    r.status === 0 ? { text: CLOSED_HERE, error: false } : { text: errorMessage(r), error: true };
}

/** Saves the frames on the page, with those that are only kept for decoding. */
export function savePcap(): void {
  if (!held) return;
  const file = new Blob([held.window.savedFile() as Uint8Array<ArrayBuffer>], {
    type: 'application/vnd.tcpdump.pcap',
  });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = 'sniffer.pcap';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), REVOKE_MS);
  session.unsaved.value = false;
}

/** Closes the capture, if one runs or starts, and drops its frames. */
export function discard(): void {
  const mine = run;
  run = null;
  if (mine) threadReturning = true;
  mine?.abort.abort();
  mine?.unwatch();
  session.phase.value = 'none';
  session.line.value = null;
  dropFrames();
  if (mine) void refreshStatus();
}

/** After a capture: back to the form. */
export function newCapture(): void {
  if (session.phase.peek() === 'ended') discard();
}

/** As after a reload of the page. */
export function resetSession(): void {
  loadAbort?.abort();
  loadAbort = null;
  generation += 1;
  restarting = null;
  autoRestarts = [];
  running?.stop();
  running = null;
  usedSetup = '';
  files = null;
  run?.abort.abort();
  run?.unwatch();
  run = null;
  threadReturning = false;
  held = null;
  hooks = { frames: () => {}, analyzer: () => {}, capture: () => {} };
  session.load.value = { state: 'idle' };
  session.phase.value = 'none';
  session.end.value = null;
  session.analyzer.value = 'none';
  session.stopped.value = null;
  session.boardNetwork.value = { state: 'unread' };
  session.channel.value = '';
  session.duration.value = 60;
  session.startedAt.value = null;
  session.endedAt.value = null;
  session.drops.value = 0;
  session.unsaved.value = false;
  session.line.value = null;
  session.keys.value = readRemembered(storageOf(window));
}
session.keys.value = readRemembered(storageOf(window));
