import { computed, type ReadonlySignal, signal } from '@preact/signals';
import { request } from '../../api/client';
import type { DeviceLogging } from '../../api/types';
import { refreshAuth } from '../../state/auth';
import { locked } from '../../state/lock';
import {
  classify,
  FILTER_MS,
  FLUSH_MS,
  type LogLine,
  MAX_LINES,
  MAX_VIEWERS,
  matches,
} from './logic';

// The live log over the board's WebSocket: no DOM here. Frames are flushed into `lines` at most every FLUSH_MS as one
// batch; the buffer keeps the last MAX_LINES. There is no automatic reconnect.

export type LiveState = 'disconnected' | 'connecting' | 'connected';
export type StoredLine = LogLine & { id: number };

export type LiveLog = {
  state: ReadonlySignal<LiveState>;
  lines: ReadonlySignal<StoredLine[]>;
  /** The lines the filter lets through (notices always). */
  shown: ReadonlySignal<StoredLine[]>;
  filter: ReadonlySignal<string>;
  connect(level: string): void;
  disconnect(): void;
  setLevel(level: string): void;
  clear(): void;
  setFilter(text: string): void;
};

const TOO_MANY = (n: number) =>
  `# Refused: too many viewers (${n} of ${MAX_VIEWERS}). Close another live log, then connect again.`;

export function createLiveLog(env: { WebSocket: typeof WebSocket; host: string }): LiveLog {
  const state = signal<LiveState>('disconnected');
  const lines = signal<StoredLine[]>([]);
  const filter = signal('');
  const needle = signal('');
  let ws: WebSocket | null = null;
  let opened = false;
  let level = 'info';
  let urlLevel = 'info';
  let nextId = 0;
  let fresh: StoredLine[] = [];
  let flushTimer: ReturnType<typeof setTimeout> | undefined;
  let filterTimer: ReturnType<typeof setTimeout> | undefined;

  const flush = () => {
    flushTimer = undefined;
    if (fresh.length === 0) return;
    const all = lines.value.concat(fresh);
    fresh = [];
    lines.value = all.length > MAX_LINES ? all.slice(all.length - MAX_LINES) : all;
  };

  const add = (frame: string) => {
    fresh.push({ ...classify(frame), id: nextId++ });
    if (flushTimer === undefined) flushTimer = setTimeout(flush, FLUSH_MS);
  };

  const ended = () => {
    ws = null;
    opened = false;
    state.value = 'disconnected';
  };

  /** The browser does not say with which status a handshake was refused, so the board is asked. */
  async function explainRefusal() {
    await refreshAuth();
    if (locked.peek()) {
      add('# Refused: the board needs a login. Log in, then connect again.');
      return;
    }
    const r = await request<DeviceLogging>('GET', '/device/logging');
    if (!r.ok && r.status === 403)
      add('# Refused: this network interface does not serve the device API.');
    else if (r.ok && (r.data?.viewers ?? 0) >= MAX_VIEWERS)
      add(TOO_MANY(r.data?.viewers ?? MAX_VIEWERS));
    else add('# Could not connect to the live log.');
  }

  const shown = computed(() => {
    const n = needle.value;
    const all = lines.value;
    return n ? all.filter((l) => matches(l, n)) : all;
  });

  return {
    state,
    lines,
    shown,
    filter,
    connect(lv: string) {
      if (ws) return;
      level = lv;
      urlLevel = lv;
      const sock = new env.WebSocket(
        `ws://${env.host}/device/logging/ws?level=${encodeURIComponent(lv)}`,
      );
      ws = sock;
      opened = false;
      state.value = 'connecting';
      sock.onopen = () => {
        if (sock !== ws) return;
        opened = true;
        state.value = 'connected';
        if (level !== urlLevel) sock.send(JSON.stringify({ level }));
        add(`# Connected to ${env.host} at level ${level}. Lines from now on.`);
      };
      sock.onmessage = (ev: MessageEvent) => {
        if (sock !== ws) return;
        add(String(ev.data));
      };
      sock.onclose = (ev: CloseEvent) => {
        if (sock !== ws) return;
        const wasOpen = opened;
        ended();
        if (!wasOpen) void explainRefusal();
        else if (ev.code === 1013) add(TOO_MANY(MAX_VIEWERS));
        else if (ev.code === 1001)
          add('# The board closed the connection (this page did not answer its pings).');
        else add('# Connection lost. Press Connect to continue.');
      };
    },
    disconnect() {
      const sock = ws;
      if (!sock) return;
      ended();
      sock.close(1000);
      add('# Disconnected. The board stops sending to this page.');
    },
    setLevel(lv: string) {
      level = lv;
      if (ws && opened) ws.send(JSON.stringify({ level: lv }));
    },
    clear() {
      fresh = [];
      lines.value = [];
    },
    setFilter(text: string) {
      filter.value = text;
      if (filterTimer !== undefined) clearTimeout(filterTimer);
      filterTimer = setTimeout(() => {
        filterTimer = undefined;
        needle.value = text.toLowerCase();
      }, FILTER_MS);
    },
  };
}
