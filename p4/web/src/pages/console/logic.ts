// The Thread console's rules: ported from ConsoleLogic and the pure parts of ConsolePage (static/console.js) with
// today's texts.

export const MAX_LINES = 2000;
/** A reloaded page's old session may still be closing: look again this much later before saying "In use". */
export const SETTLE_MS = 1500;
export const NO_RADIO_RETRY_MS = 5000;
export const CHIPS = [
  'state',
  'netdata show',
  'router table',
  'child table',
  'leaderdata',
  'srp server host',
];

export type PillState =
  | 'connected'
  | 'connecting'
  | 'reconnecting'
  | 'not-running'
  | 'taken-over'
  | 'off'
  | 'in-use'
  | 'disconnected';

export const PILLS: Record<PillState, { text: string; tone: 'ok' | 'warn' | 'bad' | 'plain' }> = {
  connected: { text: 'Connected', tone: 'ok' },
  connecting: { text: 'Connecting', tone: 'warn' },
  reconnecting: { text: 'Reconnecting', tone: 'warn' },
  'not-running': { text: 'Thread not running', tone: 'warn' },
  'taken-over': { text: 'Taken over', tone: 'bad' },
  off: { text: 'Off', tone: 'bad' },
  'in-use': { text: 'In use', tone: 'warn' },
  disconnected: { text: 'Disconnected', tone: 'plain' },
};

/** A typed line as it is sent: trimmed, without one leading "ot" word; null when nothing is left. */
export function normalise(line: string): string | null {
  let t = String(line).trim();
  if (t === 'ot' || /^ot\s/.test(t)) t = t.slice(2).trim();
  return t === '' ? null : t;
}

/** Why a command asks before it runs (it can take the board off its network); null for the others. */
export function riskyReason(cmd: string, network: string | null): string | null {
  const words = (normalise(cmd) || '').split(/\s+/);
  const net = network || 'the Thread network';
  const first = words[0];
  const line = words.join(' ');
  if (first === 'factoryreset')
    return `Erases the Thread network settings on this board and restarts OpenThread. The board leaves ${net} until it is joined again.`;
  if (first === 'reset')
    return 'Restarts the OpenThread stack. The board leaves the mesh for a few seconds.';
  if (line === 'thread stop')
    return `Stops Thread on this board. It stops being a border router for ${net} until Thread is started again.`;
  if (line === 'ifconfig down')
    return 'Takes the Thread interface down. The board leaves the mesh until it is brought up again.';
  if (first === 'dataset' && words[1] && words[1] !== 'active' && words[1] !== 'pending')
    return 'Changes the network settings. A wrong dataset moves the board to another network.';
  return null;
}

export type NoticeState = 'connected' | 'not-running' | 'taken-over' | 'off' | 'busy' | 'too-long';

const NOTICES: [string, NoticeState][] = [
  ['# Connected to ', 'connected'],
  ['# Thread is not running', 'not-running'],
  ['# Closed: a new console session', 'taken-over'],
  ['# Closed: the console was turned off', 'off'],
  ['# Busy: ', 'busy'],
  ['# Line too long', 'too-long'],
];

/** What one of the board's "# " notices means for the session; null for the ones that are only shown. */
export function noticeState(text: string): NoticeState | null {
  return NOTICES.find(([prefix]) => text.startsWith(prefix))?.[1] ?? null;
}

/** The wait before reconnect number `attempt`: 1 s, 2 s, then 5 s. */
export function backoff(attempt: number): number {
  return [1000, 2000, 5000][Math.min(Math.max(attempt, 1), 3) - 1] as number;
}

/** One step through the history (oldest first); `pos` -1 is the new, empty input. */
export function historyStep(
  history: string[],
  pos: number,
  dir: 'up' | 'down',
): { pos: number; value: string } {
  if (dir === 'up') {
    if (history.length === 0) return { pos: -1, value: '' };
    const next = pos === -1 ? history.length - 1 : Math.max(0, pos - 1);
    return { pos: next, value: history[next] as string };
  }
  if (pos === -1 || pos >= history.length - 1) return { pos: -1, value: '' };
  return { pos: pos + 1, value: history[pos + 1] as string };
}

/**
 * CLI output arrives in frames that are not line-aligned: this joins `text` to the unfinished piece of the frame
 * before and gives the complete lines and the new unfinished piece.
 */
export function splitOutput(partial: string, text: string): { lines: string[]; partial: string } {
  const pieces = (partial + text.replace(/\r/g, '')).split('\n');
  const rest = pieces.pop() ?? '';
  return { lines: pieces, partial: rest };
}

/** An output line: the "Done" that ends a command, its "Error <n>: ...", or anything else. */
export function rowKind(line: string): 'done' | 'err' | 'line' {
  if (line === 'Done') return 'done';
  return /^Error \d+:/.test(line) ? 'err' : 'line';
}

/**
 * Whether the session the board reports (begun `sinceS` seconds ago) is this page's own stale one: it is at least as
 * old as our last socket (opened `openedAgoS` seconds ago), give or take 2 s. A younger one is someone else's.
 */
export function ownSession(sinceS: number, openedAgoS: number): boolean {
  return sinceS >= openedAgoS - 2;
}

/** How close to the end still counts as "at the end", in px (about one line and a half). */
const END_SLACK_PX = 24;

/** Whether a scrolling box shows its end: only then does the output follow new lines. */
export function atEnd(box: {
  scrollTop: number;
  clientHeight: number;
  scrollHeight: number;
}): boolean {
  return box.scrollHeight - box.scrollTop - box.clientHeight <= END_SLACK_PX;
}
