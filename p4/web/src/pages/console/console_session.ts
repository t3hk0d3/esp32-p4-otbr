import { type ReadonlySignal, signal } from '@preact/signals';
import { request } from '../../api/client';
import type { DeviceConsole, NodeInfo } from '../../api/types';
import { monotonicMs } from '../../lib/clock';
import { errorMessage } from '../../lib/errors';
import { refreshAuth } from '../../state/auth';
import { status } from '../../state/board';
import { locked } from '../../state/lock';
import { threadGate } from '../../state/thread_gate';
import {
  backoff,
  historyStep,
  MAX_LINES,
  NO_RADIO_RETRY_MS,
  normalise,
  noticeState,
  ownSession,
  type PillState,
  riskyReason,
  rowKind,
  SETTLE_MS,
  splitOutput,
} from './logic';

// One Thread console session over the board's WebSocket: no DOM here. The board has one session, the newest wins.
// The page makes a session when it opens and closes it when it is left, so a hidden page never holds the console
// or reconnects. A dropped connection reconnects by itself; a line that was waiting for its answer is never re-sent.

const PUT_TIMEOUT_MS = 5000;
/** The board closed the session because another one opened. */
const TAKEN_OVER = 4001;
/** The board closed the session because the console was turned off. */
const TURNED_OFF = 4003;
const NEEDS_LOGIN = '# The board needs a login. The console connects again after you log in.';

export type ConsoleRow = {
  id: number;
  kind: 'cmd' | 'line' | 'done' | 'err' | 'note';
  text: string;
};
/** What the connection button does now. */
export type ToggleAction = 'connect' | 'disconnect' | 'take-over';

export type ConsoleSession = {
  pill: ReadonlySignal<PillState>;
  /** "In use by <peer>", or ''. */
  where: ReadonlySignal<string>;
  rows: ReadonlySignal<ConsoleRow[]>;
  /** The socket is open: commands can be sent. */
  online: ReadonlySignal<boolean>;
  /** The console setting is off on the board. */
  off: ReadonlySignal<boolean>;
  toggle: ReadonlySignal<ToggleAction>;
  /** Why turning the console on or off failed; '' otherwise. */
  line: ReadonlySignal<string>;
  /** The Thread network's name, for the questions before a risky command. */
  network: ReadonlySignal<string | null>;
  /** The page opened: connect when the console is on and free, and a radio runs Thread. */
  open(): void;
  /** The page is left: close the session and stop everything. */
  close(): void;
  /** The connection button. */
  toggleConnection(): void;
  /** Sends a command; false when nothing was sent (not online, or an empty line). */
  send(line: string): boolean;
  /** Why this command asks first, or null. */
  risk(line: string): string | null;
  /** One step through the history; the value for the input. */
  recall(dir: 'up' | 'down'): string;
  turnOn(): Promise<void>;
  turnOff(): Promise<void>;
  clearRows(): void;
  rowsText(): string;
};

export function createConsoleSession(env: {
  WebSocket: typeof WebSocket;
  host: string;
}): ConsoleSession {
  const pill = signal<PillState>('disconnected');
  const where = signal('');
  const rows = signal<ConsoleRow[]>([]);
  const online = signal(false);
  const off = signal(false);
  const toggle = signal<ToggleAction>('connect');
  const line = signal('');
  const network = signal<string | null>(null);

  let ws: WebSocket | null = null;
  /** Set by Disconnect, a take-over, the console going off or the page closing: nothing reconnects then. */
  let userClosed = false;
  let closed = false;
  let attempts = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let settleTimer: ReturnType<typeof setTimeout> | undefined;
  let radioTimer: ReturnType<typeof setTimeout> | undefined;
  /** Bumped whenever a pending check or read must not act any more. */
  let epoch = 0;
  let openedAt: number | null = null;
  let sockOpened = false;
  /** NEEDS_LOGIN was said since the console last connected. */
  let loginSaid = false;
  /** The last read of the console setting was a 401. */
  let loginWanted = false;
  /** The line sent last that has no Done or Error yet, and the one before it. */
  let waiting: string | null = null;
  let before: string | null = null;
  let partial = '';
  let nextId = 0;
  const history: string[] = [];
  let hpos = -1;

  const add = (kind: ConsoleRow['kind'], text: string) => {
    const all = rows.value.concat({ id: nextId++, kind, text });
    rows.value = all.length > MAX_LINES ? all.slice(all.length - MAX_LINES) : all;
  };

  const addLines = (lines: string[]) => {
    if (lines.length === 0) return;
    const fresh = lines.map((text) => ({ id: nextId++, kind: rowKind(text), text }));
    for (const row of fresh)
      if (row.kind !== 'line') {
        waiting = null;
        before = null;
      }
    const all = rows.value.concat(fresh);
    rows.value = all.length > MAX_LINES ? all.slice(all.length - MAX_LINES) : all;
  };

  const clearTimers = () => {
    for (const t of [retryTimer, settleTimer, radioTimer]) if (t !== undefined) clearTimeout(t);
    retryTimer = settleTimer = radioTimer = undefined;
    epoch += 1;
  };

  const pending = () =>
    retryTimer !== undefined || settleTimer !== undefined || radioTimer !== undefined;

  const idle = (state: PillState, action: ToggleAction = 'connect') => {
    pill.value = state;
    online.value = false;
    toggle.value = action;
  };

  const radioDown = () => threadGate(status.value, 'radio') !== null;

  /**
   * Says once that a login is needed, if it is. The browser does not say with which status a handshake was refused, so
   * the board is asked. The retries go on, so the console connects after the login.
   */
  const explainLogin = async (): Promise<void> => {
    await refreshAuth();
    if (!locked.peek() || closed || loginSaid) return;
    loginSaid = true;
    add('note', NEEDS_LOGIN);
  };

  const readConsole = async (): Promise<DeviceConsole | null> => {
    const r = await request<DeviceConsole>('GET', '/device/console');
    loginWanted = !r.ok && r.status === 401;
    if (loginWanted) void explainLogin();
    return r.ok && r.data !== null && typeof r.data === 'object' ? r.data : null;
  };

  const inUse = (peer: string) => {
    attempts = 0;
    where.value = `In use by ${peer}`;
    idle('in-use', 'take-over');
  };

  const turnedOff = () => {
    attempts = 0;
    off.value = true;
    idle('off');
  };

  function waitForRadio(): void {
    idle('not-running', 'disconnect');
    radioTimer = setTimeout(() => {
      radioTimer = undefined;
      if (radioDown()) waitForRadio();
      else void loadConsole();
    }, NO_RADIO_RETRY_MS);
  }

  /** Reads the console setting (also without a radio, so "off" shows as off), then connects or waits. */
  async function loadConsole(): Promise<void> {
    const mine = epoch;
    // The network name only words the warnings. Thread REST is not asked while Thread does not run (a capture).
    if (threadGate(status.value, 'running') === null)
      void request<NodeInfo>('GET', '/node').then((r) => {
        if (r.ok && typeof r.data?.networkName === 'string') network.value = r.data.networkName;
      });
    const c = await readConsole();
    if (mine !== epoch || closed) return;
    if (!c) {
      if (loginWanted) retry();
      else if (radioDown()) waitForRadio();
      else idle('disconnected');
      return;
    }
    if (!c.enabled) {
      turnedOff();
      return;
    }
    off.value = false;
    if (radioDown()) {
      waitForRadio();
      return;
    }
    if (!c.session) {
      connect();
      return;
    }
    // A session exists: it may be this page's own from before a reload, still closing.
    pill.value = 'connecting';
    toggle.value = 'disconnect';
    settleTimer = setTimeout(async () => {
      settleTimer = undefined;
      const again = await readConsole();
      if (mine !== epoch || closed) return;
      if (!again) idle('disconnected');
      else if (!again.enabled) turnedOff();
      else if (again.session) inUse(again.session.peer);
      else connect();
    }, SETTLE_MS);
  }

  function onNotice(text: string): void {
    add('note', text);
    const state = noticeState(text);
    if (state === 'busy' || state === 'too-long' || state === 'not-running') {
      // The line sent last was refused: the one before it is still the one that waits.
      waiting = before;
      before = null;
    }
    if (state === 'connected' || state === 'not-running') {
      attempts = 0;
      pill.value = state;
    } else if (state === 'taken-over' || state === 'off') {
      userClosed = true;
      pill.value = state;
      if (state === 'off') off.value = true;
    }
  }

  function onClose(code: number): void {
    ws = null;
    if (partial !== '') {
      addLines([partial]);
      partial = '';
    }
    if (waiting !== null)
      add(
        'note',
        `# "${waiting}" got no answer before the connection dropped; it was not sent again`,
      );
    waiting = null;
    before = null;
    online.value = false;
    if (code === TAKEN_OVER || code === TURNED_OFF) userClosed = true;
    if (userClosed) {
      if (code === TAKEN_OVER) pill.value = 'taken-over';
      else if (code === TURNED_OFF) {
        pill.value = 'off';
        off.value = true;
      } else if (pill.value === 'connected' || pill.value === 'connecting')
        pill.value = 'disconnected';
      toggle.value = 'connect';
      return;
    }
    if (!sockOpened) void explainLogin();
    if (sockOpened || !radioDown()) retry();
    else waitForRadio();
  }

  function retry(): void {
    attempts += 1;
    pill.value = 'reconnecting';
    toggle.value = 'disconnect';
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      void reconnect();
    }, backoff(attempts));
  }

  async function reconnect(): Promise<void> {
    const mine = epoch;
    const c = await readConsole();
    if (mine !== epoch || closed) return;
    if (!c) {
      retry();
      return;
    }
    if (!c.enabled) {
      turnedOff();
      return;
    }
    const openedAgoS =
      openedAt === null ? Number.POSITIVE_INFINITY : (monotonicMs() - openedAt) / 1000;
    if (c.session && !ownSession(c.session.since_s, openedAgoS)) inUse(c.session.peer);
    else connect();
  }

  function connect(): void {
    if (closed) return;
    userClosed = false;
    clearTimers();
    pill.value = attempts > 0 ? 'reconnecting' : 'connecting';
    where.value = '';
    toggle.value = 'disconnect';
    sockOpened = false;
    partial = '';
    const sock = new env.WebSocket(`ws://${env.host}/device/console/ws`);
    ws = sock;
    sock.onopen = () => {
      if (sock !== ws) return;
      openedAt = monotonicMs();
      sockOpened = true;
      loginSaid = false;
      online.value = true;
    };
    sock.onmessage = (ev) => {
      if (sock !== ws) return;
      const frame = String(ev.data);
      if (frame.startsWith('# ')) {
        onNotice(frame);
        return;
      }
      const out = splitOutput(partial, frame);
      partial = out.partial;
      addLines(out.lines);
    };
    sock.onclose = (ev) => {
      if (sock === ws) onClose(ev.code);
    };
  }

  function disconnect(): void {
    userClosed = true;
    clearTimers();
    const sock = ws;
    if (sock) {
      onClose(1000);
      sock.close(1000);
    }
    idle('disconnected');
  }

  async function setEnabled(enabled: boolean): Promise<boolean> {
    line.value = '';
    const r = await request<DeviceConsole>('PUT', '/device/console', {
      body: { enabled },
      timeoutMs: PUT_TIMEOUT_MS,
    });
    if (!r.ok) line.value = errorMessage(r);
    return r.ok;
  }

  return {
    pill,
    where,
    rows,
    online,
    off,
    toggle,
    line,
    network,
    open() {
      closed = false;
      idle(radioDown() ? 'not-running' : 'disconnected');
      void loadConsole();
    },
    close() {
      closed = true;
      disconnect();
    },
    toggleConnection() {
      if (ws || pending()) disconnect();
      else connect();
    },
    send(text) {
      const cmd = normalise(text);
      if (!cmd || !ws || !online.value) return false;
      ws.send(cmd);
      add('cmd', `> ${cmd}`);
      if (history.at(-1) !== cmd) history.push(cmd);
      hpos = -1;
      before = waiting;
      waiting = cmd;
      return true;
    },
    risk: (text) => riskyReason(text, network.value),
    recall(dir) {
      const step = historyStep(history, hpos, dir);
      hpos = step.pos;
      return step.value;
    },
    async turnOn() {
      if (!(await setEnabled(true))) return;
      off.value = false;
      if (radioDown()) waitForRadio();
      else connect();
    },
    async turnOff() {
      if (!(await setEnabled(false))) return;
      // The board closes the session with 4003; do not wait for it.
      disconnect();
      turnedOff();
    },
    clearRows() {
      rows.value = [];
    },
    rowsText: () => rows.value.map((r) => r.text).join('\n'),
  };
}
