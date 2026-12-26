import { signal } from '@preact/signals';
import { request } from '../../api/client';
import type { DeviceDiag } from '../../api/types';
import { errorMessage } from '../../lib/errors';
import { createHeldPoller } from '../../state/lock';

export const DIAG_PERIOD_MS = 5000;

export type DiagState = {
  /** The last answer; kept while the board does not answer. */
  diag: DeviceDiag | null;
  /** The last request got no answer at all (timeout, network): the values are old. */
  silent: boolean;
  /** Why the last request failed, when the board answered with an error; '' otherwise. */
  note: string;
};

/** Kept across visits, so the Board shows the last values at once while it reads new ones. */
export const diagState = signal<DiagState>({ diag: null, silent: false, note: '' });

export type DiagPoller = { stop(): void; refreshNow(): void };

/**
 * Reads /device/diag at once and every 5 s, paused while the page is hidden or a login is needed. The stop function
 * aborts a request still running and drops its answer.
 */
export function startDiagPoller(): DiagPoller {
  const controller = new AbortController();
  const task = async (): Promise<boolean> => {
    const r = await request<DeviceDiag>('GET', '/device/diag', { signal: controller.signal });
    if (controller.signal.aborted) return false;
    if (r.ok && r.data !== null && typeof r.data === 'object') {
      diagState.value = { diag: r.data, silent: false, note: '' };
      return true;
    }
    diagState.value = {
      diag: diagState.value.diag,
      silent: r.status === 0,
      note: r.ok || r.status === 0 ? '' : errorMessage(r),
    };
    return false;
  };
  const poller = createHeldPoller(task, DIAG_PERIOD_MS);
  poller.start();
  return {
    stop() {
      poller.stop();
      controller.abort();
    },
    refreshNow: () => poller.refreshNow(),
  };
}
