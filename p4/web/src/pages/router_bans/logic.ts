import type { ApiResult } from '../../api/client';
import type { RouterBan, RouterBanReply, RouterBans } from '../../api/types';
import { errorMessage } from '../../lib/errors';
import { durationText } from '../../lib/format';

// The router ban list: what the Mesh tools section and the Topology dialog decide and say. Texts are those of the
// design, 4.1 and 4.3.

/** The capacity the board documents; used when an answer does not carry one. */
const DEFAULT_CAPACITY = 16;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** The 16 hex digits of an extended address typed with colons, dashes or spaces, in lower case; null when it is not one. */
export function normalAddress(text: string): string | null {
  const digits = text.replace(/[:\s-]/g, '');
  return /^[0-9a-fA-F]{16}$/.test(digits) ? digits.toLowerCase() : null;
}

/** One entry of an answer, or null when it is not one the page can show. */
function readBan(raw: unknown): RouterBan | null {
  if (!isObject(raw)) return null;
  const address = raw.ext_address;
  if (typeof address !== 'string' || !/^[0-9a-fA-F]{16}$/.test(address)) return null;
  const ban: RouterBan = {
    ext_address: address.toLowerCase(),
    refused: isNum(raw.refused) ? raw.refused : 0,
  };
  if (isNum(raw.router_id)) ban.router_id = raw.router_id;
  if (isNum(raw.last_refused_s)) ban.last_refused_s = raw.last_refused_s;
  return ban;
}

export type BansView = { bans: RouterBan[]; countText: string; full: boolean; capacity: number };

/** The entries and the count of a GET answer; null when the body is not a list (it counts as a failed read). */
export function bansView(body: unknown): BansView | null {
  if (!isObject(body) || !Array.isArray(body.bans)) return null;
  const bans = body.bans.map(readBan).filter((b): b is RouterBan => b !== null);
  const capacity =
    isNum(body.capacity) && body.capacity > 0 ? Math.floor(body.capacity) : DEFAULT_CAPACITY;
  return {
    bans,
    countText: `${bans.length} of ${capacity}`,
    full: bans.length >= capacity,
    capacity,
  };
}

const NOT_IN_FORCE = new Map<string, string>(
  Object.entries({
    not_leader: 'Stored, but not in force: another device leads the network.',
    not_attached: 'Stored, but not in force: this board is not attached to a network.',
    not_running: 'Stored, but not in force: Thread does not run on this board.',
  }),
);

/** Whether the list is in force, in words. */
export function statusLine(list: RouterBans): string {
  if (list.partial) return 'The board was busy, so it is not known whether the list is in force.';
  if (list.active) return 'In force: this board leads the network.';
  return NOT_IN_FORCE.get(list.reason ?? '') ?? 'Stored, but not in force.';
}

export type RowView = {
  name: string;
  /** No name known: shown muted. */
  generic: boolean;
  /** The board holds a router ID for the entry. */
  routerNow: boolean;
  refused: string;
  last: string;
};

/** One row of the list; `name` is the nickname from the caller, or null. */
export function rowView(ban: RouterBan, name: string | null): RowView {
  return {
    name: name ?? 'Unknown',
    generic: name === null,
    routerNow: ban.router_id !== undefined,
    refused: String(ban.refused),
    last: ban.last_refused_s === undefined ? 'never' : `${durationText(ban.last_refused_s)} ago`,
  };
}

const NOT_DEMOTED = new Map<string, string>(
  Object.entries({
    'not leader': 'this board does not lead the network',
    'router id not known':
      'the board does not know its router ID. Remove the ban, load the topology and ban it again from there',
    'router id not in use': 'it is no router now',
    'router id belongs to another device':
      'the router ID belongs to another device now. Load the topology again',
    busy: 'the board was busy. Remove the ban and add it again to retry',
  }),
);

/** What the page says after an add (201 or 200). */
export function addedText(reply: RouterBanReply): string {
  if (reply.released === undefined) return 'Banned.';
  if (reply.released) return 'Banned and demoted.';
  const detail = reply.detail ?? '';
  return `Banned. Not demoted: ${NOT_DEMOTED.get(detail) ?? detail}`;
}

/** What the page says when an add is refused; `capacity` is the one the list gave. */
export function refusalText(
  r: Extract<ApiResult<unknown>, { ok: false }>,
  capacity: number,
): string {
  if (r.status === 400 && r.error === 'invalid_config' && r.field === 'ext_address')
    return "This is the board's own address.";
  if (r.status === 409 && r.error === 'list_full') return `The list is full (${capacity}).`;
  return errorMessage(r);
}

/** Whether the address is in the list (either case). */
export function isBanned(list: RouterBans | null, ext: string | null): boolean {
  if (!list || ext === null) return false;
  const wanted = ext.toLowerCase();
  return list.bans.some((b) => b.ext_address.toLowerCase() === wanted);
}
