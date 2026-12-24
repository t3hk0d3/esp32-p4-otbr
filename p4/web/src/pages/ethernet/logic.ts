// The Ethernet setup: ported from EthernetLogic (static/ethernet.js) with today's texts. validate() mirrors the
// firmware's netcfg_validate (p4/components/netcfg/config.c): keep the two identical.

import type {
  DeviceNetwork,
  Ipv6Mode,
  NetworkConfig,
  NetworkInterface,
  Role,
  TrelPeer,
  TrelStatus,
  VlanConfig,
} from '../../api/types';
import { groupNumber } from '../../lib/format';
import { cleanIpv6Input, formatIpv6, parseIpv6, staticIpv6Problem } from '../../lib/ipv6';
import { ROLES, vlanLabel, withRole } from '../../lib/network_roles';
import { preferenceParts } from '../../lib/radio_pref';
import { IP6_MODE_WORDS, ROLE_WORDS } from '../../lib/words';

export type VlanDraft = {
  /** Identifies the network while the form edits it; the running draft and the edited one share it. */
  key: number;
  tagged: boolean;
  vlan: string;
  dhcp: boolean;
  cidr: string;
  gw: string;
  dns: string;
  ipv6: Ipv6Mode;
  /** The address field of the static mode; it keeps its text while another mode is chosen. */
  ipv6addr: string;
  roles: readonly Role[];
};

export type Draft = { vlans: VlanDraft[]; trel: boolean };

/** Problems per network (in list order), problems of the whole list, and their count. */
export type Validation = { vlans: string[][]; global: string[]; count: number };
export type ChangeRow = { what: string; from: string; to: string };
export type Tone = 'ok' | 'warn' | 'bad' | 'plain';

const VLAN_MAX = 4094;
const VLANS_MAX = 2;
/** The DNS slot of the board that takes the advertised server; the ones before it are IPv4. */
const ADVERTISED_SLOT = 2;
const TREL_NAME = 'TREL (Thread over Ethernet)';
const NO_ROLES = 'This network carries nothing. Give it a role or remove it.';
const BACKBONE_IPV6 =
  'IPv6: the Thread backbone needs automatic IPv6. Set IPv6 to Automatic here, or move the Thread backbone.';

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

function defaultNetwork(key: number): VlanDraft {
  return {
    key,
    tagged: false,
    vlan: '',
    dhcp: true,
    cidr: '',
    gw: '',
    dns: '',
    ipv6: 'slaac',
    ipv6addr: '',
    roles: [...ROLES],
  };
}

/** Roles in matrix order, each once. */
function inOrder(roles: readonly Role[]): Role[] {
  return ROLES.filter((r) => roles.includes(r));
}

/** Draft of an API configuration, or of the default (one untagged DHCP network) when null. A configuration without "trel" runs TREL. */
export function draftFromConfig(cfg: NetworkConfig | null | undefined): Draft {
  const trel = !(cfg && cfg.trel === false);
  if (!cfg || !Array.isArray(cfg.vlans) || cfg.vlans.length === 0)
    return { vlans: [defaultNetwork(1)], trel };
  const set = (v: unknown) => (typeof v === 'string' && v && v !== '0.0.0.0' ? v : '');
  const vlans = cfg.vlans.map((c: VlanConfig, i): VlanDraft => {
    const v4 = c.ipv4 ?? { dhcp: true };
    const prefix = v4.dhcp ? null : maskToPrefix(String(v4.mask ?? ''));
    return {
      key: i + 1,
      tagged: c.vlan !== 0,
      vlan: c.vlan ? String(c.vlan) : '',
      dhcp: !!v4.dhcp,
      cidr: v4.dhcp ? '' : String(v4.addr ?? '') + (prefix === null ? '' : `/${prefix}`),
      gw: set(v4.gw),
      dns: set(v4.dns),
      ipv6: c.ipv6?.mode ?? 'slaac',
      ipv6addr: c.ipv6?.mode === 'static' ? String(c.ipv6.addr ?? '') : '',
      roles: inOrder(Array.isArray(c.roles) ? c.roles : []),
    };
  });
  return { vlans, trel };
}

/** The tag in words: "Untagged" or "VLAN 20" ("VLAN ?" while the ID is empty). */
export function vlanText(i: VlanDraft): string {
  if (!i.tagged) return vlanLabel(0);
  const n = wholeNumber(i.vlan, 1, VLAN_MAX); // "010" and "10" are the same VLAN
  return n === null ? `VLAN ${String(i.vlan).trim() || '?'}` : vlanLabel(n);
}

/** The board stores an unset gateway or DNS server as 0.0.0.0. */
function unset(text: string): string {
  const t = String(text).trim();
  return t === '0.0.0.0' ? '' : t;
}

export function ipText(i: VlanDraft): string {
  if (i.dhcp) return 'Automatic (DHCP)';
  const gw = String(i.gw).trim();
  const dns = String(i.dns).trim();
  return `Static ${String(i.cidr).trim() || '?'}${gw ? `, gateway ${gw}` : ''}${dns ? `, DNS ${dns}` : ''}`;
}

/** The static address field in the form the board prints; null while it does not parse. */
function ipv6Address(n: VlanDraft): string | null {
  const groups = parseIpv6(cleanIpv6Input(n.ipv6addr));
  return groups ? formatIpv6(groups) : null;
}

/** The static address for a sentence: as typed while it does not parse. */
function ipv6Shown(n: VlanDraft): string {
  return ipv6Address(n) ?? (cleanIpv6Input(n.ipv6addr) || '?');
}

export function ipv6Text(n: VlanDraft): string {
  const word = IP6_MODE_WORDS[n.ipv6];
  return n.ipv6 === 'static' ? `${word} ${ipv6Shown(n)}` : word;
}

/** The board's checks of a network's IPv6 mode: only automatic on the Thread backbone, a usable static address. */
function ipv6Problems(n: VlanDraft, e: string[]): void {
  if (n.ipv6 !== 'slaac' && n.roles.includes('thread-backbone')) {
    e.push(BACKBONE_IPV6);
  } else if (n.ipv6 === 'static') {
    const problem = staticIpv6Problem(cleanIpv6Input(n.ipv6addr));
    if (problem) e.push(problem);
  }
}

/** The board's checks of a static interface: address, prefix, gateway and DNS server. */
function staticProblems(i: VlanDraft, e: string[]): void {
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

/**
 * Problems of the draft, by the board's own rules (netcfg_validate): per network its tagging, its static IPv4, its
 * roles and its IPv6 mode; between the networks the tags and subnets (named on the second network, as the board
 * does); for the list the Admin, Thread backbone and one-network rules.
 */
export function validate(d: Draft): Validation {
  const out: Validation = { vlans: d.vlans.map(() => []), global: [], count: 0 };
  d.vlans.forEach((n, idx) => {
    const e = out.vlans[idx] as string[];
    if (n.tagged && wholeNumber(n.vlan, 1, VLAN_MAX) === null)
      e.push('Enter a VLAN ID from 1 to 4094.');
    if (!n.dhcp) staticProblems(n, e);
    if (n.roles.length === 0) e.push(NO_ROLES);
    ipv6Problems(n, e);
    for (let j = 0; j < idx; j++) {
      const o = d.vlans[j] as VlanDraft;
      if (!o.tagged && !n.tagged) {
        e.push('Only one network can be untagged.');
      } else if (o.tagged && n.tagged) {
        const a = wholeNumber(o.vlan, 1, VLAN_MAX);
        if (a !== null && a === wholeNumber(n.vlan, 1, VLAN_MAX))
          e.push('Another network already uses this VLAN ID.');
      }
      const po = !o.dhcp && parseCidr(o.cidr);
      const pn = !n.dhcp && parseCidr(n.cidr);
      if (po && pn) {
        const mask = (ipv4ToNumber(po.mask) & ipv4ToNumber(pn.mask)) >>> 0; // the shorter prefix
        if ((ipv4ToNumber(po.addr) & mask) >>> 0 === (ipv4ToNumber(pn.addr) & mask) >>> 0)
          e.push('The other network is already in this subnet.');
      }
    }
  });
  const has = (role: Role) => d.vlans.some((n) => n.roles.includes(role));
  if (d.vlans.length > VLANS_MAX) out.global.push('At most two networks are possible.');
  if (!has('admin')) out.global.push('No network carries Admin.');
  if (!has('thread-backbone')) out.global.push('No network carries the Thread backbone.');
  if (d.vlans.filter((n) => n.roles.includes('thread-backbone')).length > 1)
    out.global.push('Only one network can carry the Thread backbone.');
  if (d.vlans.length === 1 && (d.vlans[0] as VlanDraft).roles.length < ROLES.length)
    out.global.push('With one network, it carries every role.');
  out.count = out.vlans.reduce((sum, e) => sum + e.length, 0) + out.global.length;
  return out;
}

function onOff(on: boolean): string {
  return on ? 'On' : 'Off';
}

/** The networks of the draft that carry the role, as their tags ("off" when none). */
function carriers(d: Draft, role: Role): string {
  const list = d.vlans.filter((n) => n.roles.includes(role)).map(vlanText);
  return list.length ? list.join(', ') : 'off';
}

/** The keys of the networks that carry the role. */
function carrierKeys(d: Draft, role: Role): number[] {
  return d.vlans.filter((n) => n.roles.includes(role)).map((n) => n.key);
}

/** Rows of what Apply changes, from the running draft `cur` to `d`. */
export function changes(cur: Draft, d: Draft): ChangeRow[] {
  const rows: ChangeRow[] = [];
  const from = cur.vlans.map(vlanText).join(', ');
  const to = d.vlans.map(vlanText).join(', ');
  if (from !== to) rows.push({ what: 'Networks', from, to });
  for (const n of d.vlans) {
    const before = cur.vlans.find((c) => c.key === n.key);
    const was = before ? ipText(before) : 'Not in use';
    const now = ipText(n);
    if (was !== now) rows.push({ what: `${vlanText(n)} IPv4`, from: was, to: now });
    const was6 = before ? ipv6Text(before) : 'Not in use';
    const now6 = ipv6Text(n);
    if (was6 !== now6 && (before || n.ipv6 !== 'slaac'))
      rows.push({ what: `${vlanText(n)} IPv6`, from: was6, to: now6 });
  }
  for (const role of ROLES) {
    const was = carrierKeys(cur, role).join();
    const now = carrierKeys(d, role).join();
    if (was !== now)
      rows.push({ what: ROLE_WORDS[role].name, from: carriers(cur, role), to: carriers(d, role) });
  }
  if (cur.trel !== d.trel) rows.push({ what: TREL_NAME, from: onOff(cur.trel), to: onOff(d.trel) });
  return rows;
}

/** The draft differs from the running one in TREL only: such a change is sent at once, without a trial. */
export function trelOnly(cur: Draft, d: Draft): boolean {
  const rows = changes(cur, d);
  return rows.length === 1 && rows[0]?.what === TREL_NAME;
}

/** The "ipv6" key of a network's body: none for automatic. */
function ipv6Body(n: VlanDraft, name: string): Pick<VlanConfig, 'ipv6'> {
  if (n.ipv6 === 'slaac') return {};
  if (n.ipv6 === 'off') return { ipv6: { mode: 'off' } };
  const addr = ipv6Address(n);
  if (addr === null) throw new Error(`${name}: enter a valid IPv6 address.`);
  return { ipv6: { mode: 'static', addr } };
}

/** PUT /device/network body of a draft (validate it first; throws an Error with a text the user can act on). */
export function requestBody(d: Draft): NetworkConfig {
  const vlans = d.vlans.map((n): VlanConfig => {
    const name = vlanText(n);
    const vlan = n.tagged ? wholeNumber(n.vlan, 1, VLAN_MAX) : 0;
    if (vlan === null) throw new Error(`${name}: enter a VLAN ID from 1 to 4094.`);
    const roles = inOrder(n.roles);
    const ipv6 = ipv6Body(n, name);
    if (n.dhcp) return { vlan, ipv4: { dhcp: true }, ...ipv6, roles };
    const p = parseCidr(n.cidr);
    if (!p) throw new Error(`${name}: enter the address with its prefix length.`);
    const ipv4: Record<string, unknown> = { dhcp: false, addr: p.addr, mask: p.mask };
    const gw = unset(n.gw);
    const dns = unset(n.dns);
    if (gw && !ipv4Valid(gw)) throw new Error(`${name}: the gateway is not an IPv4 address.`);
    if (dns && !ipv4Valid(dns)) throw new Error(`${name}: the DNS server is not an IPv4 address.`);
    if (gw) ipv4.gw = gw;
    if (dns) ipv4.dns = dns;
    return { vlan, ipv4, ...ipv6, roles };
  });
  return { vlans, trel: d.trel };
}

/**
 * Two drafts say the same to the board: equal request bodies, networks compared as a set (the board may list them in
 * another order), whatever their keys. False when either draft cannot be sent.
 */
export function sameConfig(a: Draft, b: Draft): boolean {
  const text = (d: Draft): string | null => {
    try {
      const body = requestBody(d);
      return JSON.stringify({ ...body, vlans: [...body.vlans].sort((x, y) => x.vlan - y.vlan) });
    } catch {
      return null;
    }
  };
  const ta = text(a);
  return ta !== null && ta === text(b);
}

/** Where the page answers after Apply: a network of the draft with Admin, a static one first. */
export function reachText(d: Draft): string {
  const admin = d.vlans.filter((n) => n.roles.includes('admin'));
  const stat = admin.find((n) => !n.dhcp);
  if (stat) {
    const p = parseCidr(stat.cidr);
    return `http://${p ? p.addr : '?'}`;
  }
  const n = admin[0] ?? d.vlans[0];
  if (d.vlans.length < 2 || !n) return 'the address your DHCP server gives the board';
  return `the address the DHCP server ${n.tagged ? `on VLAN ${String(n.vlan).trim()}` : 'of the untagged network'} gives the board`;
}

/** VLAN IDs of the tagged networks of the draft: the switch port must carry them. */
export function taggedVlans(d: Draft): string[] {
  return d.vlans.filter((n) => n.tagged).map((n) => String(n.vlan).trim());
}

/** Keys of networks added while editing never meet the keys of draftFromConfig (1, 2). */
let addedKeys = 100;

/** What the board knows a network by: its tag ("0" untagged, else the VLAN ID); null while the ID is not valid. */
function tagOf(n: VlanDraft): string | null {
  if (!n.tagged) return '0';
  const id = wholeNumber(n.vlan, 1, VLAN_MAX);
  return id === null ? null : String(id);
}

/** The tags of the networks that carry the role, in list order. */
function carrierTags(d: Draft, role: Role): (string | null)[] {
  return d.vlans.filter((n) => n.roles.includes(role)).map(tagOf);
}

/**
 * The draft with the running draft's keys, matched by tag: a network takes the key of the running network with its
 * tag; one without a running match keeps its key when no running network uses it, else gets a fresh one. Order and
 * settings stay.
 */
export function rekeyByTag(d: Draft, cur: Draft): Draft {
  const free = [...cur.vlans];
  const taken = new Set<number>();
  const matched = d.vlans.map((n) => {
    const tag = tagOf(n);
    const i = tag === null ? -1 : free.findIndex((c) => tagOf(c) === tag);
    if (i < 0) return null;
    const [c] = free.splice(i, 1);
    taken.add((c as VlanDraft).key);
    return (c as VlanDraft).key;
  });
  const running = new Set(cur.vlans.map((c) => c.key));
  const vlans = d.vlans.map((n, i) => {
    let key = matched[i] ?? n.key;
    if (matched[i] === null && (running.has(key) || taken.has(key))) {
      addedKeys += 1;
      key = addedKeys;
    }
    taken.add(key);
    return { ...n, key };
  });
  return { ...d, vlans };
}

/** A second network: tagged, DHCP, no roles. With two networks already, the draft unchanged. */
export function addNetwork(d: Draft): Draft {
  if (d.vlans.length >= VLANS_MAX) return d;
  addedKeys += 1;
  const n: VlanDraft = { ...defaultNetwork(addedKeys), tagged: true, roles: [] };
  return { ...d, vlans: [...d.vlans, n] };
}

/**
 * Remove a network; the one left carries every role, the Thread backbone with them, so its IPv6 is automatic. The
 * draft unchanged for a single network or an unknown key.
 */
export function removeNetwork(d: Draft, key: number): Draft {
  if (d.vlans.length < 2 || !d.vlans.some((n) => n.key === key)) return d;
  const left = d.vlans
    .filter((n) => n.key !== key)
    .map((n): VlanDraft => ({ ...n, ipv6: 'slaac', roles: [...ROLES] }));
  return { ...d, vlans: left };
}

/** The Thread backbone moves to the network; every other role stays where it is. */
export function setBackbone(d: Draft, key: number): Draft {
  if (!d.vlans.some((n) => n.key === key)) return d;
  return {
    ...d,
    vlans: d.vlans.map((n) => {
      const others = n.roles.filter((r) => r !== 'thread-backbone');
      return { ...n, roles: inOrder(n.key === key ? [...others, 'thread-backbone'] : others) };
    }),
  };
}

/** Flip a role on a network; the Thread backbone is a radio, so it moves instead. One network carries everything. */
export function toggleRole(d: Draft, key: number, role: Role): Draft {
  if (role === 'thread-backbone') return setBackbone(d, key);
  if (d.vlans.length < 2) return d;
  return {
    ...d,
    vlans: d.vlans.map((n) => {
      if (n.key !== key) return n;
      const on = n.roles.includes(role);
      return { ...n, roles: inOrder(on ? n.roles.filter((r) => r !== role) : [...n.roles, role]) };
    }),
  };
}

/**
 * What the review warns about (it never blocks): the Thread backbone on another network (by tag, whatever the keys);
 * the last network with a service losing its role; a network losing IPv6, its automatic addresses or its static one; a
 * static address in the /64 of another network's live address (`net`). Zigbee is warned about while it runs (`zigbeeRuns`); for Home Assistant (Thread management), USB/IP and the RCP proxy the
 * page cannot tell, so the text says "if you use".
 */
export function reviewWarnings(
  cur: Draft,
  d: Draft,
  zigbeeRuns: boolean,
  net: DeviceNetwork | null,
): string[] {
  const out: string[] = [];
  const was = carrierTags(cur, 'thread-backbone')[0];
  const now = d.vlans.find((n) => n.roles.includes('thread-backbone'));
  if (now && was !== undefined && tagOf(now) !== was) {
    const mgmt =
      carrierTags(cur, 'thread-mgmt').sort().join() === carrierTags(d, 'thread-mgmt').sort().join();
    out.push(
      `Thread devices and the Matter server must reach ${vlanText(now)} after this. ${
        mgmt
          ? 'Home Assistant keeps using the address of the network with Thread management.'
          : 'Point Home Assistant at the address of the network with Thread management.'
      }`,
    );
  }
  const lost = (role: Role) =>
    carrierKeys(cur, role).length > 0 && carrierKeys(d, role).length === 0;
  if (lost('thread-mgmt'))
    out.push(
      'If you use Home Assistant, no network will carry Thread management: Home Assistant loses its connection and Thread changes are refused on every network.',
    );
  if (zigbeeRuns && lost('zigbee'))
    out.push('Zigbee is running and no network will carry it: ZHA loses its connection.');
  if (lost('usb-ip'))
    out.push('If you use USB/IP, no network will carry it: its clients lose the connection.');
  if (lost('rcp-proxy'))
    out.push(
      'If you use the RCP proxy, no network will carry it: its clients lose the connection.',
    );
  for (const n of d.vlans) out.push(...ipv6Warnings(cur, d, n, net));
  return out;
}

/**
 * The running network that `n` of the draft `d` is: the one with its key, else the one with its tag when that was
 * removed from the draft and added again.
 */
function runningNetwork(cur: Draft, d: Draft, n: VlanDraft): VlanDraft | undefined {
  const tag = tagOf(n);
  return (
    cur.vlans.find((c) => c.key === n.key) ??
    cur.vlans.find((c) => tag !== null && tagOf(c) === tag && !d.vlans.some((v) => v.key === c.key))
  );
}

/** The warnings about the IPv6 of one network of the draft `d`. */
function ipv6Warnings(cur: Draft, d: Draft, n: VlanDraft, net: DeviceNetwork | null): string[] {
  const out: string[] = [];
  const name = vlanText(n);
  const before = runningNetwork(cur, d, n);
  const was = before?.ipv6 === 'static' ? ipv6Shown(before) : null;
  if (n.ipv6 === 'off' && before?.ipv6 !== 'off') {
    const live = before && vlanText(before) === name ? liveInterface(net, before) : null;
    out.push(
      n.dhcp && live && !live.ipv4
        ? `${name} has no IPv4 address now: with IPv6 off the board cannot be reached there until it gets one.`
        : `${name} will have no IPv6: the page, Home Assistant and other clients reach the board by IPv4 only there.`,
    );
  } else if (n.ipv6 === 'static' && before?.ipv6 === 'slaac')
    out.push(
      `${name} loses its automatic IPv6 addresses: the board answers at ${ipv6Shown(n)} and at its IPv4 address there.`,
    );
  else if (was !== null && (n.ipv6 === 'slaac' || was !== ipv6Shown(n)))
    out.push(`${name}: the board no longer answers at ${was}.`);
  const other = n.ipv6 === 'static' ? samePrefixElsewhere(cur, d, n, net) : null;
  if (other !== null)
    out.push(
      `${ipv6Shown(n)} is in the same /64 as an address the board has on ${other}. Use a /64 that no other network uses: the board does not check this.`,
    );
  return out;
}

/** The other running network with a live address, not a link-local one, in the /64 of the static address of `n`; else null. */
function samePrefixElsewhere(
  cur: Draft,
  d: Draft,
  n: VlanDraft,
  net: DeviceNetwork | null,
): string | null {
  const prefix = parseIpv6(cleanIpv6Input(n.ipv6addr))?.slice(0, 4).join();
  if (prefix === undefined) return null;
  // The running networks: a live address belongs to the VLAN ID it runs on, not to the one typed for it now.
  const others = d.vlans.filter((v) => v !== n).map((v) => runningNetwork(cur, d, v));
  const other = cur.vlans.find((o) => {
    if (!others.includes(o)) return false;
    const live = liveInterface(net, o);
    return (live?.ipv6 ?? []).some((a) => parseIpv6(a)?.slice(0, 4).join() === prefix);
  });
  return other ? vlanText(other) : null;
}

/* ---- the network cards and the role matrix ---- */

/**
 * The heading of a network's card and matrix column: its tag. A tagged network without an ID yet is "New network"
 * while it does not run (`cur` has no network with its key), else "VLAN ?".
 */
export function networkTitle(n: VlanDraft, cur: Draft | null): string {
  if (n.tagged && String(n.vlan).trim() === '' && !cur?.vlans.some((c) => c.key === n.key))
    return 'New network';
  return vlanText(n);
}

/** What the network carries, in one line. One network carries every role. */
export function carriesText(d: Draft, key: number): string {
  const n = d.vlans.find((x) => x.key === key);
  if (d.vlans.length < 2) return 'Carries everything. Add a second network to separate services.';
  const names = inOrder(n?.roles ?? []).map((r) => ROLE_WORDS[r].name);
  return names.length ? `Carries ${names.join(', ')}.` : 'Carries nothing.';
}

/** The head of the cards: how many networks of the board's two, and whether one can be added (and why not). */
export function networksHead(d: Draft): { count: string; canAdd: boolean; reason: string } {
  const canAdd = d.vlans.length < VLANS_MAX;
  return {
    count: `${d.vlans.length} of ${VLANS_MAX}`,
    canAdd,
    reason: canAdd ? '' : 'The board supports two networks.',
  };
}

const IP6_MODES: readonly Ipv6Mode[] = ['slaac', 'static', 'off'];

/**
 * The IPv6 control of a network; null with one network, which has none. The Thread backbone's network takes
 * Automatic only, with the reason.
 */
export function ipv6Choice(
  d: Draft,
  key: number,
): {
  value: Ipv6Mode;
  options: { value: Ipv6Mode; text: string; disabled: boolean }[];
  reason: string;
} | null {
  const n = d.vlans.find((x) => x.key === key);
  if (d.vlans.length < 2 || !n) return null;
  const backbone = n.roles.includes('thread-backbone');
  return {
    value: n.ipv6,
    options: IP6_MODES.map((value) => ({
      value,
      text: IP6_MODE_WORDS[value],
      disabled: backbone && value !== 'slaac',
    })),
    reason: backbone
      ? "The Thread backbone's network must use automatic IPv6: the border router needs router advertisements there."
      : '',
  };
}

/** What the chosen IPv6 mode of a network does. */
export function ipv6Hint(d: Draft, key: number): string {
  const n = d.vlans.find((x) => x.key === key);
  if (d.vlans.length < 2)
    return 'With one network IPv6 is automatic. With two, the one without the Thread backbone can use Static or Off.';
  if (!n) return '';
  if (n.ipv6 === 'off') return 'No IPv6 on this network: the board is reached by IPv4 only here.';
  if (n.ipv6 === 'static')
    return 'The prefix length is always /64. Use a /64 that no other network uses. Devices outside it reach the board only if your router sends router advertisements on this network.';
  return n.roles.includes('thread-backbone')
    ? "Addresses come from your router's advertisements, and so does a DNS server that is used when the IPv4 one does not answer."
    : "Addresses come from your router's advertisements. A DNS server advertised here is not used.";
}

/** The accessible name of a matrix cell: the role on the network. */
export function matrixLabel(role: Role, title: string): string {
  return `${ROLE_WORDS[role].name} on ${title}`;
}

/** The live interface of a running network (`running` is its running draft): the one with its tag. */
export function liveInterface(
  net: DeviceNetwork | null,
  running: VlanDraft | undefined,
): NetworkInterface | null {
  if (!running) return null;
  const vlan = running.tagged ? wholeNumber(running.vlan, 1, VLAN_MAX) : 0;
  const list = Array.isArray(net?.interfaces) ? net.interfaces : [];
  return list.find((i) => i?.vlan === vlan) ?? null;
}

/** The time servers of the interface when its DHCP lease named them (`dhcp_iface` "single" is `eth`). */
export function timeServersOn(
  live: NetworkInterface | null,
  row: { iface: string; text: string } | null,
): string | null {
  if (!live || !row) return null;
  const name = row.iface === 'single' ? 'eth' : row.iface;
  return live.name === name ? row.text : null;
}

/** The IPv4 row of a running network: the live address and where it comes from. */
export function ipv4Fact(live: NetworkInterface | null, running: VlanDraft): string {
  return `${live?.ipv4 || 'none yet'} ${running.dhcp ? 'from DHCP' : 'static'}`;
}

/** Two address texts name the same address (the board prints live ones uncompressed). */
function sameAddress(text: string, groups: readonly number[]): boolean {
  return parseIpv6(text)?.join() === groups.join();
}

/** What the IPv6 row of a running network says, a line each. */
export type Ipv6Fact = {
  /** The live addresses as the board prints them, or "none yet" alone; empty with IPv6 off. */
  addresses: string[];
  mode: 'automatic' | 'static' | 'off';
  /** The configured address the board does not have, '' without one and while the link is down. */
  note: string;
};

/** The IPv6 row of a running network: the live addresses and the mode; a configured address the board does not have. */
export function ipv6Fact(live: NetworkInterface | null, running: VlanDraft): Ipv6Fact {
  if (running.ipv6 === 'off') return { addresses: [], mode: 'off', note: '' };
  const list = Array.isArray(live?.ipv6) ? live.ipv6 : [];
  const want = running.ipv6 === 'static' ? parseIpv6(cleanIpv6Input(running.ipv6addr)) : null;
  const missing = want && live?.link !== false && !list.some((a) => sameAddress(a, want));
  return {
    addresses: list.length ? list : ['none yet'],
    mode: running.ipv6 === 'static' ? 'static' : 'automatic',
    note: missing ? `(${formatIpv6(want)} not in use)` : '',
  };
}

/** The board's DNS servers in the order it asks them; null (no row) when the board does not say. */
export function dnsServersText(net: DeviceNetwork | null): string | null {
  const slots = net?.dns_servers;
  if (!Array.isArray(slots)) return null;
  const list = slots.flatMap((server, slot) => {
    const from =
      slot === ADVERTISED_SLOT && server?.includes(':')
        ? " (from the router's advertisements)"
        : '';
    return server ? [`${server}${from}`] : [];
  });
  return list.length ? list.join(', then ') : 'none';
}

/** A static network's gateway and DNS server ('' for DHCP). */
export function configuredText(running: VlanDraft): string {
  if (running.dhcp) return '';
  const parts = [
    unset(running.gw) && `gateway ${unset(running.gw)}`,
    unset(running.dns) && `DNS ${unset(running.dns)}`,
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : 'no gateway or DNS server';
}

/** A network of the draft that does not run yet: what it will be. */
export function notInUseText(n: VlanDraft): string {
  const ipv6 =
    n.ipv6 === 'static' ? `, IPv6 static ${ipv6Shown(n)}` : n.ipv6 === 'off' ? ', IPv6 off' : '';
  return `Not in use yet. After you apply: ${vlanText(n)}, IPv4 ${ipText(n)}${ipv6}.`;
}

/* ---- TREL ---- */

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

/** Where TREL runs: the Ethernet port for one network, else the network with the Thread backbone, by its tag. */
function trelWhere(net: DeviceNetwork | null): string {
  const count = Array.isArray(net?.interfaces) ? net.interfaces.length : 0;
  const bb = withRole(net, 'thread-backbone')[0];
  if (count < 2 || !bb) return 'On Ethernet port';
  return bb.vlan === 0 ? 'On the untagged network' : `On ${vlanLabel(bb.vlan)}`;
}

/** The TREL card for status.trel (null in a build without TREL: no card) and the running networks. */
export function trelView(trel: TrelStatus | null | undefined, net: DeviceNetwork | null): TrelView {
  if (!trel) return { available: false };
  const other = typeof trel.peers_other === 'number' ? trel.peers_other : 0;
  const base = {
    available: true as const,
    where: trelWhere(net),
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
