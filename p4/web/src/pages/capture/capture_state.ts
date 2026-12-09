import { signal } from '@preact/signals';
import { request } from '../../api/client';
import { monotonicMs } from '../../lib/clock';
import { errorMessage } from '../../lib/errors';
import { refreshStatus, status } from '../../state/board';

// The capture page's line and its Start check. Module state: leaving the page keeps both.

const CHECK_AT_MS = [1500, 5500];
const START_CHECK_MS = 5000;
const RUNNING = 'Capture running: your browser saves sniffer.pcap as the frames arrive.';
const NOT_STARTED =
  'The board did not start the capture (it may be busy, or it has no Thread network to take the channel from). The downloaded file holds its answer.';
export const STARTING =
  'Starting the capture: your browser saves sniffer.pcap as the frames arrive.';

export type Line = { text: string; tone: 'plain' | 'error' };

export const captureState = {
  line: signal<Line>({ text: '', tone: 'plain' }),
  /** When Start was clicked (monotonic ms) until the board confirms or the check gives up. */
  startedAt: signal<number | null>(null),
};

function checkStart(): void {
  const at = captureState.startedAt.value;
  if (at === null) return;
  if (status.value?.sniffer?.active) {
    captureState.startedAt.value = null;
    captureState.line.value = { text: RUNNING, tone: 'plain' };
  } else if (monotonicMs() - at >= START_CHECK_MS) {
    captureState.startedAt.value = null;
    captureState.line.value = { text: NOT_STARTED, tone: 'error' };
  }
}

/** The browser starts the download itself; the page follows the board's status at 1.5 s and 5.5 s. */
export function captureStarted(): void {
  captureState.startedAt.value = monotonicMs();
  captureState.line.value = { text: STARTING, tone: 'plain' };
  for (const ms of CHECK_AT_MS) {
    setTimeout(() => {
      void refreshStatus().then(checkStart);
    }, ms);
  }
}

export function showError(text: string): void {
  captureState.line.value = { text, tone: 'error' };
}

/** DELETE /device/sniffer, then the store again. */
export async function stopCapture(): Promise<void> {
  const r = await request('DELETE', '/device/sniffer');
  captureState.line.value = r.ok
    ? { text: 'Capture stopped.', tone: 'plain' }
    : { text: errorMessage(r), tone: 'error' };
  await refreshStatus();
}
