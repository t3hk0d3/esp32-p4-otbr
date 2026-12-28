import { monotonicMs } from '../../lib/clock';
import { refreshStatus, status } from '../../state/board';
import { captureSession } from './capture_session';

// A capture the browser saves as a file: the page only sees in the board's status whether it began.

const CHECK_AT_MS = [1500, 5500];
const START_CHECK_MS = 5000;
const RUNNING = 'Capture running: your browser saves sniffer.pcap as the frames arrive.';
const NOT_STARTED =
  'The board did not start the capture (it may be busy, or it has no Thread network to take the channel from). The downloaded file holds its answer.';
const STARTING = 'Starting the capture: your browser saves sniffer.pcap as the frames arrive.';

/** When Start was clicked (monotonic ms) until the board confirms or the check gives up. */
let startedAt: number | null = null;

function checkStart(): void {
  if (startedAt === null) return;
  if (status.value?.sniffer?.active) {
    startedAt = null;
    captureSession.line.value = { text: RUNNING, error: false };
  } else if (monotonicMs() - startedAt >= START_CHECK_MS) {
    startedAt = null;
    captureSession.line.value = { text: NOT_STARTED, error: true };
  }
}

/** The browser starts the download itself; the page follows the board's status at 1.5 s and 5.5 s. */
export function fileCaptureStarted(): void {
  startedAt = monotonicMs();
  captureSession.line.value = { text: STARTING, error: false };
  for (const ms of CHECK_AT_MS) {
    setTimeout(() => {
      void refreshStatus().then(checkStart);
    }, ms);
  }
}
