import type { DeviceRouting, DeviceStatus } from '../../api/types';
import { durationText, groupNumber } from '../../lib/format';

// What the Routing page shows and sends: ported from RoutingLogic (static/routing.js) with today's texts. The board
// validates the settings; a 400 names the field.

export const METHODS = ['pd', 'ripng', 'bgp', 'off'] as const;
export const MAX_PEERS = 2;

/** The settings as they are edited: numbers as the text typed. */
export type Draft = {
  method: string;
  omr_mode: 'auto' | 'custom';
  omr_prefix: string;
  announce_ula: boolean;
  local_asn: string;
  router_id: string;
  hold_time: string;
  peers: { address: string; asn: string }[];
};

/** A number field as sent: a number when it is all digits, else the text for the board to refuse. */
type Typed = number | string;

export type RoutingBody = {
  method: string;
  omr: { mode: 'auto' | 'custom'; prefix: string | null };
  announce_ula: boolean;
  bgp: {
    local_asn: Typed;
    router_id: string | null;
    hold_time: Typed;
    peers: { address: string; asn: Typed }[];
  };
};

export type ErrorKey = 'method' | 'omr' | 'asn' | 'routerid' | 'hold' | 'peers';
export type LabelValue = { label: string; value: string };
type Pd = DeviceStatus['pd'];
type RoutingStatus = DeviceRouting['status'];

const text = (v: number | string | null | undefined) =>
  v === undefined || v === null ? '' : String(v);

export function draftFromState(state: DeviceRouting): Draft {
  const bgp = state.bgp;
  return {
    method: state.method,
    omr_mode: state.omr?.mode === 'custom' ? 'custom' : 'auto',
    omr_prefix: state.omr?.prefix || '',
    announce_ula: !!state.announce_ula,
    local_asn: text(bgp?.local_asn),
    router_id: bgp?.router_id || '',
    hold_time: text(bgp?.hold_time),
    peers: (bgp?.peers ?? []).map((p) => ({ address: p.address, asn: text(p.asn) })),
  };
}

function typed(value: string): Typed {
  const t = value.trim();
  return /^\d+$/.test(t) ? Number(t) : t;
}

/** The whole settings for PUT /device/routing: never `status`, and `bgp` whatever the method. */
export function bodyFromDraft(d: Draft): RoutingBody {
  return {
    method: d.method,
    omr: { mode: d.omr_mode, prefix: d.omr_mode === 'custom' ? d.omr_prefix.trim() : null },
    announce_ula: !!d.announce_ula,
    bgp: {
      local_asn: typed(d.local_asn),
      router_id: d.router_id.trim() || null,
      hold_time: typed(d.hold_time),
      peers: d.peers.map((p) => ({ address: p.address.trim(), asn: typed(p.asn) })),
    },
  };
}

export function visibleSections(d: Draft): { bgp: boolean; ripng: boolean; customPrefix: boolean } {
  return {
    bgp: d.method === 'bgp',
    ripng: d.method === 'ripng',
    customPrefix: d.omr_mode === 'custom',
  };
}

const same = (a: string, b: string) => a.trim() === b.trim();

/** How many settings of the draft differ from the stored ones; peers count by position. */
export function dirtyCount(saved: Draft, d: Draft): number {
  let n = 0;
  for (const key of ['method', 'omr_mode', 'local_asn', 'router_id', 'hold_time'] as const)
    if (!same(saved[key], d[key])) n += 1;
  if (d.omr_mode === 'custom' && !same(saved.omr_prefix, d.omr_prefix)) n += 1;
  if (saved.announce_ula !== d.announce_ula) n += 1;
  for (let i = 0; i < Math.max(saved.peers.length, d.peers.length); i++) {
    const a = saved.peers[i];
    const b = d.peers[i];
    if (!a || !b || !same(a.address, b.address) || !same(a.asn, b.asn)) n += 1;
  }
  return n;
}

/**
 * A new answer from the board: `saved` always follows it. A clean draft follows too, keeping a prefix typed behind
 * Automatic (which the count cannot see); a dirty draft is kept whole.
 */
export function adopt(
  saved: Draft | null,
  draft: Draft | null,
  next: DeviceRouting,
): { saved: Draft; draft: Draft } {
  const fresh = draftFromState(next);
  if (!saved || !draft) return { saved: fresh, draft: { ...fresh } };
  if (dirtyCount(saved, draft) > 0) return { saved: fresh, draft };
  const hidden =
    draft.omr_mode === 'auto' &&
    draft.omr_prefix.trim() &&
    !same(draft.omr_prefix, saved.omr_prefix);
  const followed = { ...fresh };
  if (hidden && followed.omr_mode === 'auto') followed.omr_prefix = draft.omr_prefix;
  return { saved: fresh, draft: followed };
}

const PD_OFF = ' DHCPv6 PD is off.';

/** One line on what the stored method does now. */
export function methodHint(state: DeviceRouting, pd: Pd): string {
  const st = state.status;
  switch (state.method) {
    case 'pd': {
      if (!pd?.state) return 'DHCPv6 PD: state unknown.';
      if (pd.state === 'running')
        return pd.prefix
          ? `DHCPv6 PD: delegated ${pd.prefix}.`
          : 'DHCPv6 PD: soliciting, nothing delegated yet.';
      if (pd.state === 'disabled') return 'DHCPv6 PD: disabled.';
      if (pd.state === 'stopped')
        return 'DHCPv6 PD: stopped while the border router is not running.';
      if (pd.state === 'idle') return 'DHCPv6 PD: idle, another border router asks for the prefix.';
      if (pd.state === 'uninitialized') return 'DHCPv6 PD: the border router is not up yet.';
      return `DHCPv6 PD: ${pd.state}.`;
    }
    case 'ripng': {
      const ago = st?.ripng?.last_update_s_ago;
      return ago === null || ago === undefined
        ? `RIPng: no update sent yet.${PD_OFF}`
        : `RIPng: last update ${ago} s ago.${PD_OFF}`;
    }
    case 'bgp': {
      const bgp = st?.bgp;
      if (!bgp) return `BGP: starting.${PD_OFF}`;
      if (bgp.blocked) return `BGP: sessions do not run (${bgp.blocked}).${PD_OFF}`;
      const up = bgp.peers.filter((p) => p.state === 'established').length;
      return `BGP: ${up} of ${bgp.peers.length} sessions established.${PD_OFF}`;
    }
    default:
      return `Nothing is announced.${PD_OFF}`;
  }
}

/** The prefix delegation client's state and prefix, as the Dashboard's card showed them. */
export function pdRows(pd: Pd): { client: string; prefix: string } {
  if (!pd) return { client: 'unknown', prefix: '-' };
  return {
    client: pd.state ?? 'unknown (OpenThread was busy)',
    prefix: pd.prefix || 'None received',
  };
}

const FIELD_ERRORS: Record<string, { key: ErrorKey; text: string }> = {
  method: { key: 'method', text: 'The board does not accept this method.' },
  'omr.prefix': {
    key: 'omr',
    text: 'Enter a /64 prefix, for example 2001:db8:1:2::/64: not link-local, not multicast and not a prefix that is already on your network.',
  },
  'bgp.local_asn': { key: 'asn', text: 'Enter an ASN from 1 to 4294967295, not 23456.' },
  'bgp.router_id': {
    key: 'routerid',
    text: 'Enter an IPv4 address other than 0.0.0.0, or leave it empty.',
  },
  'bgp.hold_time': { key: 'hold', text: 'Enter 0, or a number of seconds from 3 to 65535.' },
  'bgp.peers': {
    key: 'peers',
    text: "Check the peers: BGP needs at least one, each with its own unicast address (not one of the board's) and an ASN from 1 to 4294967295, not 23456.",
  },
};

/** The field a 400's `detail` names, with what to enter; null for a field the form has no input for. */
export function fieldError(detail: string | null): { key: ErrorKey; text: string } | null {
  return detail !== null && Object.hasOwn(FIELD_ERRORS, detail)
    ? (FIELD_ERRORS[detail] ?? null)
    : null;
}

/** A BGP field was refused while the BGP form is hidden (another method is picked). */
export function bgpHiddenNote(fieldText: string): string {
  return `BGP settings: ${fieldText} Pick BGP to fix them.`;
}

export function stateChip(state: string): { text: string; tone: 'ok' | 'bad' | 'warn' } {
  const tone = state === 'established' ? 'ok' : state === 'idle' ? 'bad' : 'warn';
  return { text: state.charAt(0).toUpperCase() + state.slice(1), tone };
}

/** This router's own OMR prefix when it is not the one in use; null when it is, or there is none. */
export function ownPrefixNote(status: RoutingStatus): string | null {
  const own = status?.own_omr_prefix;
  const inUse = status?.omr_prefix;
  if (!own) return null;
  if (!inUse) return own;
  return same(own, inUse)
    ? null
    : `${own} (not in use: another border router's prefix is preferred)`;
}

export type SessionRow = {
  address: string;
  /** "AS<asn> · iBGP|eBGP" when a stored peer has this very address. */
  as: string | null;
  chip: { text: string; tone: 'ok' | 'bad' | 'warn' };
  upFor: string;
  dropped: string;
  lastError: string | null;
};

/** The BGP sessions in the board's order. */
export function sessionRows(state: DeviceRouting): SessionRow[] {
  return (state.status?.bgp?.peers ?? []).map((p) => {
    const cfg = state.bgp?.peers.find((c) => c.address === p.address);
    const kind = cfg && String(cfg.asn) === String(state.bgp?.local_asn) ? 'iBGP' : 'eBGP';
    return {
      address: p.address,
      as: cfg ? `AS${cfg.asn} · ${kind}` : null,
      chip: stateChip(p.state),
      upFor: p.state === 'established' ? durationText(p.uptime_s) : '-',
      dropped: groupNumber(p.received_dropped),
      lastError: p.last_error || null,
    };
  });
}

/** The note above the sessions table; null when the table says it all. */
export function bgpNote(state: DeviceRouting): string | null {
  const bgp = state.status?.bgp;
  if (!bgp) return 'Sessions start after you save with BGP picked.';
  if (bgp.blocked) return `Sessions do not run: ${bgp.blocked}.`;
  return bgp.peers.length === 0 ? 'No peers configured.' : null;
}

/** The announced prefixes, or why there are none. */
export function announcedText(state: DeviceRouting): string[] | string {
  const list = state.status?.announced ?? [];
  if (list.length > 0) return list;
  return state.method === 'ripng' || state.method === 'bgp'
    ? 'nothing yet'
    : 'nothing (only RIPng and BGP announce)';
}

/** RIPng's counters; null until RIPng runs (the stored method is ripng). */
export function ripngRows(state: DeviceRouting): LabelValue[] | null {
  const r = state.status?.ripng;
  if (!r) return null;
  const ago = r.last_update_s_ago;
  return [
    {
      label: 'Last update sent',
      value:
        ago === null || ago === undefined
          ? 'none sent yet'
          : `${ago} s ago, to ff02::9 on the Thread backbone`,
    },
    { label: 'Updates sent', value: groupNumber(r.updates_sent) },
    { label: 'Requests answered', value: groupNumber(r.requests_answered) },
    { label: 'Responses from routers (dropped)', value: groupNumber(r.responses_dropped) },
  ];
}
