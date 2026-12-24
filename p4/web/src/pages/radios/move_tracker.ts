// The settle tracking of an accepted Thread move, start or stop (a 202), as a pure reducer over channel snapshots.

import type { DeviceChannels, DeviceStatus } from '../../api/types';
import { findChannel, labelOf } from './logic';

/** After this long without an outcome, the move counts as failed. */
export const MOVE_GIVE_UP_MS = 90000;

export type Tracker = {
  from: string | null;
  to: string;
  /** Another mode on the radio that runs Thread: Thread stops. */
  stop: boolean;
  mode: string;
  /** When it was accepted, on the clock of `settle` (unlockedMs: the time while a login is needed does not count). */
  atMs: number;
  /** The target was seen starting or in fault. */
  seen: boolean;
};

export type Outcome = { text: string; tone: 'ok' | 'error' };

export function startMove(m: {
  from: string | null;
  to: string;
  stop: boolean;
  mode: string;
  atMs: number;
}): Tracker {
  return { ...m, seen: false };
}

export function anyStarting(snap: DeviceChannels | null): boolean {
  return !!snap?.channels.some((c) => c.state === 'starting');
}

function settleStop(t: Tracker, snap: DeviceChannels | null, nowMs: number): Outcome | null {
  const ch = findChannel(snap, t.to);
  const name = labelOf(snap, t.to);
  if (ch && ch.stored_mode === t.mode) return { text: `Thread stopped on ${name}.`, tone: 'ok' };
  if ((ch && ch.stored_mode === 'otbr' && ch.error) || nowMs - t.atMs > MOVE_GIVE_UP_MS)
    return {
      text: `Thread did not stop on ${name}${ch?.error ? ` (${ch.error})` : ''}: it keeps running there.`,
      tone: 'error',
    };
  return null;
}

/**
 * How an accepted move ended, from the latest snapshot and status. It failed only when the target was seen starting
 * (or faulted) and then settled without Thread on it, or when 90 s passed: the first answers after the 202 may still
 * show the old picture. Null tracker once there is an outcome.
 */
export function settle(
  tracker: Tracker,
  snap: DeviceChannels | null,
  status: DeviceStatus | null,
  nowMs: number,
): { tracker: Tracker | null; outcome: Outcome | null } {
  if (tracker.stop) {
    const outcome = settleStop(tracker, snap, nowMs);
    return { tracker: outcome ? null : tracker, outcome };
  }
  const to = findChannel(snap, tracker.to);
  const name = labelOf(snap, tracker.to);
  const t: Tracker =
    to && (to.state === 'starting' || to.state === 'fault') && !tracker.seen
      ? { ...tracker, seen: true }
      : tracker;
  const starting = anyStarting(snap);
  // A move commits before it starts (otbr_channel names the target from then on): it worked once Thread runs there.
  const ok =
    !!status &&
    status.otbr_channel === t.to &&
    (status.mode === 'BR_RUNNING' || status.mode === 'SNIFFER');
  // Not committed: Thread runs on where it was; the channel list decides (the target is stored otbr once committed).
  const kept =
    !!to &&
    to.state === 'fault' &&
    to.stored_mode !== 'otbr' &&
    !!status &&
    !!t.from &&
    status.otbr_channel === t.from;
  let outcome: Outcome | null = null;
  if (ok && !starting) outcome = { text: `Thread now runs on ${name}.`, tone: 'ok' };
  else if (kept && !starting)
    outcome = {
      text: `Thread did not move${to?.error ? ` (${to.error})` : ''}: it still runs on ${labelOf(snap, t.from as string)}. Try the move again.`,
      tone: 'error',
    };
  else if ((t.seen && !starting) || nowMs - t.atMs > MOVE_GIVE_UP_MS)
    outcome = {
      text: `Thread did not start on ${name}${to?.error ? ` (${to.error})` : ''}. Thread stays on it, in fault: save otbr on it again to retry, or move Thread to another radio.`,
      tone: 'error',
    };
  return { tracker: outcome ? null : t, outcome };
}
