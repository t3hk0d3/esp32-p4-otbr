import { signal } from '@preact/signals';
import { request } from '../../api/client';
import type { RouterBanReply, RouterBans } from '../../api/types';
import { errorMessage } from '../../lib/errors';
import { runOperation } from '../../state/operation';
import { addedText, bansView, normalAddress, refusalText } from './logic';

// The router ban list's state and actions, shared by the Mesh tools section and the Topology page. Module state: the
// list read on one page is still there on the other.

const TIMEOUT_MS = 5000;
const PATH = '/device/thread/router_bans';
const DEFAULT_CAPACITY = 16;

export type Line = { text: string; tone: 'plain' | 'error' };
const NO_LINE: Line = { text: '', tone: 'plain' };

export const bansState = {
  /** The last readable list; null before the first read and after a 404. */
  list: signal<RouterBans | null>(null),
  /** The last read failed or was not a list. */
  readError: signal(false),
  /** The board has no such route (older firmware): nothing of the feature is shown and nothing is asked. */
  missing: signal(false),
  line: signal<Line>(NO_LINE),
  /** An add or remove is in flight. */
  busy: signal(false),
};

/** Counts the reads and the changes: a read answer that is not of the newest count is dropped. */
let reads = 0;
/** Counts the resets: an add or remove that started before one does not write its outcome. */
let epoch = 0;

/** Back to the state before the first load. */
export function resetBans(): void {
  bansState.list.value = null;
  bansState.readError.value = false;
  bansState.missing.value = false;
  bansState.line.value = NO_LINE;
  bansState.busy.value = false;
  reads += 1;
  epoch += 1;
}

/** The answer's list as the page keeps it: entries that cannot be shown are dropped; null when it is no list. */
function readList(body: unknown): RouterBans | null {
  const view = bansView(body);
  if (view === null) return null;
  const raw = body as Record<string, unknown>;
  const list: RouterBans = { capacity: view.capacity, bans: view.bans };
  if (typeof raw.active === 'boolean') list.active = raw.active;
  if (typeof raw.reason === 'string') list.reason = raw.reason;
  if (typeof raw.partial === 'boolean') list.partial = raw.partial;
  return list;
}

/** The reply of an add: the list plus what `release` did. */
function readReply(body: unknown): RouterBanReply | null {
  const list = readList(body);
  if (list === null) return null;
  const raw = body as Record<string, unknown>;
  const reply: RouterBanReply = list;
  if (typeof raw.released === 'boolean') reply.released = raw.released;
  if (typeof raw.detail === 'string') reply.detail = raw.detail;
  return reply;
}

async function readBans(): Promise<boolean> {
  const seq = ++reads;
  const r = await request<unknown>('GET', PATH, { timeoutMs: TIMEOUT_MS });
  if (seq !== reads) return true;
  if (!r.ok && r.status === 404) {
    bansState.missing.value = true;
    bansState.list.value = null;
    bansState.readError.value = false;
    return true;
  }
  const list = r.ok ? readList(r.data) : null;
  if (list === null) {
    bansState.readError.value = true;
    return false;
  }
  bansState.list.value = list;
  bansState.readError.value = false;
  return true;
}

/** The poll: reads the list. True unless the read failed; nothing is sent while the board has no route or a change runs. */
export async function loadBans(): Promise<boolean> {
  if (bansState.missing.value || bansState.busy.value) return true;
  return readBans();
}

/** Runs a change under the board-wide lock; null, nothing sent, while another operation runs. */
async function change(fn: () => Promise<boolean>): Promise<boolean> {
  const mine = epoch;
  const done = await runOperation('Router bans', async () => {
    reads += 1;
    bansState.busy.value = true;
    try {
      return await fn();
    } finally {
      if (mine === epoch) bansState.busy.value = false;
    }
  });
  return done ?? false;
}

/** Adds an address; with `release` the board also demotes it, `routerId` naming the router (only from a live scan). */
export async function addBan(
  text: string,
  opts: { release?: boolean; routerId?: number } = {},
): Promise<boolean> {
  const ext = normalAddress(text);
  if (ext === null) {
    bansState.line.value = { text: 'Enter 16 hex digits.', tone: 'error' };
    return false;
  }
  const mine = epoch;
  return change(async () => {
    bansState.line.value = NO_LINE;
    const body: Record<string, unknown> = { ext_address: ext };
    if (opts.release) {
      body.release = true;
      if (opts.routerId !== undefined) body.router_id = opts.routerId;
    }
    const r = await request<unknown>('POST', PATH, { body, timeoutMs: TIMEOUT_MS });
    if (mine !== epoch) return r.ok;
    if (!r.ok) {
      bansState.line.value = {
        text: refusalText(r, bansState.list.value?.capacity ?? DEFAULT_CAPACITY),
        tone: 'error',
      };
      return false;
    }
    reads += 1;
    const reply = readReply(r.data);
    if (reply === null) {
      bansState.line.value = { text: 'Banned.', tone: 'plain' };
      await readBans();
      return true;
    }
    bansState.list.value = reply;
    bansState.readError.value = false;
    bansState.line.value = { text: addedText(reply), tone: 'plain' };
    return true;
  });
}

/** Removes an address. An address the board does not know is as good as removed: the list is read again. */
export async function removeBan(ext: string): Promise<boolean> {
  const mine = epoch;
  return change(async () => {
    bansState.line.value = NO_LINE;
    const r = await request<unknown>('DELETE', `${PATH}/${encodeURIComponent(ext)}`, {
      timeoutMs: TIMEOUT_MS,
    });
    if (mine !== epoch) return r.ok;
    if (r.ok || (r.status === 404 && r.error === 'unknown_ban')) {
      const list = bansState.list.value;
      if (list) {
        const gone = ext.toLowerCase();
        bansState.list.value = {
          ...list,
          bans: list.bans.filter((b) => b.ext_address !== gone),
        };
      }
      if (r.ok) bansState.line.value = { text: 'Removed.', tone: 'plain' };
      await readBans();
      return true;
    }
    bansState.line.value = { text: errorMessage(r), tone: 'error' };
    return false;
  });
}
