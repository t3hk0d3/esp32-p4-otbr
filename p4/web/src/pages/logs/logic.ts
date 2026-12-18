// What the Logs page shows and checks: ported from LogsLogic (static/logs.js) with today's texts.

import type { ApiResult } from '../../api/client';
import type { DeviceLogging } from '../../api/types';
import { errorMessage } from '../../lib/errors';

export const LEVELS = ['off', 'error', 'warning', 'info', 'debug', 'verbose'];
export const MAX_LINES = 5000;
export const FLUSH_MS = 50;
export const FILTER_MS = 150;
/** The board keeps tags below 24 bytes. */
export const TAG_MAX = 23;
export const DEFAULT_PORT = 514;
export const RESOLVE_POLL_MS = 2000;
export const RESOLVE_POLLS = 10;
/** The board answers a syslog PUT before it applies it: look again this much later. */
export const SETTLE_MS = 1000;
/** LOGGING_VIEWERS_MAX on the board. */
export const MAX_VIEWERS = 2;
export const COMPONENTS_MAX = 32;
export const TARGET_HELP = 'Not a host[:port], e.g. 192.168.1.10:514, logs.lan or [fd00::1]:514';
export const TARGET_HINT = 'UDP, port 514 if omitted. IPv6: [fd00::1]:514';

const NAMES: Record<string, string> = {
  off: 'Off',
  error: 'Error',
  warning: 'Warning',
  info: 'Info',
  debug: 'Debug',
  verbose: 'Verbose',
};
const LETTERS: Record<string, string> = {
  E: 'error',
  W: 'warning',
  I: 'info',
  D: 'debug',
  V: 'verbose',
};
const CHANNELS: [keyof DeviceLogging['channels'], string][] = [
  ['uart', 'UART'],
  ['jtag', 'USB-JTAG'],
  ['syslog', 'Syslog'],
];
const LINE = /^([EWIDV]) \((\d+)\) ([^ :]+): (.*)$/;

export type Tone = 'ok' | 'warn' | 'plain';
const STATES: Record<string, { text: string; tone: Tone }> = {
  off: { text: 'off', tone: 'plain' },
  resolving: { text: 'resolving', tone: 'warn' },
  sending: { text: 'sending', tone: 'ok' },
  unresolved: { text: 'unresolved', tone: 'warn' },
  no_socket: { text: 'no socket', tone: 'warn' },
};

export function levelName(level: string): string {
  return NAMES[level] ?? String(level);
}

/** The levels from off up to `max` (the board's max_level); all of them for anything else. */
export function levelsUpTo(max: string | null | undefined): string[] {
  const i = LEVELS.indexOf(max ?? '');
  return i < 0 ? LEVELS.slice() : LEVELS.slice(0, i + 1);
}

/** The levels of a component: "*" (everything else) stops at debug, as on the board. */
export function componentLevels(tag: string, max: string | null | undefined): string[] {
  const all = levelsUpTo(max);
  return tag === '*' ? all.slice(0, Math.min(all.length, LEVELS.indexOf('debug') + 1)) : all;
}

function parsePort(text: string): number | null {
  if (!/^[0-9]+$/.test(text)) return null;
  const n = Number.parseInt(text, 10);
  return n >= 1 && n <= 65535 ? n : null;
}

/** {host, port} of "host[:port]" or "[v6][:port]" as the board's logging_target_parse reads it; null when refused. */
export function targetParse(text: string): { host: string; port: number } | null {
  const s = String(text);
  let host: string;
  let port: number | null = DEFAULT_PORT;
  if (s.startsWith('[')) {
    const close = s.indexOf(']');
    if (close < 0) return null;
    host = s.slice(1, close);
    const tail = s.slice(close + 1);
    if (tail.startsWith(':')) port = parsePort(tail.slice(1));
    else if (tail !== '') return null;
  } else {
    const colon = s.indexOf(':');
    host = colon < 0 ? s : s.slice(0, colon);
    if (colon >= 0) {
      // A second colon is an unbracketed IPv6 address.
      if (s.indexOf(':', colon + 1) >= 0) return null;
      port = parsePort(s.slice(colon + 1));
    }
  }
  if (port === null) return null;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what the board refuses
  if (host.length === 0 || host.length >= 128 || /[\x00-\x20\x7f[\]]/.test(host)) return null;
  return { host, port };
}

export function targetValid(text: string): boolean {
  return targetParse(text) !== null;
}

function targetText(t: { host: string; port: number }): string {
  return `${t.host.includes(':') ? `[${t.host}]` : t.host}:${t.port}`;
}

/** "UART Info · USB-JTAG Off · Syslog Warning → 192.168.1.10:514". */
export function summaryChannels(channels: DeviceLogging['channels']): string {
  const line = CHANNELS.map(([id, name]) => `${name} ${levelName(channels[id].level)}`).join(' · ');
  const sys = channels.syslog;
  const target = sys.level !== 'off' && sys.target ? targetParse(sys.target) : null;
  return target ? `${line} → ${targetText(target)}` : line;
}

/** "everything else Info · ziggurat Debug". */
export function summaryComponents(components: Record<string, string>): string {
  const parts = [`everything else ${levelName(components['*'] ?? '')}`];
  for (const tag of Object.keys(components)) {
    if (tag !== '*') parts.push(`${tag} ${levelName(components[tag] ?? '')}`);
  }
  return parts.join(' · ');
}

export function withComponent(
  components: Record<string, string>,
  tag: string,
  level: string,
): Record<string, string> {
  return { ...components, [tag]: level };
}

export function withoutComponent(
  components: Record<string, string>,
  tag: string,
): Record<string, string> {
  const out = { ...components };
  delete out[tag];
  return out;
}

/** As the board: 1–23 bytes of printable ASCII without spaces, quotes or backslashes; not "*". */
export function tagValid(tag: string): boolean {
  return (
    tag.length >= 1 &&
    tag.length <= TAG_MAX &&
    tag !== '*' &&
    /^[\x21-\x7e]+$/.test(tag) &&
    !/["'\\]/.test(tag)
  );
}

export type LogLine = {
  notice: boolean;
  level: string | null;
  tag: string | null;
  text: string;
  body: string;
  head?: string;
};

/** One WebSocket frame. "# ..." frames are notices from the board (or this page). */
export function classify(frame: string): LogLine {
  const text = String(frame);
  if (text.startsWith('# ')) return { notice: true, level: null, tag: null, text, body: text };
  const m = LINE.exec(text);
  if (!m) return { notice: false, level: null, tag: null, text, body: text };
  return {
    notice: false,
    level: LETTERS[m[1] ?? ''] ?? null,
    tag: m[3] ?? null,
    text,
    body: m[4] ?? '',
    head: `${m[1]} (${m[2]}) `,
  };
}

/** Notices always show; a line shows when its text holds `needle` (lower case; empty matches all). */
export function matches(l: LogLine, needle: string): boolean {
  return !needle || l.notice || l.text.toLowerCase().includes(needle);
}

/** A channel's status pill. */
export function channelStatus(
  name: keyof DeviceLogging['channels'],
  reply: DeviceLogging,
): { text: string; tone: Tone } {
  let pill: { text: string; tone: Tone };
  if (name === 'uart')
    pill =
      reply.channels.uart.level === 'off'
        ? { text: 'off', tone: 'plain' }
        : { text: 'active', tone: 'ok' };
  else if (name === 'jtag')
    pill = reply.channels.jtag.host
      ? { text: 'host', tone: 'ok' }
      : { text: 'no host', tone: 'plain' };
  else pill = STATES[reply.channels.syslog.state] ?? { text: 'off', tone: 'plain' };
  const dropped = reply.counters?.[name]?.dropped ?? 0;
  return dropped > 0 ? { text: `${pill.text} · ${dropped} dropped`, tone: pill.tone } : pill;
}

/** Text for a refused PUT: the board names the field it refused. */
export function putError(r: Extract<ApiResult<unknown>, { ok: false }>): string {
  if (r.status === 400 && r.detail === 'channels.syslog.target')
    return 'Syslog needs a valid host[:port] before it can be turned on.';
  return errorMessage(r);
}
