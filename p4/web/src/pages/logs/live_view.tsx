import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { copyText } from '../../lib/copy';
import { Button } from '../../ui/button';
import { Chip } from '../../ui/chip';
import { createLiveLog, type LiveState, type StoredLine } from './live_log';
import { levelName, levelsUpTo } from './logic';
import styles from './logs_page.module.css';

const COPY_RESET_MS = 2000;
const PILL: Record<LiveState, { text: string; tone: 'ok' | 'warn' | 'plain' }> = {
  disconnected: { text: 'Disconnected', tone: 'plain' },
  connecting: { text: 'Connecting', tone: 'warn' },
  connected: { text: 'Connected', tone: 'ok' },
};

function Line({ l }: { l: StoredLine }) {
  if (l.notice)
    return (
      <div class={styles.notice} data-notice="true">
        {l.text}
      </div>
    );
  if (!l.head) return <div>{l.text}</div>;
  return (
    <div class={styles.line} data-level={l.level ?? undefined}>
      {l.head}
      <span class={styles.tag}>{l.tag}</span>
      {`: ${l.body}`}
    </div>
  );
}

/** The live log: lines from the moment you connect, at this viewer's level. */
export function LiveView({ maxLevel }: { maxLevel: string | null }) {
  const log = useMemo(
    () => createLiveLog({ WebSocket: globalThis.WebSocket, host: location.host }),
    [],
  );
  useEffect(() => () => log.disconnect(), [log]);

  const levels = levelsUpTo(maxLevel).filter((l) => l !== 'off');
  const [level, setLevel] = useState('info');
  const [paused, setPaused] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const outRef = useRef<HTMLDivElement>(null);

  const state = log.state.value;
  const all = log.lines.value;
  const shown = log.shown.value;
  const filter = log.filter.value;

  // Follow the newest line unless paused: once per flush.
  useEffect(() => {
    const el = outRef.current;
    if (el && !paused) el.scrollTop = el.scrollHeight;
  }, [shown, paused, fullscreen]);

  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFullscreen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [fullscreen]);

  useEffect(() => {
    if (copied === null) return;
    const t = setTimeout(() => setCopied(null), COPY_RESET_MS);
    return () => clearTimeout(t);
  }, [copied]);

  const copyAll = async () => {
    const r = await copyText(log.lines.value.map((l) => l.text).join('\n'), document, navigator);
    setCopied(r === 'failed' ? 'Copy failed' : 'Copied');
  };

  const count = `${filter ? `${shown.length} of ${all.length}` : all.length} lines${paused ? ' · paused' : ''}`;
  const pill = PILL[state];

  return (
    <section
      class={styles.live}
      aria-labelledby="live-title"
      data-fullscreen={fullscreen ? 'true' : undefined}
    >
      <div class={styles.liveHead}>
        <h2 id="live-title" class={styles.cardTitle}>
          Live
        </h2>
        <span role="status">
          <Chip tone={pill.tone}>{pill.text}</Chip>
        </span>
        <Button
          variant={state === 'disconnected' ? 'primary' : 'plain'}
          onClick={() => (state === 'disconnected' ? log.connect(level) : log.disconnect())}
        >
          {state === 'disconnected' ? 'Connect' : 'Disconnect'}
        </Button>
        <label class={styles.inline}>
          Level{' '}
          <select
            value={level}
            onChange={(e) => {
              const v = (e.currentTarget as HTMLSelectElement).value;
              setLevel(v);
              log.setLevel(v);
            }}
          >
            {levels.map((l) => (
              <option key={l} value={l}>
                {levelName(l)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div class={styles.liveTools}>
        <Button variant={paused ? 'primary' : 'plain'} onClick={() => setPaused(!paused)}>
          {paused ? 'Resume' : 'Pause'}
        </Button>
        <Button onClick={() => log.clear()}>Clear</Button>
        <Button onClick={() => void copyAll()}>{copied ?? 'Copy all'}</Button>
        <input
          class={styles.filter}
          type="search"
          placeholder="filter..."
          aria-label="Filter lines"
          value={filter}
          onInput={(e) => log.setFilter((e.currentTarget as HTMLInputElement).value)}
        />
        <span class={styles.count}>{count}</span>
        <Button onClick={() => setFullscreen(!fullscreen)}>
          {fullscreen ? 'Exit fullscreen' : '⛶ Fullscreen'}
        </Button>
      </div>
      <div ref={outRef} class={styles.out} role="log" aria-live="off" aria-label="Live log">
        {shown.map((l) => (
          <Line key={l.id} l={l} />
        ))}
      </div>
      <p class={styles.hint}>
        Lines from the moment you connect; nothing is kept on the board. The level is yours: other
        viewers choose their own. At most 2 viewers at a time. From a shell:{' '}
        <code>{"websocat 'ws://<board>/device/logging/ws?level=debug'"}</code>
      </p>
    </section>
  );
}
