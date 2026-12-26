import { useEffect, useState } from 'preact/hooks';
import { monotonicMs } from '../../lib/clock';
import { hrefFor } from '../../shell/nav';
import { auth } from '../../state/auth';
import { lastAnswerAt, status } from '../../state/board';
import { operation } from '../../state/operation';
import { Button } from '../../ui/button';
import { CopyField } from '../../ui/copy_field';
import { Field } from '../../ui/field';
import { MessageLine } from '../../ui/message_line';
import { Panel } from '../../ui/panel';
import { Row } from '../../ui/row';
import { Segmented } from '../../ui/segmented';
import styles from './capture_page.module.css';
import { captureStarted, captureState, showError, stopCapture } from './capture_state';
import { activeView, captureUrl, LENGTHS, liveCommand, startBlock, threadNotice } from './logic';

const LENGTH_TEXT: Record<number, string> = { 30: '30 s', 60: '1 min', 600: '10 min', 3600: '1 h' };
const BAD_CHANNEL = 'The channel must be empty or 11 to 26.';
const COMMAND_HINT = 'Enter a channel from 11 to 26, or leave it empty, to get the command.';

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

/**
 * Packet capture: records the 802.15.4 frames on one channel into a pcap file. Start is a download link; the state
 * comes from the board store's /device/status.
 */
export function CapturePage() {
  const s = status.value;
  const sn = s?.sniffer;
  const running = !!sn?.active;
  const busy = operation.value !== null;
  const [channel, setChannel] = useState('');
  const [duration, setDuration] = useState(60);
  // An invalid channel keeps the last valid link: the click is blocked with a message instead.
  const [lastUrl, setLastUrl] = useState(captureUrl('', 60) as string);
  const url = captureUrl(channel, duration);
  useEffect(() => {
    if (url) setLastUrl(url);
  }, [url]);
  const since = useSinceAnswer(running);
  const notice = threadNotice(s);
  const line = captureState.line.value;
  const authOn = auth.value?.enabled === true;

  const onStart = (e: MouseEvent) => {
    if (busy) {
      e.preventDefault();
      return;
    }
    if (!url) {
      e.preventDefault();
      showError(BAD_CHANNEL);
      return;
    }
    const block = startBlock(s);
    if (block) {
      e.preventDefault();
      showError(block);
      return;
    }
    (e.currentTarget as HTMLAnchorElement).href = url;
    captureStarted();
  };

  const active = running && sn ? activeView(sn, since) : null;

  return (
    <div class={styles.page}>
      <h1 class={styles.title}>Packet capture</h1>
      <p class={styles.lead}>
        Records the 802.15.4 frames on one channel into a pcap file you can open in Wireshark.
      </p>
      {notice && (
        <p class={styles.warn}>
          {notice.text} <a href={notice.href}>{notice.label}</a>
        </p>
      )}

      {active ? (
        <Panel title={active.title}>
          <span class={styles.bar} aria-hidden="true">
            <span class={styles.fill} style={{ width: `${active.pct}%` }} />
          </span>
          <Row label="Time left" value={active.left} />
          <Row label="Frames" value={active.frames} />
          <Row label="Dropped" value={active.drops} />
          <Button disabled={busy} onClick={() => void stopCapture()}>
            Stop capture
          </Button>
        </Panel>
      ) : (
        <Panel title="Capture">
          <p class={styles.warn}>
            The Thread network stops while a capture runs, because the radio only listens. Devices
            reconnect when it ends.
          </p>
          <Field label="Channel" hint="11 to 26. Leave empty for the Thread network's channel.">
            <input
              class={styles.input}
              type="text"
              inputMode="numeric"
              placeholder="auto"
              value={channel}
              onInput={(e) => setChannel((e.currentTarget as HTMLInputElement).value)}
            />
          </Field>
          <div class={styles.length}>
            <Segmented
              label="Length"
              options={LENGTHS.map((l) => ({ value: l, text: LENGTH_TEXT[l] ?? `${l} s` }))}
              value={duration}
              onChange={setDuration}
            />
            <p class={styles.hint}>You can stop it early.</p>
          </div>
          <a
            class={styles.start}
            href={url ?? lastUrl}
            download="sniffer.pcap"
            aria-disabled={busy ? 'true' : undefined}
            onClick={onStart}
          >
            Start capture
          </a>
          <p class={styles.hint}>Your browser saves sniffer.pcap as the frames arrive.</p>
          {sn?.ended_by_fault && (
            <p class={styles.warn}>The last capture was ended by a radio fault.</p>
          )}
        </Panel>
      )}
      <div data-testid="capture-message">
        <MessageLine text={line.text} tone={line.tone} />
      </div>

      <Panel title="Watch live in Wireshark">
        <p class={styles.hint}>
          Stream the capture straight into Wireshark from a terminal instead of saving a file. The
          command uses the channel and length chosen above.
        </p>
        <div data-testid="capture-command">
          {url ? (
            <CopyField label="Command" value={liveCommand(location.host, url, authOn)} />
          ) : (
            <p class={styles.hint}>{COMMAND_HINT}</p>
          )}
        </div>
        {authOn && (
          <p class={styles.hint}>
            Put a token with full control in place of &lt;token&gt;:{' '}
            <a href={hrefFor('security')}>Security</a>
          </p>
        )}
      </Panel>
    </div>
  );
}
