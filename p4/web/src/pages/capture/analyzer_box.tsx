import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { Button } from '../../ui/button';
import { Chip } from '../../ui/chip';
import styles from './analyzer_box.module.css';
import { ANALYZER_BYTES } from './analyzer_files';
import type { LoadFailure } from './analyzer_types';
import {
  cancelLoad,
  captureSession,
  type LoadState,
  loadAnalyzer,
  restartAnalyzer,
} from './capture_session';

const CDN = 'cdn.jsdelivr.net';
const MB = 1_000_000;
const SIZE = `${Math.round(ANALYZER_BYTES / MB)} MB`;

type BoxProps = {
  title: string;
  chip: { tone: 'ok' | 'warn' | 'bad' | 'plain'; text: string };
  children: ComponentChildren;
};

function Head({ title, chip }: Omit<BoxProps, 'children'>) {
  return (
    <div class={styles.head}>
      {/* An error's title takes the focus when the button that led to it is gone. */}
      <h3 class={styles.title} tabIndex={-1}>
        {title}
      </h3>
      <Chip tone={chip.tone}>{chip.text}</Chip>
    </div>
  );
}

function NotLoaded() {
  return (
    <>
      <Head title="Packet analyzer" chip={{ tone: 'plain', text: 'Not loaded' }} />
      <p class={styles.muted}>
        Showing frames on this page needs the packet analyzer. It is a {SIZE} download from {CDN},
        and it only starts when you press the button. Your browser needs internet access for it. The
        board does not.
      </p>
      <Button variant="primary" onClick={() => void loadAnalyzer()}>
        Load packet analyzer
      </Button>
    </>
  );
}

function Loading({ load }: { load: Extract<LoadState, { state: 'loading' | 'starting' }> }) {
  const starting = load.state === 'starting';
  const done = starting ? ANALYZER_BYTES : load.done;
  const amount = `${Math.floor(done / MB)} of ${SIZE}`;
  const percent = Math.min(100, Math.round((done * 100) / ANALYZER_BYTES));
  return (
    <>
      <Head title="Packet analyzer" chip={{ tone: 'warn', text: 'Loading' }} />
      <div
        class={styles.bar}
        role="progressbar"
        aria-label="Download"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={amount}
      >
        <span class={styles.fill} style={{ width: `${percent}%` }} />
      </div>
      <div class={styles.progress}>
        <span class="tabular">
          {starting ? 'Downloaded. Starting the analyzer…' : `${amount} from ${CDN}`}
        </span>
        <Button onClick={cancelLoad}>Cancel</Button>
      </div>
      <p class={styles.muted}>
        When it is loaded, you can start the capture. The Thread network keeps running.
      </p>
    </>
  );
}

const SAFE = 'No capture has started, and the Thread network keeps running.';
const FILE_NEEDS_NONE = 'You can also save the capture to a file, which needs no internet access.';

function failureText(failure: LoadFailure): { title: string; text: ComponentChildren } {
  if (failure.kind === 'refused')
    return {
      title: 'The packet analyzer was refused',
      text: (
        <p>
          The file from {CDN} is not the one this firmware expects, so your browser did not run it.{' '}
          <strong>{SAFE}</strong>
        </p>
      ),
    };
  if (failure.kind === 'unsupported')
    return {
      title: 'This browser cannot run the packet analyzer',
      text: (
        <>
          <p>
            It may be too old, or the device has too little free memory. <strong>{SAFE}</strong>
          </p>
          <p>Close other tabs, reload this page and try again.</p>
        </>
      ),
    };
  return {
    title: 'The packet analyzer could not be loaded',
    text: (
      <>
        <p>
          {failure.status === undefined
            ? `Your browser got no answer from ${CDN}.`
            : `${CDN} answered with an error (HTTP ${failure.status}).`}{' '}
          <strong>{SAFE}</strong>
        </p>
        <p>
          {failure.status === undefined
            ? `Check that this device has internet access and that no firewall or ad blocker blocks ${CDN}.`
            : 'Try again in a few minutes.'}{' '}
          {FILE_NEEDS_NONE}
        </p>
      </>
    ),
  };
}

function Failed({ failure, onSaveToFile }: { failure: LoadFailure; onSaveToFile: () => void }) {
  const { title, text } = failureText(failure);
  return (
    <>
      <Head title={title} chip={{ tone: 'bad', text: 'Not loaded' }} />
      {text}
      <div class={styles.buttons}>
        {failure.kind !== 'unsupported' && (
          <Button variant="primary" onClick={() => void loadAnalyzer()}>
            Try again
          </Button>
        )}
        <Button onClick={onSaveToFile}>Save to a file instead</Button>
      </div>
      <details class={styles.details}>
        <summary>Details</summary>
        <pre class={styles.detail}>{failure.detail}</pre>
      </details>
    </>
  );
}

function Loaded() {
  return (
    <>
      <Head title="Packet analyzer" chip={{ tone: 'ok', text: 'Loaded' }} />
      <p class={styles.muted}>It stays loaded until you close or reload this tab.</p>
    </>
  );
}

function Stopped({ restarting }: { restarting: boolean }) {
  return (
    <>
      <Head
        title="Packet analyzer"
        chip={restarting ? { tone: 'warn', text: 'Starting' } : { tone: 'bad', text: 'Stopped' }}
      />
      <p>
        {restarting
          ? 'Starting the analyzer…'
          : 'The packet analyzer has stopped. Restart it to start a capture.'}
      </p>
      <Button
        variant="primary"
        aria-disabled={restarting}
        onClick={() => {
          if (!restarting) void restartAnalyzer();
        }}
      >
        Restart analyzer
      </Button>
    </>
  );
}

type View = 'idle' | 'loading' | 'failed' | 'loaded' | 'stopped';

/**
 * The packet analyzer before a capture: loading it, only on a press, and what went wrong. When a pressed button goes
 * away, focus goes to what replaced it; `onReady` takes it once the analyzer runs.
 */
export function AnalyzerBox({
  onSaveToFile,
  onReady,
}: {
  onSaveToFile: () => void;
  onReady: () => void;
}) {
  const load = captureSession.load.value;
  const analyzer = captureSession.analyzer.value;
  const box = useRef<HTMLDivElement>(null);
  let view: View;
  if (load.state === 'starting') view = 'loading';
  else if (load.state !== 'loaded') view = load.state;
  else view = analyzer === 'running' ? 'loaded' : 'stopped';

  // Taken while rendering: the change below removes the button that has the focus.
  const hadFocus = box.current?.contains(document.activeElement) ?? false;
  const shown = useRef(view);
  useLayoutEffect(() => {
    if (shown.current === view) return;
    shown.current = view;
    if (!hadFocus) return;
    if (view === 'loaded') onReady();
    else box.current?.querySelector<HTMLElement>(view === 'failed' ? 'h3' : 'button')?.focus();
  }, [view]);

  return (
    <div
      ref={box}
      class={`${styles.box} ${load.state === 'failed' ? styles.failed : ''}`}
      data-testid="analyzer-box"
    >
      {/* A key for each view: no button turns into another one under a finger. */}
      <div key={view} class={styles.view}>
        {load.state === 'idle' && <NotLoaded />}
        {(load.state === 'loading' || load.state === 'starting') && <Loading load={load} />}
        {load.state === 'failed' && <Failed failure={load.failure} onSaveToFile={onSaveToFile} />}
        {view === 'loaded' && <Loaded />}
        {view === 'stopped' && <Stopped restarting={analyzer === 'restarting'} />}
      </div>
    </div>
  );
}
