import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { monotonicMs } from '../../lib/clock';
import { PHONE_QUERY, useMedia } from '../../lib/media';
import { lastAnswerAt, status } from '../../state/board';
import { operation } from '../../state/operation';
import { Button } from '../../ui/button';
import { Panel } from '../../ui/panel';
import { Row } from '../../ui/row';
import { Announcer } from './announcer';
import { captureDecode } from './capture_decode';
import { CaptureMessage } from './capture_message';
import styles from './capture_page.module.css';
import { captureSession, stopCapture } from './capture_session';
import { LeaveDialog } from './leave_dialog';
import { frameOpen } from './leave_guard';
import { LiveView } from './live_view';
import { activeView, threadNotice } from './logic';
import { PhoneFrame } from './phone_view';
import { type Choice, FIRST_CHOICE, SetupView } from './setup_view';

/** Seconds since the store's last answer, ticking each second while a capture runs. */
function useSinceAnswer(running: boolean): number {
  const [now, setNow] = useState(() => monotonicMs());
  useEffect(() => {
    if (!running) return;
    setNow(monotonicMs());
    const t = setInterval(() => setNow(monotonicMs()), 1000);
    return () => clearInterval(t);
  }, [running]);
  const at = lastAnswerAt.value;
  return at === null ? 0 : Math.max(0, (now - at) / 1000);
}

/** Packet capture: the 802.15.4 frames on one channel, on this page, in a file or in Wireshark. */
export function CapturePage() {
  const s = status.value;
  const sn = s?.sniffer;
  const running = !!sn?.active;
  const [choice, setChoice] = useState<Choice>(FIRST_CHOICE);
  const since = useSinceAnswer(running);
  const notice = threadNotice(s);
  const active = running && sn ? activeView(sn, since) : null;
  const phase = captureSession.phase.value;
  const live = phase === 'capturing' || phase === 'ended';

  // "New capture" went away with the frames: the form takes the focus.
  const page = useRef<HTMLDivElement>(null);
  const wasLive = useRef(live);
  useLayoutEffect(() => {
    if (wasLive.current && !live) {
      const heading = page.current?.querySelector('h2');
      heading?.setAttribute('tabindex', '-1');
      heading?.focus();
    }
    wasLive.current = live;
  }, [live]);

  const phone = useMedia(PHONE_QUERY);
  const frame = phone && frameOpen.value ? captureDecode.selected.value : null;
  const returning = useRef(false);
  useLayoutEffect(() => {
    returning.current = frame !== null;
  });

  if (live)
    return (
      <div ref={page} class={`${styles.page} ${styles.live}`}>
        <Announcer key="announcer" />
        <LeaveDialog key="leave" />
        <h1 class={phone ? 'visually-hidden' : styles.title}>Packet capture</h1>
        {frame ? (
          <PhoneFrame frame={frame} />
        ) : (
          <LiveView compact={phone} returning={returning.current} />
        )}
      </div>
    );

  return (
    <div ref={page} class={styles.page}>
      <Announcer key="announcer" />
      <LeaveDialog key="leave" />
      <h1 class={styles.title}>Packet capture</h1>
      <p class={styles.lead}>
        Watch the 802.15.4 frames on one channel, or save them for Wireshark.
      </p>
      {notice && (
        <p class={styles.warn}>
          {notice.text} <a href={notice.href}>{notice.label}</a>
        </p>
      )}

      {active && phase === 'none' ? (
        <Panel title={active.title}>
          <span class={styles.bar} aria-hidden="true">
            <span class={styles.fill} style={{ width: `${active.pct}%` }} />
          </span>
          <Row label="Time left" value={active.left} />
          <Row label="Frames" value={active.frames} />
          <Row label="Dropped" value={active.drops} />
          <Button disabled={operation.value !== null} onClick={() => void stopCapture()}>
            Stop capture
          </Button>
          <CaptureMessage />
        </Panel>
      ) : (
        <SetupView
          choice={choice}
          onChoice={(change) => setChoice((before) => ({ ...before, ...change }))}
        />
      )}
    </div>
  );
}
