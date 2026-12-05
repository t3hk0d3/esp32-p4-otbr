// The Ethernet setup: ported from EthernetLogic (static/ethernet.js) with today's texts. validate() mirrors the
// firmware's netcfg_validate (p4/components/netcfg/config.c): keep the two identical.

import type { RadioPreference, TrelPeer, TrelStatus } from '../../api/types';
import { groupNumber } from '../../lib/format';

export type IfaceId = 'single' | 'mgmt' | 'thread_bb';
export type Mode = 'single' | 'split';

/** One interface as the form edits it: strings as typed. */
export type IfaceDraft = {
  tagged: boolean;
  vlan: string;
  dhcp: boolean;
  cidr: string;
  gw: string;
  dns: string;
};

export type Draft = { mode: Mode; trel: boolean } & Record<IfaceId, IfaceDraft>;

export type Validation = { ifaces: Record<IfaceId, string[]>; global: string[]; count: number };
export type ChangeRow = { what: string; from: string; to: string };
export type Tone = 'ok' | 'warn' | 'bad' | 'plain';

const VLAN_MAX = 4094;
export const IDS: IfaceId[] = ['single', 'mgmt', 'thread_bb'];
export const IFACE_NAMES: Record<IfaceId, string> = {
  single: 'Ethernet port',
  mgmt: 'Management',
  thread_bb: 'Thread backbone',
};
/** The name of an interface in GET /device/network's `interfaces`. */
export const API_NAMES: Record<IfaceId, string> = {
  single: 'eth',
  mgmt: 'mgmt',
  thread_bb: 'thread_bb',
};
export const SETUP_NAMES: Record<Mode, string> = {
  single: 'Single port',
  split: 'Split management and Thread',
};
const TREL_NAME = 'TREL (Thread over Ethernet)';

function wholeNumber(text: string, min: number, max: number): number | null {
  const t = String(text).trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n >= min && n <= max ? n : null;
}

export function ipv4Valid(text: string): boolean {
  const parts = String(text).trim().split('.');
  return parts.length === 4 && parts.every((p) => /^(0|[1-9]\d{0,2})$/.test(p) && Number(p) <= 255);
}

function ipv4ToNumber(text: string): number {
  return String(text)
    .trim()
    .split('.')
    .reduce((acc, p) => acc * 256 + Number(p), 0);
}

/** Not 0.0.0.0, not loopback, not multicast or above: what the board accepts as an address. */
function usableUnicast(n: number): boolean {
  const first = n >>> 24;
  return n !== 0 && first < 224 && first !== 127;
}

/** Dotted-quad, not 0.0.0.0, with contiguous one bits. */
export function maskValid(text: string): boolean {
  if (!ipv4Valid(text)) return false;
  const m = ipv4ToNumber(text);
  if (m === 0) return false;
  const inverted = ~m >>> 0;
  return (inverted & (inverted + 1)) === 0;
}

export function prefixToMask(prefix: number): string | null {
  if (!(prefix >= 1 && prefix <= 32) || Math.floor(prefix) !== prefix) return null;
  const m = prefix === 32 ? 0xffffffff : (0xffffffff << (32 - prefix)) >>> 0;
  return [m >>> 24, (m >>> 16) & 255, (m >>> 8) & 255, m & 255].join('.');
}

export function maskToPrefix(mask: string): number | null {
  if (!maskValid(mask)) return null;
  let m = ipv4ToNumber(mask);
  let n = 0;
  while (m & 0x80000000) {
    n++;
    m = (m << 1) >>> 0;
  }
  return n;
}

/** {addr, mask} of "a.b.c.d/nn", or null. */
export function parseCidr(text: string): { addr: string; mask: string } | null {
  const m = /^([^/]+)\/(\d{1,2})$/.exec(String(text).trim());
  if (!m || !ipv4Valid(m[1] ?? '')) return null;
  const mask = prefixToMask(Number(m[2]));
  return mask ? { addr: (m[1] ?? '').trim(), mask } : null;
}

/** The form strings of one interface for networkConfig. */
export type IfaceForm = {
  vlan: string;
  dhcp: boolean;
  addr: string;
  mask: string;
  gw: string;
  dns: string;
};
type ApiIface = { vlan: number; ipv4: Record<string, unknown> };

function ifaceConfig(name: string, f: Partial<IfaceForm>): ApiIface {
  const vlan = wholeNumber(f.vlan ?? '', 0, VLAN_MAX);
  if (vlan === null)
    throw new Error(`${name}: VLAN must be a whole number from 0 (untagged) to ${VLAN_MAX}.`);
  if (f.dhcp) return { vlan, ipv4: { dhcp: true } };
  const addr = String(f.addr || '').trim();
  const mask = String(f.mask || '').trim();
  if (!addr || !mask) throw new Error(`${name}: a static address needs an address and a netmask.`);
  if (!ipv4Valid(addr)) throw new Error(`${name}: the address is not a dotted-quad IPv4 address.`);
  if (!maskValid(mask))
    throw new Error(`${name}: the netmask is not valid (for example 255.255.255.0).`);
  const ipv4: Record<string, unknown> = { dhcp: false, addr, mask };
  const gw = String(f.gw || '').trim();
  const dns = String(f.dns || '').trim();
  if (gw && !ipv4Valid(gw))
    throw new Error(`${name}: the gateway is not a dotted-quad IPv4 address.`);
  if (dns && !ipv4Valid(dns))
    throw new Error(`${name}: the DNS server is not a dotted-quad IPv4 address.`);
  if (gw) ipv4.gw = gw;
  if (dns) ipv4.dns = dns;
  return { vlan, ipv4 };
}

/** Body of PUT /device/network from form strings; throws an Error with a text the user can act on. */
export function networkConfig(form: {
  mode: string;
  trel?: boolean;
  single?: Partial<IfaceForm>;
  mgmt?: Partial<IfaceForm>;
  thread_bb?: Partial<IfaceForm>;
}): Record<string, unknown> {
  let body: Record<string, unknown>;
  if (form.mode === 'single') {
    body = { mode: 'single', single: ifaceConfig(IFACE_NAMES.single, form.single ?? {}) };
  } else if (form.mode === 'split') {
    const mgmt = ifaceConfig(IFACE_NAMES.mgmt, form.mgmt ?? {});
    const bb = ifaceConfig(IFACE_NAMES.thread_bb, form.thread_bb ?? {});
    if (mgmt.vlan === bb.vlan)
      throw new Error(
        'Management and Thread backbone need different VLAN IDs (two untagged interfaces are not possible either).',
      );
    body = { mode: 'split', mgmt, thread_bb: bb };
  } else {
    throw new Error('Choose a setup.');
  }
  if (typeof form.trel === 'boolean') body.trel = form.trel;
  return body;
}

export function ifaceIds(mode: Mode): IfaceId[] {
  return mode === 'split' ? ['mgmt', 'thread_bb'] : ['single'];
}

function defaultIface(id: IfaceId): IfaceDraft {
  return { tagged: id !== 'single', vlan: '', dhcp: true, cidr: '', gw: '', dns: '' };
}

type ConfigIface = {
  vlan?: number;
  ipv4?: { dhcp?: boolean; addr?: unknown; mask?: unknown; gw?: unknown; dns?: unknown };
};

/** Draft of an API configuration, or of the default when null. A configuration without "trel" runs TREL. */
export function draftFromConfig(cfg: Record<string, unknown> | null | undefined): Draft {
  const d = {
    mode: cfg && cfg.mode === 'split' ? 'split' : 'single',
    trel: !(cfg && cfg.trel === false),
  } as Draft;
  for (const id of IDS) {
    const c = cfg?.[id] as ConfigIface | undefined;
    if (!c) {
      d[id] = defaultIface(id);
      continue;
    }
    const v4 = c.ipv4 ?? { dhcp: true };
    const prefix = v4.dhcp ? null : maskToPrefix(String(v4.mask ?? ''));
    const set = (v: unknown) => (typeof v === 'string' && v && v !== '0.0.0.0' ? v : '');
    d[id] = {
      tagged: c.vlan !== 0,
      vlan: c.vlan ? String(c.vlan) : '',
      dhcp: !!v4.dhcp,
      cidr: v4.dhcp ? '' : String(v4.addr ?? '') + (prefix === null ? '' : `/${prefix}`),
      gw: set(v4.gw),
      dns: set(v4.dns),
    };
  }
  return d;
}

export function vlanText(i: IfaceDraft): string {
  if (!i.tagged) return 'Untagged';
  const n = wholeNumber(i.vlan, 1, VLAN_MAX); // "010" and "10" are the same VLAN
  return `VLAN ${n === null ? String(i.vlan).trim() || '?' : n}`;
}

/** The board stores an unset gateway or DNS server as 0.0.0.0. */
function unset(text: string): string {
  const t = String(text).trim();
  return t === '0.0.0.0' ? '' : t;
}

export function ipText(i: IfaceDraft): string {
  if (i.dhcp) return 'Automatic (DHCP)';
  const gw = String(i.gw).trim();
  const dns = String(i.dns).trim();
  return `Static ${String(i.cidr).trim() || '?'}${gw ? `, gateway ${gw}` : ''}${dns ? `, DNS ${dns}` : ''}`;
}

/** The board's checks of a static interface: address, prefix, gateway and DNS server. */
function staticProblems(i: IfaceDraft, e: string[]): void {
  const p = parseCidr(i.cidr);
  let a = 0;
  let m = 0;
  let host = 0;
  if (!p) {
    e.push('Enter the address with its prefix length, for example 192.168.1.10/24.');
  } else {
    a = ipv4ToNumber(p.addr);
    m = ipv4ToNumber(p.mask);
    host = ~m >>> 0;
    if (!usableUnicast(a))
      e.push('Use a normal unicast address (not 0.0.0.0, 127.x or multicast).');
    else if (host <= 1) e.push('Use a prefix length of 30 or shorter.');
    else if ((a & host) >>> 0 === 0 || (a & host) >>> 0 === host)
      e.push('This is the network or broadcast address of the subnet: pick another host address.');
  }
  const gw = unset(i.gw);
  const dns = unset(i.dns);
  if (gw && !ipv4Valid(gw)) {
    e.push('The gateway is not an IPv4 address.');
  } else if (gw) {
    const g = ipv4ToNumber(gw);
    if (
      !usableUnicast(g) ||
      (p &&
        (g === a ||
          (g & m) >>> 0 !== (a & m) >>> 0 ||
          (g & host) >>> 0 === 0 ||
          (g & host) >>> 0 === host))
    )
      e.push('The gateway must be another host address in the same subnet.');
  }
  if (dns && !ipv4Valid(dns)) e.push('The DNS server is not an IPv4 address.');
  else if (dns && !usableUnicast(ipv4ToNumber(dns)))
    e.push('The DNS server is not a usable address.');
}

/** Problems of the interfaces of the draft's mode, by the board's own rules. */
export function validate(d: Draft): Validation {
  const out: Validation = { ifaces: { single: [], mgmt: [], thread_bb: [] }, global: [], count: 0 };
  for (const id of ifaceIds(d.mode)) {
    const i = d[id];
    const e = out.ifaces[id];
    if (i.tagged && wholeNumber(i.vlan, 1, VLAN_MAX) === null)
      e.push('Enter a VLAN ID from 1 to 4094.');
    if (!i.dhcp) staticProblems(i, e);
    out.count += e.length;
  }
  if (d.mode === 'split') {
    const a1 = d.mgmt;
    const b1 = d.thread_bb;
    const va = wholeNumber(a1.vlan, 1, VLAN_MAX);
    const vb = wholeNumber(b1.vlan, 1, VLAN_MAX);
    if (!a1.tagged && !b1.tagged)
      out.global.push('Only one of the two interfaces can be untagged.');
    else if (a1.tagged && b1.tagged && va !== null && va === vb)
      out.global.push('Management and Thread backbone need different VLAN IDs.');
    const pa = !a1.dhcp && parseCidr(a1.cidr);
    const pb = !b1.dhcp && parseCidr(b1.cidr);
    if (pa && pb) {
      const mask = (ipv4ToNumber(pa.mask) & ipv4ToNumber(pb.mask)) >>> 0; // the shorter prefix
      if ((ipv4ToNumber(pa.addr) & mask) >>> 0 === (ipv4ToNumber(pb.addr) & mask) >>> 0)
        out.global.push('Management and Thread backbone cannot be in the same subnet.');
    }
  }
  out.count += out.global.length;
  return out;
}

function onOff(on: boolean): string {
  return on ? 'On' : 'Off';
}

/** Rows of what Apply changes, from the running draft `cur` to `d`. */
export function changes(cur: Draft, d: Draft): ChangeRow[] {
  const rows: ChangeRow[] = [];
  if (cur.mode !== d.mode)
    rows.push({ what: 'Setup', from: SETUP_NAMES[cur.mode], to: SETUP_NAMES[d.mode] });
  const running = ifaceIds(cur.mode);
  for (const id of ifaceIds(d.mode)) {
    const inUse = running.includes(id);
    for (const [suffix, text] of [
      [' VLAN', vlanText],
      [' IPv4', ipText],
    ] as const) {
      const from = inUse ? text(cur[id]) : 'Not in use';
      const to = text(d[id]);
      if (from !== to) rows.push({ what: IFACE_NAMES[id] + suffix, from, to });
    }
  }
  if (cur.trel !== d.trel) rows.push({ what: TREL_NAME, from: onOff(cur.trel), to: onOff(d.trel) });
  return rows;
}

/** The draft differs from the running one in TREL only: such a change is sent at once, without a trial. */
export function trelOnly(cur: Draft, d: Draft): boolean {
  const rows = changes(cur, d);
  return rows.length === 1 && rows[0]?.what === TREL_NAME;
}

/** PUT /device/network body of a draft (validate it first; throws like networkConfig). */
export function requestBody(d: Draft): Record<string, unknown> {
  const form: Parameters<typeof networkConfig>[0] = { mode: d.mode, trel: d.trel };
  for (const id of ifaceIds(d.mode)) {
    const i = d[id];
    const p = i.dhcp ? null : parseCidr(i.cidr);
    form[id] = {
      vlan: i.tagged ? i.vlan : '0',
      dhcp: i.dhcp,
      addr: p ? p.addr : '',
      mask: p ? p.mask : '',
      gw: unset(i.gw),
      dns: unset(i.dns),
    };
  }
  return networkConfig(form);
}

/** Where the page answers after Apply: the management interface of the draft. */
export function reachText(d: Draft): string {
  const split = d.mode === 'split';
  const i = d[split ? 'mgmt' : 'single'];
  if (!i.dhcp) {
    const p = parseCidr(i.cidr);
    return `http://${p ? p.addr : '?'}`;
  }
  if (!split) return 'the address your DHCP server gives the board';
  return `the address the DHCP server ${i.tagged ? `on VLAN ${String(i.vlan).trim()}` : 'of the untagged network'} gives the board`;
}

/** VLAN IDs of the tagged interfaces of the draft's mode: the switch port must carry them. */
export function taggedVlans(d: Draft): string[] {
  return ifaceIds(d.mode)
    .filter((id) => d[id].tagged)
    .map((id) => String(d[id].vlan).trim());
}

/* ---- TREL ---- */

function radioPref(
  p: RadioPreference | null | undefined,
  radio: 'ieee802154' | 'trel',
): number | null {
  const v = p?.[radio];
  return typeof v === 'number' ? v : null;
}

function percent(pref: number): string {
  return `${Math.round((pref * 100) / 255)}%`;
}

/** "15.4 90% · TREL 22%" as parts; `low` marks a TREL figure below the radio's. [] when neither radio is used. */
export function preferenceParts(
  p: RadioPreference | null | undefined,
): { text: string; low: boolean }[] {
  const radio = radioPref(p, 'ieee802154');
  const trel = radioPref(p, 'trel');
  const parts: { text: string; low: boolean }[] = [];
  if (radio !== null) parts.push({ text: `15.4 ${percent(radio)}`, low: false });
  if (radio !== null && trel !== null) parts.push({ text: ' · ', low: false });
  if (trel !== null) {
    parts.push({ text: 'TREL ', low: false });
    parts.push({ text: percent(trel), low: radio !== null && trel < radio });
  }
  return parts;
}

export type TrelPeerView = {
  ext_address: string;
  address: string;
  panId: string;
  network: 'this' | 'other' | '-';
  tone: Tone;
  prefParts: { text: string; low: boolean }[];
};

/** One row of the TREL peer table; a `same_network` that is not a boolean is unknown. */
export function trelPeerView(p: TrelPeer): TrelPeerView {
  const known = typeof p.same_network === 'boolean';
  return {
    ext_address: p.ext_address,
    address: p.address,
    panId: p.ext_pan_id || '-',
    network: !known ? '-' : p.same_network ? 'this' : 'other',
    tone: !known ? 'plain' : p.same_network ? 'ok' : 'bad',
    prefParts: preferenceParts(p.preference),
  };
}

export type TrelView =
  | { available: false }
  | {
      available: true;
      chip: string;
      tone: Tone;
      hint: string;
      where: string;
      peers: string;
      peersOther: string;
      tx: string;
      rx: string;
      failures: string;
      peerList: TrelPeerView[];
    };

/** The TREL card for status.trel (null in a build without TREL: no card) and the running mode. */
export function trelView(trel: TrelStatus | null | undefined, mode: string): TrelView {
  if (!trel) return { available: false };
  const other = typeof trel.peers_other === 'number' ? trel.peers_other : 0;
  const base = {
    available: true as const,
    where: mode === 'split' ? 'On Thread backbone' : 'On Ethernet port',
    peers: groupNumber(trel.peers),
    peersOther:
      other > 0
        ? `+ ${groupNumber(other)}${other === 1 ? ' peer of another network' : ' peers of other networks'}`
        : '',
    tx: groupNumber(trel.tx_packets),
    rx: groupNumber(trel.rx_packets),
    failures: groupNumber(trel.tx_failures),
    peerList: (trel.peer_list ?? []).map(trelPeerView),
  };
  if (!trel.enabled)
    return {
      ...base,
      chip: 'Off',
      tone: 'plain',
      hint:
        trel.active === true
          ? 'Turning off: TREL still runs and stops at the next Thread start.'
          : 'Thread mesh links use the radio only.',
    };
  if (trel.active === null || trel.active === undefined)
    return {
      ...base,
      chip: 'Unknown',
      tone: 'warn',
      hint: 'The state could not be read right now (OpenThread busy or not running).',
    };
  if (!trel.active)
    return {
      ...base,
      chip: 'Waiting for Thread',
      tone: 'warn',
      hint: 'TREL starts when Thread runs.',
    };
  return {
    ...base,
    chip: 'Active',
    tone: 'ok',
    hint: trel.peers
      ? ''
      : 'No peers yet: no other border router of this Thread network speaks TREL on this link. Check with avahi-browse -rt _trel._udp.',
  };
}
