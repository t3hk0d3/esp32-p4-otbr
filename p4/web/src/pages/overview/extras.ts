import { signal } from '@preact/signals';
import { request } from '../../api/client';
import { createHeldPoller } from '../../state/lock';
import type { OverviewData } from './logic';

/** The answers only the Overview reads, besides the board store's. */
export type Extras = Pick<OverviewData, 'names' | 'channels' | 'diag' | 'topology' | 'routing'>;

export const OVERVIEW_PERIOD_MS = 30000;

export const EMPTY_EXTRAS: Extras = {
  names: null,
  channels: null,
  diag: null,
  topology: null,
  routing: null,
};

/** Kept across visits, so the Overview shows the last values at once while it reads new ones. */
export const extras = signal<Extras>(EMPTY_EXTRAS);

/** GETs only, none causes mesh traffic: /device/topology is the last scan result, never a new scan. */
const SOURCES: [keyof Extras, string][] = [
  ['names', '/device/names'],
  ['channels', '/device/channels'],
  ['diag', '/device/diag'],
  ['topology', '/device/topology'],
  ['routing', '/device/routing'],
];

/**
 * Reads the extra answers one after another (the board serves few sockets) at once and every 30 s, paused while the
 * page is hidden or a login is needed. An error answer clears its value; no answer, or a 401 (the round that finds out
 * that the login ended), keeps the last ones and ends the round. Returns the function that stops it; a request still
 * running then is aborted and its answer dropped.
 */
export function startOverviewPoller(): () => void {
  const controller = new AbortController();
  const task = async (): Promise<boolean> => {
    let answered = false;
    for (const [key, path] of SOURCES) {
      const r = await request<Extras[typeof key]>('GET', path, { signal: controller.signal });
      if (controller.signal.aborted || r.status === 0 || r.status === 401) break;
      answered = true;
      const value = r.ok && r.data !== null && typeof r.data === 'object' ? r.data : null;
      extras.value = { ...extras.value, [key]: value };
    }
    return answered;
  };
  const poller = createHeldPoller(task, OVERVIEW_PERIOD_MS);
  poller.start();
  return () => {
    poller.stop();
    controller.abort();
  };
}
