// The wait for the board after a reboot (ported from device_common.js): any page that reboots the board uses it.

import { request } from '../api/client';
import { TRIAL_KEPT_FROM } from '../lib/words';
import { refreshNetwork, refreshStatus, status } from './board';
import { unlockedMs } from './lock';

export const REBOOT_WAIT_STEP_MS = 2000;
export const REBOOT_WAIT_MAX_MS = 180000;
const PROBE_TIMEOUT_MS = 3000;
export const GIVE_UP_TEXT = `The board did not answer within 3 minutes. After a network change its address or VLAN may have changed: open the new address. Unless the new settings are kept within 5 minutes from ${TRIAL_KEPT_FROM}, the board goes back to the previous ones.`;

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
 * The baseline is the last uptime the store saw. The probes go on while a login is needed; that time does
 * not count.
 */
export async function waitForBoard(signal: AbortSignal): Promise<'back' | 'gave_up' | 'aborted'> {
  const baseline = status.value?.uptime_s;
  const state: BootState = {
    outage: false,
    baseline: typeof baseline === 'number' ? baseline : null,
  };
  const started = unlockedMs();
  for (;;) {
    const r = await request<{ uptime_s?: unknown }>('GET', '/device/diag', {
      timeoutMs: PROBE_TIMEOUT_MS,
      signal,
    });
    if (signal.aborted) return 'aborted';
    // A login that ended while the board was away: the board is back all the same. Without an outage a 401 says nothing
    // about a reboot; after the login the uptime does.
    const refused = !r.ok && r.status === 401;
    if (refused && state.outage) return 'back';
    const uptime = r.ok && r.data ? r.data.uptime_s : undefined;
    const sample: Probe =
      typeof uptime === 'number' ? { ok: true, uptime } : { ok: false, uptime: 0 };
    if (!refused && bootObserved(state, sample)) return 'back';
    if (unlockedMs() - started > REBOOT_WAIT_MAX_MS) return 'gave_up';
    await sleep(REBOOT_WAIT_STEP_MS, signal);
    if (signal.aborted) return 'aborted';
  }
}

/**
 * What a page does once the board is back: 'refresh' re-reads the store; 'reload' loads the page again (after a
 * firmware install, whose new web image replaces this one's files).
 */
export function afterBoardBack(kind: 'refresh' | 'reload'): void {
  if (kind === 'reload') {
    location.reload();
    return;
  }
  void refreshStatus();
  void refreshNetwork();
}
