import { useState } from 'preact/hooks';
import { durationText } from '../../lib/format';
import { status } from '../../state/board';
import { Button } from '../../ui/button';
import { Modal } from '../../ui/modal';
import { captureDecode } from './capture_decode';
import { captureSession, newCapture, savePcap } from './capture_session';
import { StateChip } from './capture_status';
import styles from './live_view.module.css';
import { frames, number } from './texts';

/** What the board says about Thread since the capture ended. */
function threadText(lost: boolean): string {
  switch (status.value?.mode) {
    case 'BR_RUNNING':
      return 'Thread is running again.';
    case 'STARTING':
      return 'Thread is reconnecting.';
    case 'RADIO_FAULT':
      return 'Thread cannot run until the radio works again. See the status above.';
    default:
      return lost ? 'Thread reconnects when the board notices.' : '';
  }
}

function endText(): string {
  const { end, startedAt, endedAt } = captureSession;
  const { received, held, gone } = captureDecode.counts.value;
  const reason = end.value;
  const lost = reason === 'connection';
  const parts: string[] = [];
  if (lost || reason === 'radio_fault') {
    const before = lost ? 'before that' : 'before it';
    parts.push(
      lost ? 'The connection to the board broke.' : 'A radio fault ended the capture.',
      received === 0
        ? `No frames arrived ${before}.`
        : gone > 0
          ? `${frames(received)} arrived ${before}.`
          : `The ${frames(received)} received ${before} ${received === 1 ? 'is' : 'are'} below.`,
    );
  } else {
    const seconds = Math.round(((endedAt.value ?? 0) - (startedAt.value ?? 0)) / 1000);
    parts.push(`${frames(received)} in ${durationText(seconds)}.`);
  }
  if (gone > 0) parts.push(`The newest ${number(held)} are still here.`);
  if (lost) parts.push('This also happens when a phone locks or a computer goes to sleep.');
  parts.push(threadText(lost));
  return parts.filter(Boolean).join(' ');
}

/** After a capture: how it ended, and what to do with its frames. */
export function CaptureEnd() {
  const [asking, setAsking] = useState(false);
  const { held } = captureDecode.counts.value;
  const keep = () => setAsking(false);
  return (
    <div class={styles.status}>
      <h2 class={styles.state} tabIndex={-1} data-status>
        <StateChip compact={false} />
      </h2>
      <p class={styles.ending}>{endText()}</p>
      <div class={`${styles.actions} ${styles.ends}`}>
        <Button onClick={savePcap}>Save .pcap</Button>
        <Button
          variant="primary"
          onClick={() => {
            if (captureSession.unsaved.peek() && held > 0) setAsking(true);
            else newCapture();
          }}
        >
          New capture
        </Button>
      </div>
      <Modal
        open={asking}
        title="Discard these frames?"
        onClose={keep}
        footer={
          <>
            <Button onClick={keep}>Keep them</Button>
            <Button
              onClick={() => {
                savePcap();
                keep();
              }}
            >
              Save .pcap
            </Button>
            <Button variant="primary" onClick={newCapture}>
              Discard and continue
            </Button>
          </>
        }
      >
        <p>
          The {frames(held)} on this page {held === 1 ? 'is' : 'are'} not saved. A new capture
          replaces them.
        </p>
      </Modal>
    </div>
  );
}
