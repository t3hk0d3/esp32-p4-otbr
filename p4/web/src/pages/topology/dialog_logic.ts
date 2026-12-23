// What the device dialog says (B 2.5, B 4.9, B 4.10): the chips, the facts, the router's neighbours and children, the
// raw service records, the pairing note, the addresses and the ping summary. Pure. Everything from the mesh stays
// text: a part becomes a link only for an http(s) app URL or the Open link of an IPv6 address with a numeric port, and
// a button only for a device of the model.

import type { PingResult, RadioPreference, RouterBans, SrpHost } from '../../api/types';
import { durationText, hex16 } from '../../lib/format';
import { radioPref } from '../../lib/radio_pref';
import { isBanned } from '../router_bans/logic';
import {
  type AddressClass,
  badgeText,
  type Device,
  deviceAddresses,
  linkQuality,
  lqTone,
  type Tone,
  transportParts,
  typeText,
} from './model';
import {
  lanAdvertised,
  type Model,
  nameOf,
  rlocOf,
  routerName,
  type ServiceItem,
  serviceItems,
  srpEntriesFor,
  srpServers,
  summaryOf,
} from './names';
import {
  appUrl,
  deviceText,
  hardwareText,
  hexText,
  infoText,
  omrAddress,
  timingText,
} from './records';
import { countOf } from './scan_logic';

/**
 * A piece of a line. A line is rendered as its parts, each an inline element, one after another with no separator
 * and no flex gap: the spaces between them are in their texts. A line break is the `Part[][]` nesting. `device`
 * makes the part a button that opens that device; `href` makes it a link (`_blank`, `noopener`).
 */
export type Part = { text: string; mono?: boolean; tone?: Tone; device?: string; href?: string };

export type Fact = { label: string; lines: Part[][] };

export type RawTable = {
  caption: Part[];
  rows: { key: string; value: string; noValue: boolean }[];
};

export type AddressView = {
  note: { text: string; tone: 'warn' | 'muted' } | null;
  lines: { tag: string; addr: string; internal: boolean }[];
  toggle: string | null;
};

export const PING_COUNT = 4;
export const PING_SIZE = 32;
export const PING_TIMEOUT_MS = 10000;
export const PING_NO_ANSWER =
  'No answer from the board. Another ping may be running; try again in a few seconds.';

export const NO_TXT = 'No TXT entries';
export const NO_VALUE = 'no value';

const DASH = '–';
const SLEEPY_NOTE = 'Sleepy devices answer when they next wake up.';
const PAIRING_NOTE =
  'Vendor, product and device type are not in these records: Matter publishes them only while the device is in pairing mode.';
const NOT_REPORTED = "Details unavailable: its parent didn't report it";
const NO_DETAIL = "Details unavailable: its parent didn't answer";
const NO_ROUTE = "No routable address yet. Hosts on your home network can't reach this device.";
const ADDRS_NOT_REPORTED = "This device didn't report its addresses.";
const MORE_TEXT = 'Show internal addresses (mesh-local, RLOC, link-local)';
const LESS_TEXT = 'Hide internal addresses';

const SERVICE_LABEL: Record<string, string> = {
  '_esphomelib._tcp': 'ESPHome API',
  '_http._tcp': 'Web server',
  '_matter._tcp': 'Matter',
  '_matterc._udp': 'Matter commissioning',
  '_hap._udp': 'HomeKit',
  '_meshcop._udp': 'Thread border agent',
  '_trel._udp': 'Thread radio link (TREL)',
};

const SERVER_STATE: Record<string, string> = {
  answered: 'answered',
  no_answer: "didn't answer",
  cut_short: 'answer cut short',
};

const THREAD_VERSION: Record<number, string> = { 2: '1.1', 3: '1.2', 4: '1.3', 5: '1.4' };

const ADDR_TAG: Partial<Record<AddressClass, string>> = {
  global: 'Global',
  ula: 'ULA',
  mleid: 'Mesh-local',
  rloc: 'RLOC',
  linklocal: 'Link-local',
  other: 'Other',
};

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** The value of `key` in a table of known words, looked up as an own property only. */
function known(table: Record<string, string>, key: string): string | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}

function one(text: string, flags: Omit<Part, 'text'> = {}): Part[][] {
  return [[{ text, ...flags }]];
}

/** A TCP/UDP port that a link can name: a whole number from 1 to 65535. */
function isPort(v: unknown): v is number {
  return Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 65535;
}

/** A button part that opens device `d`. */
function deviceButton(model: Model, d: Device): Part {
  return { text: nameOf(model, d), device: d.id };
}

/* ---- chips ---- */

/**
 * The type, "This board" or "Leader", the service kind of the device's records (never a second "Border router"), and
 * "Banned" for a device on the router ban list.
 */
export function chips(model: Model, d: Device, banned: boolean): string[] {
  const out = [typeText(d)];
  const badge = badgeText(d);
  if (badge) out.push(badge);
  const kind = summaryOf(model, d)?.kind;
  if (kind && !out.includes(kind)) out.push(kind);
  if (banned) out.push('Banned');
  return out;
}

/* ---- facts ---- */

/** Where a registered host's record came from; null when the host does not say (older firmware). */
function registeredWith(model: Model, host: SrpHost): Part[] | null {
  if (typeof host.lease_s === 'number') {
    return [{ text: `This board · lease ends in ${durationText(host.lease_s)}` }];
  }
  if (typeof host.source !== 'number') return null;
  const valid = typeof host.ttl_s === 'number' ? ` · record valid ${durationText(host.ttl_s)}` : '';
  const dev = model.byRloc.get(host.source);
  if (
    dev?.thisBoard ||
    srpServers(model).find((s) => s.rloc16 === host.source)?.this_board === true
  ) {
    return [{ text: `This board${valid}` }];
  }
  if (!dev) return [{ text: `Router ${hex16(host.source)}${valid}` }];
  return [deviceButton(model, dev), { text: ` (${hex16(host.source)})${valid}` }];
}

/** One line per service type, in first-seen order: label, type, ports, instances, encryption, and ESPHome's Open link. */
function serviceLines(model: Model, items: ServiceItem[]): Part[][] {
  const groups = new Map<string, ServiceItem[]>();
  for (const it of items) {
    const list = groups.get(it.service.type) ?? [];
    list.push(it);
    groups.set(it.service.type, list);
  }
  return [...groups].map(([type, list]) => {
    const first = list[0] as ServiceItem;
    const label = known(SERVICE_LABEL, type) ?? (first.service.instance || type);
    const line: Part[] = [{ text: `${label} ` }, { text: type, mono: true }];
    const ports = [
      ...new Set(list.map((it) => it.service.port).filter((p): p is number => p !== null)),
    ];
    const extra: string[] = [];
    if (ports.length) extra.push(`${ports.length === 1 ? 'port' : 'ports'} ${ports.join(', ')}`);
    if (list.length > 1) extra.push(`${list.length} instances`);
    if (
      type === '_esphomelib._tcp' &&
      first.summary.kind === 'ESPHome' &&
      first.summary.encrypted
    ) {
      extra.push('encrypted');
    }
    if (extra.length) line.push({ text: ` ${extra.join(' · ')}` });
    const port = first.service.port;
    if (type === '_http._tcp' && first.summary.kind === 'ESPHome' && isPort(port)) {
      const network = isObject(model.result.network) ? model.result.network : null;
      const addr = omrAddress(first.host.addresses ?? [], network);
      if (addr !== null)
        line.push({ text: ' ' }, { text: 'Open', href: `http://[${addr}]:${port}/` });
    }
    return line;
  });
}

/** The facts from the device's service records (B 2.5.1 item 3). */
function serviceFacts(model: Model, d: Device): Fact[] {
  const out: Fact[] = [];
  const sum = summaryOf(model, d);
  const text = deviceText(sum);
  if (text) out.push({ label: 'Device', lines: one(text) });
  if (sum?.kind === 'ESPHome') {
    if (sum.project) {
      const version = sum.projectVersion ? ` ${sum.projectVersion}` : '';
      out.push({ label: 'Project', lines: one(`${sum.project}${version}`) });
    }
    const api = sum.services.find((s) => s.type === '_esphomelib._tcp');
    if (api?.instance) out.push({ label: 'Node name', lines: one(api.instance, { mono: true }) });
  }
  if (sum?.kind === 'Matter') {
    if (sum.fabrics.length) {
      out.push({
        label: 'Fabrics',
        lines: sum.fabrics.map((f) => [
          { text: f.fabric, mono: true },
          { text: ' node ' },
          { text: f.node, mono: true },
        ]),
      });
    }
    const timing = timingText(sum);
    if (timing) out.push({ label: 'Retry timing', lines: one(timing) });
  }
  const rloc = rlocOf(d);
  const server = srpServers(model).find((s) => s.rloc16 === rloc);
  if (server) {
    const hosts = typeof server.hosts === 'number' ? server.hosts : 0;
    const state =
      typeof server.state === 'string' ? (known(SERVER_STATE, server.state) ?? server.state) : DASH;
    out.push({
      label: 'SRP server',
      lines: one(`Yes, ${countOf(hosts, 'device')} registered · ${state}`),
    });
  }
  const items = serviceItems(model, d);
  if (items.some((it) => it.service.type === '_trel._udp')) {
    out.push({ label: 'TREL', lines: one('Advertised on its LAN') });
  }
  // A border router can match its LAN advertisement and its own SRP host: the SRP host wins.
  const entries = srpEntriesFor(d, model.index);
  const host = entries.find((e) => !lanAdvertised(e.host))?.host ?? null;
  if (host) {
    out.push({
      label: 'SRP host',
      lines: one(`${host.name}.default.service.arpa`, { mono: true }),
    });
  } else if (entries[0]) {
    const name = entries[0].host.name;
    out.push({ label: 'SRP host', lines: one(`${DASH} (advertised on the LAN as ${name})`) });
  } else {
    out.push({ label: 'SRP host', lines: one('Not registered') });
  }
  const reg = host ? registeredWith(model, host) : null;
  if (reg) out.push({ label: 'Registered with', lines: [reg] });
  if (items.length) out.push({ label: 'Services', lines: serviceLines(model, items) });
  return out;
}

/** The facts from the scan's device info (B 2.5.1 item 4); none without info or for a state not listed. */
function infoFacts(d: Device): Fact[] {
  const info = d.info;
  if (!isObject(info)) return [];
  if (info.state === 'no_answer') {
    return [
      { label: 'Device info', lines: one(d.sleepy ? 'no answer (sleepy device)' : 'no answer') },
    ];
  }
  if (info.state === 'cut_short') {
    return [{ label: 'Device info', lines: one('not asked (scan time limit)') }];
  }
  if (info.state !== 'answered') return [];
  const out: Fact[] = [];
  const hardware = hardwareText(info);
  if (hardware !== null) out.push({ label: 'Hardware', lines: one(hardware) });
  if (infoText(info.thread_stack_version) !== '') {
    out.push({ label: 'Stack', lines: one(info.thread_stack_version as string) });
  }
  if (infoText(info.vendor_sw_version) !== '') {
    out.push({ label: 'Software', lines: one(info.vendor_sw_version as string) });
  }
  if (infoText(info.eui64) !== '') {
    out.push({ label: 'EUI-64', lines: one(info.eui64 as string, { mono: true }) });
  }
  if (infoText(info.vendor_app_url) !== '') {
    const url = appUrl(info.vendor_app_url);
    out.push({
      label: 'App URL',
      lines: url === null ? one(info.vendor_app_url as string) : one(url, { href: url }),
    });
  }
  return out;
}

/** The Radio fact: a router, a child without mode, an awake child, a sleepy child (with its timeout when known). */
export function radioText(d: Device): string {
  if (d.parentId === null) return 'Full Thread device, always on';
  if (!d.mode) return DASH;
  if (!d.sleepy) return 'Always on, child of a router';
  const timeout = d.child?.timeout_s;
  return typeof timeout === 'number'
    ? `Off between polls, child timeout ${timeout} s`
    : 'Off between polls';
}

/** Thread's version number as its release: 2 is "1.1" up to 5 "1.4"; another number as it is; none "–". */
export function versionText(v: number | null): string {
  if (typeof v !== 'number') return DASH;
  return THREAD_VERSION[v] ?? String(v);
}

function numberText(v: unknown, unit = ''): string {
  return typeof v === 'number' ? `${v}${unit}` : DASH;
}

function percentText(v: unknown): string {
  return typeof v === 'number' ? `${v.toFixed(1)}%` : DASH;
}

/** A child's Parent and LQI, and with detail its link figures (B 2.5.1 items 7 and 8). */
function childFacts(model: Model, d: Device): Fact[] {
  if (d.parentId === null) return [];
  const parent = model.byId.get(d.parentId);
  const lq = d.child?.lq_in;
  const out: Fact[] = [
    { label: 'Parent', lines: [[parent ? deviceButton(model, parent) : { text: DASH }]] },
    {
      label: 'LQI',
      lines: typeof lq === 'number' ? one(String(lq), { tone: lqTone(lq) }) : one(DASH),
    },
  ];
  const c = d.child;
  if (!d.detail || !c) return out;
  out.push(
    {
      label: 'RSSI',
      lines: one(`avg ${numberText(c.rssi_avg, ' dBm')}, last ${numberText(c.rssi_last, ' dBm')}`),
    },
    { label: 'Link margin', lines: one(numberText(c.link_margin_db, ' dB')) },
    { label: 'Frame errors', lines: one(percentText(c.frame_error_pct)) },
    { label: 'Message errors', lines: one(percentText(c.message_error_pct)) },
    {
      label: 'Attached for',
      lines: one(typeof c.connected_s === 'number' ? durationText(c.connected_s) : DASH),
    },
  );
  return out;
}

/** Every fact of the device, in the order of B 2.5.1. */
export function facts(model: Model, d: Device): Fact[] {
  return [
    { label: 'RLOC16', lines: one(hex16(rlocOf(d)), { mono: true }) },
    { label: 'Ext. address', lines: one(d.ext || DASH, { mono: true }) },
    ...serviceFacts(model, d),
    ...infoFacts(d),
    { label: 'Radio', lines: one(radioText(d)) },
    { label: 'Thread version', lines: one(versionText(d.version)) },
    ...childFacts(model, d),
  ];
}

/** Why a child shows no link figures: its parent answered without them, or did not answer. Null otherwise. */
export function detailNote(model: Model, d: Device): string | null {
  if (d.parentId === null || d.detail) return null;
  return model.byId.get(d.parentId)?.detail ? NOT_REPORTED : NO_DETAIL;
}

/* ---- router column ---- */

function sideText(q: unknown): string {
  return typeof q === 'number' ? String(q) : DASH;
}

/** This board's link transport as parts; the TREL figure below 15.4's in the fault tone. */
function transportLine(t: RadioPreference): Part[] {
  const parts: Part[] = transportParts(t).map((p) =>
    p.low ? { text: p.text, tone: 'fault' } : { text: p.text },
  );
  if (parts.length) parts.unshift({ text: ' ' });
  if (radioPref(t, 'trel') !== null) {
    parts.push({ text: ' link quality includes TREL frames', tone: 'muted' });
  }
  return parts;
}

const NONE: Part[][] = [[{ text: 'None', tone: 'muted' }]];

/** A router's neighbours (in link order, in its own view) and children; null for an end device. */
export function routerColumn(
  model: Model,
  d: Device,
): { neighbours: Part[][]; children: Part[][] } | null {
  if (d.parentId !== null) return null;
  const neighbours: Part[][] = [];
  for (const l of model.links) {
    if (l.a !== d.id && l.b !== d.id) continue;
    const mine = l.a === d.id;
    const other = model.byId.get(mine ? l.b : l.a);
    if (!other) continue;
    const qin = mine ? l.lqBA : l.lqAB;
    const qout = mine ? l.lqAB : l.lqBA;
    const lqi =
      qin === qout ? `LQI ${sideText(qin)}` : `LQI ${sideText(qin)} in / ${sideText(qout)} out`;
    neighbours.push([
      deviceButton(model, other),
      { text: ` ${lqi}`, tone: lqTone(linkQuality(l)) },
      ...(l.transport ? transportLine(l.transport) : []),
    ]);
  }
  const children = model.devices
    .filter((c) => c.parentId === d.id)
    .map((c): Part[] => [
      deviceButton(model, c),
      { text: c.sleepy ? ' Sleepy' : ' Always on', tone: 'muted' },
    ]);
  return {
    neighbours: neighbours.length ? neighbours : NONE,
    children: children.length ? children : NONE,
  };
}

/* ---- raw records ---- */

/** One table per matched service that carries a TXT string: caption, then each entry as key and value. */
export function rawTables(model: Model, d: Device): RawTable[] {
  return serviceItems(model, d)
    .filter((it) => it.raw)
    .map(({ service: s }) => {
      const info: string[] = [];
      if (s.port !== null) info.push(`port ${s.port}`);
      if (s.source !== null) info.push(`from ${routerName(model, s.source, false)}`);
      if (s.txtTruncated) info.push('cut short');
      const caption: Part[] = [{ text: `${s.instance}.${s.type}`, mono: true }];
      if (info.length) caption.push({ text: ` · ${info.join(' · ')}` });
      return {
        caption,
        rows: s.entries.map((e) => ({
          key: e.key,
          value:
            e.value === null ? NO_VALUE : typeof e.value === 'string' ? e.value : hexText(e.value),
          noValue: e.value === null,
        })),
      };
    });
}

export function rawButton(open: boolean, count: number): string {
  return open ? 'Hide raw records' : `Show raw records (${count})`;
}

/** The note on a Matter device without a commissionable record; null otherwise. */
export function pairingNote(model: Model, d: Device): string | null {
  const sum = summaryOf(model, d);
  return sum?.kind === 'Matter' && sum.commissionable === null ? PAIRING_NOTE : null;
}

/* ---- addresses ---- */

/** The routable addresses, the internal ones when asked for, the note on missing ones and the toggle's text. */
export function addressView(model: Model, d: Device, showInternal: boolean): AddressView {
  const network = isObject(model.result.network) ? model.result.network : null;
  const all = deviceAddresses(d, network);
  const routable = all.filter((x) => x.routable);
  const internal = all.filter((x) => !x.routable);
  let note: AddressView['note'] = null;
  if (routable.length === 0) {
    note = d.addrsReported
      ? { text: NO_ROUTE, tone: 'warn' }
      : { text: ADDRS_NOT_REPORTED, tone: 'muted' };
  }
  return {
    note,
    lines: [...routable, ...(showInternal ? internal : [])].map((x) => ({
      tag: ADDR_TAG[x.cls] ?? 'Other',
      addr: x.addr,
      internal: !x.routable,
    })),
    toggle: internal.length ? (showInternal ? LESS_TEXT : MORE_TEXT) : null,
  };
}

/** A nickname is kept by ext address: a device without one cannot get one. */
export function canRename(d: Device): boolean {
  return !!d.ext;
}

/* ---- router ban ---- */

/**
 * The ban action the dialog offers: "ban" for a device with an extended address that is not this board, not a sleepy
 * end device (it never routes) and not listed; "remove" for a listed one; null otherwise, and always null on a board
 * without the route or while the list is unread.
 */
export function banChoice(
  d: Device,
  list: RouterBans | null,
  missing: boolean,
): 'ban' | 'remove' | null {
  if (missing || list === null || !d.ext) return null;
  if (isBanned(list, d.ext)) return 'remove';
  return d.thisBoard || d.sleepy ? null : 'ban';
}

/** A router of the shown result is one with no parent; an end device is a child of one. */
export function isRouter(d: Device): boolean {
  return d.parentId === null;
}

/** How old a scan may be, at most, for its router IDs to be sent with `release`. */
export const LIVE_SCAN_MAX_AGE_MS = 5 * 60 * 1000;

/**
 * Whether the shown result may name router IDs: it came from a scan that ended in the current visit of the page and
 * no more than `LIVE_SCAN_MAX_AGE_MS` ago. A saved result, one kept from an earlier visit, or an old scan may name an ID
 * that now belongs to another device.
 */
export function isLiveScan(
  shown: { live: boolean; visit: number | null } | null,
  currentVisit: number,
  endedMs: number,
  nowMs: number,
): boolean {
  if (shown === null || !shown.live || shown.visit !== currentVisit) return false;
  const age = nowMs - endedMs;
  return age >= 0 && age <= LIVE_SCAN_MAX_AGE_MS;
}

/**
 * The router ID that goes with `release`: the device's own, only for a router of a live scan (`isLiveScan`). Otherwise
 * `release` goes alone.
 */
export function banRouterId(d: Device, live: boolean): number | undefined {
  return live && isRouter(d) ? d.routerId : undefined;
}

/* ---- ping ---- */

/** "<got> of <sent> replies", the loss, the round trips (with a reply), and for a sleepy device when it answers. */
export function pingSummary(result: PingResult, sleepy: boolean): string[] {
  const r = isObject(result) ? result : {};
  const stats = isObject(r.statistics)
    ? (r.statistics as NonNullable<PingResult['statistics']>)
    : {};
  const replies = Array.isArray(r.replies) ? r.replies : [];
  const got = typeof stats.received === 'number' ? stats.received : replies.length;
  const sent = typeof stats.sent === 'number' ? stats.sent : replies.length;
  const lines = [`${got} of ${sent} replies`];
  if (typeof stats.loss_percent === 'number') {
    lines.push(`Loss ${Math.round(stats.loss_percent * 10) / 10}%`);
  }
  if (got > 0 && stats.rtt_min !== undefined) {
    const rtt = [stats.rtt_min, stats.rtt_avg, stats.rtt_max].map((v) => numberText(v));
    lines.push(`min/avg/max ${rtt.join('/')} ms`);
  }
  if (sleepy) lines.push(SLEEPY_NOTE);
  return lines;
}
