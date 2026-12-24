import { effect, signal } from '@preact/signals';
import { request } from '../api/client';
import type { DeviceNetwork, DeviceStatus, DeviceUpdate, DeviceZigbee } from '../api/types';
import { monotonicMs } from '../lib/clock';
import { errorMessage } from '../lib/errors';
import { createHeldPoller } from './lock';
import { createPoller, type Poller } from './poller';

const STATUS_PERIOD_MS = 5000;
const NETWORK_PERIOD_MS = 10000;
const ZIGBEE_PERIOD_MS = 5000;
/** While the coordinator starts, its state is read faster. */
const ZIGBEE_STARTING_MS = 2000;
const UPDATE_PERIOD_MS = 600000;
/**
 * Status polls in a row without an answer before the board counts as unreachable. The status poller keeps its 5 s
 * rate (no back-off), so that is 15 s after the last answer when the board refuses, 20 s when each poll times out
 * (5 s), and an answer after that shows within one period.
 */
const UNREACHABLE_AFTER = 3;

export const status = signal<DeviceStatus | null>(null);
export const network = signal<DeviceNetwork | null>(null);
export const zigbee = signal<DeviceZigbee | null>(null);
/** Why the last /device/zigbee read failed; '' after a good one (and while no radio runs Zigbee). */
export const zigbeeError = signal('');
export const update = signal<DeviceUpdate | null>(null);
export const reachable = signal(true);
export const lastAnswerAt = signal<number | null>(null);

/** Status polls in a row without an answer; any answer to a status read (a poll or refreshStatus) resets it. */
let missed = 0;

/** Polls a GET endpoint into a signal; resolves true when the board answered with data. */
function fetchInto<T>(
  path: string,
  target: { value: T | null },
  onData?: (data: T) => T,
): () => Promise<boolean> {
  return async () => {
    const r = await request<T>('GET', path);
    const answered = r.ok && r.data !== null && typeof r.data === 'object';
    if (r.ok && answered) target.value = onData ? onData(r.data) : r.data;
    return answered;
  };
}

/** Reads /device/network now (after Keep new settings); resolves true when the board answered. */
export const refreshNetwork: () => Promise<boolean> = fetchInto('/device/network', network);

const refreshUpdate: () => Promise<boolean> = fetchInto('/device/update', update);

/** The board answered a status read, if only with a 401. */
function answered(): void {
  missed = 0;
  reachable.value = true;
}

/** Reads /device/status now (after a reboot); resolves true when the board answered with a status. */
export async function refreshStatus(): Promise<boolean> {
  const r = await request<DeviceStatus>('GET', '/device/status');
  if (!r.ok && r.status === 401) answered();
  if (!r.ok || r.data === null || typeof r.data !== 'object') return false;
  // Older firmware sends no thread key.
  status.value = { ...r.data, thread: r.data.thread ?? null };
  lastAnswerAt.value = monotonicMs();
  answered();
  return true;
}

/** Starts every poller of the board store and returns the function that stops them all. */
export function startBoardStore(): () => void {
  missed = 0;
  const statusTask = async (): Promise<boolean> => {
    missed += 1;
    // An answer sets `missed` back, a 401 included: the board is there, and the last status stays.
    const read = await refreshStatus();
    if (missed >= UNREACHABLE_AFTER) reachable.value = false;
    return read;
  };

  const pollers: Poller[] = [
    // No back-off: a board that stops answering shows as such after UNREACHABLE_AFTER periods, and recovers within one.
    // It goes on while the UI is locked: its answer shows a login in another tab (state/auth.ts).
    createPoller(statusTask, STATUS_PERIOD_MS, { backoff: false }),
    createHeldPoller(refreshNetwork, NETWORK_PERIOD_MS),
    // Never `?check=true`: the board has no internet, only the cached state is read.
    createHeldPoller(refreshUpdate, UPDATE_PERIOD_MS),
  ];
  for (const p of pollers) p.start();

  let zigbeePoller: Poller | null = null;
  // Counts the times Zigbee went away: an answer that was asked for before is dropped.
  let zigbeeEpoch = 0;
  const zigbeeTask = async (): Promise<boolean> => {
    const epoch = zigbeeEpoch;
    const r = await request<DeviceZigbee>('GET', '/device/zigbee');
    if (epoch !== zigbeeEpoch) return true;
    if (r.ok && r.data !== null && typeof r.data === 'object') {
      zigbee.value = r.data;
      zigbeeError.value = '';
      return true;
    }
    // 409 not_zigbee: no channel is in Zigbee mode after all, which is an answer, not a failure.
    if (!r.ok && r.status === 409) {
      zigbee.value = null;
      zigbeeError.value = '';
      return true;
    }
    zigbeeError.value = r.ok ? 'The board sent no Zigbee state.' : errorMessage(r);
    return false;
  };
  const stopZigbeeEffect = effect(() => {
    const active = status.value?.zigbee_channel != null;
    if (active && !zigbeePoller) {
      zigbeePoller = createHeldPoller(zigbeeTask, ZIGBEE_PERIOD_MS, {
        fastMs: () => (zigbee.peek()?.state === 'starting' ? ZIGBEE_STARTING_MS : null),
      });
      zigbeePoller.start();
    } else if (!active && zigbeePoller) {
      zigbeePoller.stop();
      zigbeePoller = null;
      zigbeeEpoch += 1;
      zigbee.value = null;
      zigbeeError.value = '';
    }
  });

  return () => {
    stopZigbeeEffect();
    for (const p of pollers) p.stop();
    zigbeePoller?.stop();
    zigbeePoller = null;
  };
}
