import { effect, signal } from '@preact/signals';
import { request } from '../api/client';
import type { DeviceNetwork, DeviceStatus, DeviceUpdate, DeviceZigbee } from '../api/types';
import { monotonicMs } from '../lib/clock';
import { createPoller, type Poller } from './poller';

const STATUS_PERIOD_MS = 5000;
const NETWORK_PERIOD_MS = 10000;
const ZIGBEE_PERIOD_MS = 5000;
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
export const update = signal<DeviceUpdate | null>(null);
export const reachable = signal(true);
export const lastAnswerAt = signal<number | null>(null);

/** Status polls in a row without an answer; any status answer (a poll or refreshStatus) resets it. */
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

/** Reads /device/status now (after a reboot); resolves true when the board answered. */
export async function refreshStatus(): Promise<boolean> {
  const r = await request<DeviceStatus>('GET', '/device/status');
  if (!r.ok || r.data === null || typeof r.data !== 'object') return false;
  status.value = { ...r.data, thread: r.data.thread ?? null };
  lastAnswerAt.value = monotonicMs();
  missed = 0;
  reachable.value = true;
  return true;
}

/** Starts every poller of the board store and returns the function that stops them all. */
export function startBoardStore(): () => void {
  missed = 0;
  const statusTask = async (): Promise<boolean> => {
    let answered = false;
    try {
      const r = await request<DeviceStatus>('GET', '/device/status');
      if (r.ok && r.data !== null && typeof r.data === 'object') {
        // Older firmware sends no thread key.
        status.value = { ...r.data, thread: r.data.thread ?? null };
        lastAnswerAt.value = monotonicMs();
        answered = true;
      }
    } catch {
      // counted as a miss below
    }
    if (answered) {
      missed = 0;
      reachable.value = true;
    } else {
      missed += 1;
      if (missed >= UNREACHABLE_AFTER) reachable.value = false;
    }
    return answered;
  };

  const pollers: Poller[] = [
    // No back-off: a board that stops answering shows as such after UNREACHABLE_AFTER periods, and recovers within one.
    createPoller(statusTask, STATUS_PERIOD_MS, { backoff: false }),
    createPoller(refreshNetwork, NETWORK_PERIOD_MS),
    // Never `?check=true`: the board has no internet, only the cached state is read.
    createPoller(fetchInto('/device/update', update), UPDATE_PERIOD_MS),
  ];
  for (const p of pollers) p.start();

  let zigbeePoller: Poller | null = null;
  const stopZigbeeEffect = effect(() => {
    const active = status.value?.zigbee_channel != null;
    if (active && !zigbeePoller) {
      zigbeePoller = createPoller(fetchInto('/device/zigbee', zigbee), ZIGBEE_PERIOD_MS);
      zigbeePoller.start();
    } else if (!active && zigbeePoller) {
      zigbeePoller.stop();
      zigbeePoller = null;
      zigbee.value = null;
    }
  });

  return () => {
    stopZigbeeEffect();
    for (const p of pollers) p.stop();
    zigbeePoller?.stop();
    zigbeePoller = null;
  };
}
