import { effect, signal } from '@preact/signals';
import { request } from '../api/client';
import type { DeviceNetwork, DeviceStatus, DeviceUpdate, DeviceZigbee } from '../api/types';
import { createPoller, type Poller } from './poller';

const STATUS_PERIOD_MS = 5000;
const NETWORK_PERIOD_MS = 10000;
const ZIGBEE_PERIOD_MS = 5000;
const UPDATE_PERIOD_MS = 600000;
/** Status polls in a row without an answer before the board counts as unreachable. */
const UNREACHABLE_AFTER = 3;

export const status = signal<DeviceStatus | null>(null);
export const network = signal<DeviceNetwork | null>(null);
export const zigbee = signal<DeviceZigbee | null>(null);
export const update = signal<DeviceUpdate | null>(null);
export const reachable = signal(true);
export const lastAnswerAt = signal<number | null>(null);

/** Polls a GET endpoint into a signal; resolves true when the board answered with data. */
function fetchInto<T>(
  path: string,
  target: { value: T | null },
  onData?: (data: T) => T,
): () => Promise<boolean> {
  return async () => {
    const r = await request<T>('GET', path);
    if (r.ok) target.value = onData ? onData(r.data) : r.data;
    return r.ok;
  };
}

/** Starts every poller of the board store and returns the function that stops them all. */
export function startBoardStore(): () => void {
  let missed = 0;
  const statusTask = async (): Promise<boolean> => {
    const r = await request<DeviceStatus>('GET', '/device/status');
    if (r.ok) {
      missed = 0;
      // Older firmware sends no thread key.
      status.value = { ...r.data, thread: r.data.thread ?? null };
      reachable.value = true;
      lastAnswerAt.value = Date.now();
    } else {
      missed += 1;
      if (missed >= UNREACHABLE_AFTER) reachable.value = false;
    }
    return r.ok;
  };

  const pollers: Poller[] = [
    createPoller(statusTask, STATUS_PERIOD_MS),
    createPoller(fetchInto('/device/network', network), NETWORK_PERIOD_MS),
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
