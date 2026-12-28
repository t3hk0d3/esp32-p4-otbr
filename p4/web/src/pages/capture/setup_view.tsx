import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { PHONE_QUERY, useMedia } from '../../lib/media';
import { hrefFor } from '../../shell/nav';
import { auth } from '../../state/auth';
import { status } from '../../state/board';
import { operation } from '../../state/operation';
import { Button } from '../../ui/button';
import { CopyField } from '../../ui/copy_field';
import { Panel } from '../../ui/panel';
import { Segmented } from '../../ui/segmented';
import { AnalyzerBox } from './analyzer_box';
import { CaptureMessage } from './capture_message';
import { captureSession, startCapture } from './capture_session';
import { fileCaptureStarted } from './file_capture';
import { KeysPanel } from './keys_panel';
import { BAD_CHANNEL, captureUrl, LENGTHS, liveCommand, startBlock } from './logic';
import styles from './setup_view.module.css';

type Destination = 'page' | 'file' | 'wireshark';
const DESTINATIONS: { value: Destination; text: string }[] = [
  { value: 'page', text: 'On this page' },
  { value: 'file', text: 'In a file' },
  { value: 'wireshark', text: 'In Wireshark' },
];
const LENGTH_TEXT: Record<number, string> = { 30: '30 s', 60: '1 min', 600: '10 min', 3600: '1 h' };
const DEFAULT_LENGTH = 600;
const LONGEST = 3600;

/** What a person has chosen for the next capture. */
export type Choice = { destination: Destination; channel: string; duration: number };
export const FIRST_CHOICE: Choice = {
  destination: 'page',
  channel: '',
  duration: DEFAULT_LENGTH,
};

/** The download link of a capture into a file. */
function FileStart({ choice, focused }: { choice: Choice; focused: boolean }) {
  const link = useRef<HTMLAnchorElement>(null);
  const url = captureUrl(choice.channel, choice.duration);
  const busy = operation.value !== null;
  useLayoutEffect(() => {
    if (focused) link.current?.focus();
  }, []);

  const onStart = (e: MouseEvent) => {
    const problem = url ? startBlock(status.value) : BAD_CHANNEL;
    if (!busy && !problem) {
      fileCaptureStarted();
      return;
    }
    e.preventDefault();
    if (!busy) captureSession.line.value = { text: problem ?? '', error: true };
  };

  return (
    <>
      <a
        ref={link}
        class={styles.start}
        // Without a valid channel the click is blocked with a message.
        href={url ?? (captureUrl('', choice.duration) as string)}
        download="sniffer.pcap"
        aria-disabled={busy ? 'true' : undefined}
        onClick={onStart}
      >
        Start capture
      </a>
      <p class={styles.hint}>Your browser saves sniffer.pcap as the frames arrive.</p>
    </>
  );
}

/** The command that streams a capture into Wireshark. */
function WiresharkCommand({ choice }: { choice: Choice }) {
  const url = captureUrl(choice.channel, choice.duration);
  const authOn = auth.value?.enabled === true;
  return (
    <>
      <p class={styles.hint}>
        Run this command in a terminal on a computer with Wireshark. It starts the capture with the
        channel and length chosen above.
      </p>
      <div data-testid="capture-command">
        {url ? (
          <CopyField label="Command" value={liveCommand(location.host, url, authOn)} />
        ) : (
          <p class={styles.hint}>
            Enter a channel from 11 to 26, or leave it empty, to get the command.
          </p>
        )}
      </div>
      {authOn && (
        <p class={styles.hint}>
          Put a token with full control in place of &lt;token&gt;:{' '}
          <a href={hrefFor('security')}>Security</a>
        </p>
      )}
    </>
  );
}

/** The analyzer, and once it runs the start of a capture on this page. */
function PageStart({ choice, onSaveToFile }: { choice: Choice; onSaveToFile: () => void }) {
  const phone = useMedia(PHONE_QUERY);
  const group = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLDivElement>(null);
  const starting = captureSession.phase.value === 'starting';
  const ready = captureSession.load.value.state === 'loaded';
  // The start may restart the analyzer for the board's key: the pressed button stays.
  const offered = ready && (starting || captureSession.analyzer.value === 'running');
  const off = starting || operation.value !== null;

  const focusStart = () => button.current?.querySelector('button')?.focus();
  const hadFocus = button.current?.contains(document.activeElement) ?? false;
  useLayoutEffect(() => {
    if (!offered && hadFocus) group.current?.querySelector('button')?.focus();
  }, [offered]);

  return (
    <div ref={group}>
      <AnalyzerBox onSaveToFile={onSaveToFile} onReady={focusStart} />
      <div ref={button} class={styles.page}>
        {offered && (
          <>
            <p class={styles.hint}>
              {phone
                ? 'Keep this page open and the screen on. If the phone locks, frames get lost, and Thread can stay off until the time is up.'
                : 'Keep this tab open. Closing it ends the capture.'}
            </p>
            <Button
              variant="primary"
              aria-disabled={off}
              onClick={() => {
                if (!off) void startCapture(choice.channel, choice.duration);
              }}
            >
              {starting ? 'Starting…' : 'Start capture'}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

/** Before a capture: where its frames go, the channel and length, the analyzer and its keys. */
export function SetupView({
  choice,
  onChoice,
}: {
  choice: Choice;
  onChoice: (change: Partial<Choice>) => void;
}) {
  const channelId = useId();
  const badChannel = captureSession.line.value?.text === BAD_CHANNEL;
  /** Set by "Save to a file instead", whose button goes away. */
  const [focusFile, setFocusFile] = useState(false);
  const now = status.value;
  const starting = captureSession.phase.value === 'starting';
  const { destination, channel, duration } = choice;
  const threadChannel = now?.thread?.channel;

  return (
    <>
      <Panel title="Capture">
        <p class={styles.warn}>
          The Thread network of this board stops while a capture runs, because the radio only
          listens. Thread devices may not respond in Home Assistant until it ends. Then they
          reconnect.
        </p>
        <div class={styles.fields}>
          <Segmented
            label="Show the frames"
            showLabel
            options={DESTINATIONS}
            value={destination}
            disabled={starting}
            onChange={(value) => {
              setFocusFile(false);
              onChoice({ destination: value });
            }}
          />
          <div class={styles.numbers}>
            <div class={styles.channel}>
              <label class={styles.label} for={channelId}>
                Channel
              </label>
              <input
                id={channelId}
                aria-describedby={`${channelId}-hint`}
                type="text"
                inputMode="numeric"
                autocomplete="off"
                placeholder={threadChannel ? `auto (${threadChannel})` : 'auto'}
                value={channel}
                disabled={starting}
                aria-invalid={badChannel ? 'true' : undefined}
                onInput={(e) => {
                  if (badChannel) captureSession.line.value = null;
                  onChoice({ channel: e.currentTarget.value });
                }}
              />
            </div>
            <Segmented
              label="Length"
              showLabel
              options={LENGTHS.map((l) => ({ value: l, text: LENGTH_TEXT[l] ?? `${l} s` }))}
              value={duration}
              disabled={starting}
              onChange={(value) => onChoice({ duration: value })}
            />
          </div>
          <p class={styles.hint} id={`${channelId}-hint`}>
            Channel 11 to 26. Leave it empty for the Thread network's channel. You can stop early.
          </p>
          {destination === 'page' && duration === LONGEST && (
            <p class={styles.hint}>
              This page keeps at least the newest 20,000 frames, about half an hour on a busy
              network. To keep every frame, choose "In a file".
            </p>
          )}
        </div>
        {destination === 'page' && (
          <PageStart
            choice={choice}
            onSaveToFile={() => {
              setFocusFile(true);
              onChoice({ destination: 'file' });
            }}
          />
        )}
        {destination === 'file' && <FileStart choice={choice} focused={focusFile} />}
        {destination === 'wireshark' && <WiresharkCommand choice={choice} />}
        <CaptureMessage />
        {now?.sniffer?.ended_by_fault && (
          <p class={styles.warn}>The last capture was ended by a radio fault.</p>
        )}
      </Panel>
      {destination === 'page' && <KeysPanel />}
    </>
  );
}
