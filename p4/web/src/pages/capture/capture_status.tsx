import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { monotonicMs } from '../../lib/clock';
import { formatRemaining } from '../../lib/format';
import { status } from '../../state/board';
import { Button } from '../../ui/button';
import { Chip } from '../../ui/chip';
import { captureDecode } from './capture_decode';
import { captureSession, savePcap, stopCapture } from './capture_session';
import styles from './live_view.module.css';
import { number } from './texts';

/** The channel of the capture. The board knows it when it was left to the board. */
export const channelText = () =>
  captureSession.channel.value || String(status.value?.sniffer?.channel ?? '');

function TimeLeft() {
  const [now, setNow] = useState(() => monotonicMs());
  useEffect(() => {
    const timer = setInterval(() => setNow(monotonicMs()), 1000);
    return () => clearInterval(timer);
  }, []);
  const { startedAt, duration } = captureSession;
  const passed = Math.max(0, now - (startedAt.value ?? now)) / 1000;
  return <>{formatRemaining(duration.value - passed)}</>;
}

export function Fact({ label, children }: { label: string; children: ComponentChildren }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** The state of the capture in a word or two. */
export function StateChip({ compact }: { compact: boolean }) {
  const { phase, end, analyzer } = captureSession;
  if (phase.value === 'ended') {
    const early = end.value === 'radio_fault' || end.value === 'connection';
    return <Chip tone={early ? 'bad' : 'plain'}>{early ? 'Ended early' : 'Ended'}</Chip>;
  }
  if (analyzer.value !== 'stopped') return <Chip tone="ok">Live</Chip>;
  return <Chip tone="warn">{compact ? 'Not decoding' : 'Capturing, not decoding'}</Chip>;
}

function StopButton({ compact }: { compact: boolean }) {
  const [stopping, setStopping] = useState(false);
  const label = compact ? 'Stop' : 'Stop capture';
  return (
    <Button
      variant={captureSession.analyzer.value === 'stopped' ? 'plain' : 'primary'}
      aria-disabled={stopping}
      onClick={() => {
        if (stopping) return;
        setStopping(true);
        void stopCapture().finally(() => setStopping(false));
      }}
    >
      {stopping ? 'Stopping…' : label}
    </Button>
  );
}

/** The running capture: what it does, and the way to stop it. */
export function CaptureStatus({ compact }: { compact: boolean }) {
  return (
    <div class={styles.status} data-stays>
      <h2 class={styles.state} tabIndex={-1} data-status>
        <StateChip compact={compact} />
      </h2>
      {compact ? (
        <span class={styles.short}>
          Ch {channelText()}, <TimeLeft /> left
        </span>
      ) : (
        <dl class={styles.facts}>
          <Fact label="Channel">{channelText()}</Fact>
          <Fact label="Time left">
            <TimeLeft />
          </Fact>
          <Fact label="Frames">{number(captureDecode.counts.value.received)}</Fact>
          <Fact label="Dropped">{number(captureSession.drops.value)}</Fact>
        </dl>
      )}
      <div class={styles.actions}>
        {!compact && captureSession.analyzer.value !== 'stopped' && (
          <Button onClick={savePcap}>Save .pcap</Button>
        )}
        <StopButton compact={compact} />
      </div>
    </div>
  );
}
