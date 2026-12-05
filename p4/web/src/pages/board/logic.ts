// What the Board page shows and how Reboot waits: ported from diagnostics.js (tables) and device_common.js (texts,
// bootObserved, waitForBoard). Every value comes from /device/... answers only.

import { request } from '../../api/client';
import type { DeviceDiag, DiagTask, HeapStats, LoadPct, OtLockStats } from '../../api/types';
import { monotonicMs } from '../../lib/clock';
import { errorMessage } from '../../lib/errors';
import { bytesText, pct } from '../../lib/format';

const DASH = '-';

function figure(value: unknown, text: (n: number) => string): string {
  return typeof value === 'number' && Number.isFinite(value) ? text(value) : DASH;
}

/** "a% / b% / c%" for the 1, 10 and 60 s loads; "-" for a figure the board did not send. */
export function loadText(load: LoadPct | null | undefined): string {
  return (['1s', '10s', '60s'] as const).map((k) => figure(load?.[k], pct)).join(' / ');
}

export function coreLabel(core: number | string): string {
  return String(core);
}

/** "Matches this build" of a status rcp object: Yes/No, "unknown" when not checked, "-" without firmware. */
export function compatText(
  rcp: { installed?: string | null; compatible?: boolean | null } | null | undefined,
): string {
  if (!rcp || rcp.installed === null || rcp.installed === undefined) return 'unknown';
  if (rcp.installed === '') return DASH;
  if (rcp.compatible === null || rcp.compatible === undefined) return 'unknown';
  return rcp.compatible ? 'Yes' : 'No';
}

/** Microseconds in the largest unit that fits: "500 µs", "1.8 ms", "2.5 s". */
export function usText(us: number): string {
  if (us < 1000) return `${us} µs`;
  if (us < 1000000) return `${(us / 1000).toFixed(1)} ms`;
  return `${(us / 1000000).toFixed(1)} s`;
}

export function stackLow(bytes: number): boolean {
  return bytes < 1024;
}

export function temperatureText(celsius: number | null | undefined): string {
  return figure(celsius, (c) => `${c.toFixed(1)} °C`);
}

/** Copy of `tasks`, busiest first by 10 s load; equal loads by name. */
export function sortedTasks(tasks: DiagTask[]): DiagTask[] {
  const load = (t: DiagTask) => t.cpu_pct['10s'] ?? 0;
  return tasks.slice().sort((a, b) => {
    const d = load(b) - load(a);
    if (d !== 0) return d;
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });
}

export type ValueRow = { label: string; value: string };

/** Free, lowest free and largest block of internal RAM and PSRAM; "-" for what was not sent. */
export function memoryRows(diag: DeviceDiag | null): ValueRow[] {
  const bytes = (v: unknown) => figure(v, bytesText);
  const region = (label: string, h: HeapStats | null | undefined): ValueRow[] =>
    h
      ? [
          { label: `${label} free`, value: bytes(h.free) },
          { label: `${label} lowest free`, value: bytes(h.min_free) },
          { label: `${label} largest free block`, value: bytes(h.largest_free_block) },
        ]
      : [{ label: `${label} free`, value: DASH }];
  return [
    ...region('Internal RAM', diag?.memory?.internal),
    ...region('PSRAM', diag?.memory?.psram),
  ];
}

export type LockRow = {
  period: string;
  acquisitions: string;
  hold: string;
  holder: string;
  wait: string;
};

function lockRow(period: string, t: Omit<OtLockStats, 'last_60s'>): LockRow {
  return {
    period,
    acquisitions: figure(t.acquisitions, String),
    hold: figure(t.max_hold_us, usText),
    holder: t.longest_holder || DASH,
    wait: figure(t.max_wait_us, usText),
  };
}

/** OpenThread lock statistics since boot and over the last minute; none for firmware without them. */
export function lockRows(diag: DeviceDiag | null): LockRow[] {
  const lock = diag?.ot_lock;
  if (!lock) return [];
  return [
    lockRow('Since boot', lock),
    ...(lock.last_60s ? [lockRow('Last 60 s', lock.last_60s)] : []),
  ];
}

export type TaskRow = {
  name: string;
  state: string;
  core: string;
  priority: string;
  cpu: string;
  stack: string;
  stackLow: boolean;
};

export function taskRows(diag: DeviceDiag | null): TaskRow[] {
  return sortedTasks(diag?.tasks ?? []).map((t) => ({
    name: t.name,
    state: t.state || DASH,
    core: coreLabel(t.core),
    priority: figure(t.priority, String),
    cpu: loadText(t.cpu_pct),
    stack: figure(t.stack_free_min_bytes, (b) => `${b} B`),
    stackLow: typeof t.stack_free_min_bytes === 'number' && stackLow(t.stack_free_min_bytes),
  }));
}

export function untrackedText(count: number | undefined): string {
  if (!count || count < 1) return '';
  return count === 1 ? '1 more task is not listed.' : `${count} more tasks are not listed.`;
}

/** Seconds since boot for the Status panel: /device/diag, else a /device/status that carries it. */
export function uptimeSeconds(
  diag: DeviceDiag | null,
  statusUptime: number | undefined,
): number | null {
  const v = diag?.uptime_s ?? statusUptime;
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/* ---- Reboot ---- */

export const REBOOT_WAIT_STEP_MS = 2000;
export const REBOOT_WAIT_MAX_MS = 180000;
export const GIVE_UP_TEXT =
  'The board did not answer within 3 minutes. After a network change its address or VLAN may have changed: open the new address. Unless the new settings are kept within 5 minutes from the management interface, the board goes back to the previous ones.';

/** A probe is the answer of /device/diag: ok with its uptime, or not ok. `state` is updated. */
export type BootState = { outage: boolean; baseline: number | null | undefined };
export type Probe = { ok: boolean; uptime: number };

/**
 * Reboot detection while waiting for the board. The board is back when a probe succeeds after at least one failed probe
 * (the outage was seen), or when the uptime is lower than the uptime seen before (it rebooted between two probes).
 * Without an outage and without a baseline nothing is accepted: the caller gives up after its time limit.
 */
export function bootObserved(state: BootState, probe: Probe): boolean {
  if (!probe.ok) {
    state.outage = true;
    return false;
  }
  if (state.outage) return true;
  if (state.baseline === null || state.baseline === undefined) {
    state.baseline = probe.uptime;
    return false;
  }
  return probe.uptime < state.baseline;
}

/** Resolves after `ms`, or at once when `signal` aborts. */
function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done);
  });
}

/**
 * Waits for the board to reboot and come back (bootObserved), probing /device/diag every 2 s for at most 3 minutes.
 * `baseline` is the uptime seen before the reboot, if any.
 */
export async function waitForBoard(
  baseline: number | null,
  signal: AbortSignal,
): Promise<'back' | 'gave_up' | 'aborted'> {
  const state: BootState = { outage: false, baseline };
  const started = monotonicMs();
  for (;;) {
    const r = await request<{ uptime_s?: unknown }>('GET', '/device/diag', {
      timeoutMs: 3000,
      signal,
    });
    if (signal.aborted) return 'aborted';
    const uptime = r.ok && r.data ? r.data.uptime_s : undefined;
    const sample: Probe =
      typeof uptime === 'number' ? { ok: true, uptime } : { ok: false, uptime: 0 };
    if (bootObserved(state, sample)) return 'back';
    if (monotonicMs() - started > REBOOT_WAIT_MAX_MS) return 'gave_up';
    await sleep(REBOOT_WAIT_STEP_MS, signal);
    if (signal.aborted) return 'aborted';
  }
}

export type RebootPhase =
  | { kind: 'idle' }
  | { kind: 'sending' }
  | { kind: 'waiting' }
  | { kind: 'back' }
  | { kind: 'failed'; text: string }
  | { kind: 'gave_up' };

/** The line under the Reboot button; the action keeps its name through the flow. */
export function rebootText(phase: RebootPhase): string {
  switch (phase.kind) {
    case 'sending':
    case 'waiting':
      return 'Rebooting…';
    case 'back':
      return 'Back';
    case 'failed':
      return phase.text;
    case 'gave_up':
      return GIVE_UP_TEXT;
    default:
      return '';
  }
}

export function rebootBusy(phase: RebootPhase): boolean {
  return phase.kind === 'sending' || phase.kind === 'waiting';
}

/**
 * POSTs /device/reboot, then waits for the board. A refusal (409 busy while an update runs) ends the flow at once.
 * Reports each phase through `onPhase`; an aborted flow reports nothing more.
 */
export async function reboot(
  baseline: number | null,
  signal: AbortSignal,
  onPhase: (phase: RebootPhase) => void,
): Promise<void> {
  onPhase({ kind: 'sending' });
  const r = await request('POST', '/device/reboot', { signal });
  if (signal.aborted) return;
  if (!r.ok) {
    onPhase({ kind: 'failed', text: errorMessage(r) });
    return;
  }
  onPhase({ kind: 'waiting' });
  const result = await waitForBoard(baseline, signal);
  if (result === 'back') onPhase({ kind: 'back' });
  else if (result === 'gave_up') onPhase({ kind: 'gave_up' });
}
