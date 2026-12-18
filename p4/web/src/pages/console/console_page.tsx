import { useEffect, useMemo, useState } from 'preact/hooks';
import { type CopyResult, copyMessage, copyText } from '../../lib/copy';
import { Button } from '../../ui/button';
import { Chip } from '../../ui/chip';
import { ConfirmDialog } from '../../ui/confirm_dialog';
import { MessageLine } from '../../ui/message_line';
import { ThreadGate } from '../../ui/thread_gate';
import styles from './console_page.module.css';
import { createConsoleSession, type ToggleAction } from './console_session';
import { ConsoleView } from './console_view';
import { CHIPS, normalise, PILLS } from './logic';

const COPY_RESET_MS = 2000;
const TOGGLE_TEXT: Record<ToggleAction, string> = {
  connect: 'Connect',
  disconnect: 'Disconnect',
  'take-over': 'Take over',
};

/**
 * The Thread console: OpenThread's CLI on the running stack, over the board's WebSocket. The board has one session;
 * this page holds it only while it is open, and gives it back when it is left.
 */
export function ConsolePage() {
  const session = useMemo(
    () => createConsoleSession({ WebSocket: globalThis.WebSocket, host: location.host }),
    [],
  );
  useEffect(() => {
    session.open();
    // A full-page navigation can keep this page in the browser's back/forward cache with its socket open, and the
    // board would list the session until the tab closes. So the session ends when the page is hidden, and starts
    // again when the page comes back from that cache.
    const onHide = () => session.close();
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) session.open();
    };
    addEventListener('pagehide', onHide);
    addEventListener('pageshow', onShow);
    return () => {
      removeEventListener('pagehide', onHide);
      removeEventListener('pageshow', onShow);
      session.close();
    };
  }, [session]);

  const [command, setCommand] = useState('');
  const [asking, setAsking] = useState<{ cmd: string; reason: string } | null>(null);
  const [copied, setCopied] = useState<CopyResult | null>(null);
  const pill = PILLS[session.pill.value];
  const online = session.online.value;
  const off = session.off.value;
  const where = session.where.value;

  useEffect(() => {
    if (copied === null) return;
    const timer = setTimeout(() => setCopied(null), COPY_RESET_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  /** Runs a typed line or a chip: a risky command asks first and keeps what is typed. */
  const run = (text: string) => {
    const cmd = normalise(text);
    if (!cmd || !online) return;
    const reason = session.risk(cmd);
    if (reason) setAsking({ cmd, reason });
    else if (session.send(cmd)) setCommand('');
  };

  return (
    <div class={styles.page}>
      <h1 class={styles.title}>Console</h1>
      <p class={styles.lead}>
        OpenThread CLI on the running stack. The board stays a border router while you use it.
      </p>
      <ThreadGate level="radio">{null}</ThreadGate>

      {off && (
        <section class={styles.offCard} aria-label="Console setting">
          <p class={styles.text}>
            The console is off. While it is on, anyone who can open this page can run OpenThread
            commands on the board.
          </p>
          <Button variant="primary" onClick={() => void session.turnOn()}>
            Turn the console on
          </Button>
        </section>
      )}

      <section class={styles.card} aria-label="Console session">
        <div class={styles.head}>
          <span data-testid="console-pill" role="status">
            <Chip tone={pill.tone}>{pill.text}</Chip>
          </span>
          <Button disabled={off} onClick={() => session.toggleConnection()}>
            {TOGGLE_TEXT[session.toggle.value]}
          </Button>
          {where && <span class={styles.hint}>{where}</span>}
          <span class={styles.spacer} />
          <span class={styles.hint} role="status">
            {copyMessage(copied)}
          </span>
          <Button onClick={() => session.clearRows()}>Clear</Button>
          <Button
            onClick={async () => setCopied(await copyText(session.rowsText(), document, navigator))}
          >
            Copy all
          </Button>
        </div>

        <ConsoleView rows={session.rows.value} />

        <fieldset class={styles.chips} aria-label="Quick commands">
          {CHIPS.map((c) => (
            <button
              key={c}
              type="button"
              class={styles.chip}
              disabled={!online}
              onClick={() => run(c)}
            >
              {c}
            </button>
          ))}
        </fieldset>

        <form
          class={styles.inputRow}
          onSubmit={(e) => {
            e.preventDefault();
            run(command);
          }}
        >
          <span class={styles.prompt} aria-hidden="true">
            &gt;
          </span>
          <input
            type="text"
            class={styles.input}
            aria-label="Command"
            autocomplete="off"
            autocapitalize="off"
            spellcheck={false}
            enterkeyhint="send"
            placeholder="OpenThread command, e.g. state"
            value={command}
            disabled={!online}
            onInput={(e) => setCommand(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
              e.preventDefault();
              setCommand(session.recall(e.key === 'ArrowUp' ? 'up' : 'down'));
            }}
          />
          <Button variant="primary" disabled={!online} onClick={() => run(command)}>
            Run
          </Button>
        </form>
        <p class={styles.hint}>
          Commands that can take the network down (<code>factoryreset</code>, <code>dataset …</code>
          , <code>thread stop</code>, <code>ifconfig down</code>, <code>reset</code>) ask before
          they run. From a shell: <code>websocat ws://&lt;board&gt;/device/console/ws</code>
        </p>
        <MessageLine text={session.line.value} tone="error" />
        {!off && (
          <div class={styles.foot}>
            <Button onClick={() => void session.turnOff()}>Turn the console off</Button>
            <span class={styles.hint}>
              While it is on, anyone who can open this page can run OpenThread commands on the
              board.
            </span>
          </div>
        )}
      </section>

      <ConfirmDialog
        open={asking !== null}
        title={`Run ${asking?.cmd ?? ''}?`}
        confirmLabel="Run it"
        onCancel={() => setAsking(null)}
        onConfirm={() => {
          const cmd = asking?.cmd;
          setAsking(null);
          if (cmd && session.send(cmd)) setCommand('');
        }}
      >
        <p>{asking?.reason}</p>
      </ConfirmDialog>
    </div>
  );
}
