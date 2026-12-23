// Device names, search and the page's model of one scan result (B 4.7, B 4.8, B 4.12, B 2.4): pure. Names come from
// the mesh and the LAN and stay text; nicknames are read as own properties only; nothing throws on a damaged result.

import type { SrpHost, SrpServer, TopologyNetwork, TopologyResult } from '../../api/types';
import { hex16 } from '../../lib/format';
import { addressClass, counts, type Device, devices, type RouterLink, routerLinks } from './model';
import {
  BR_TYPES,
  describe as describeHost,
  infoName,
  infoText,
  type ServiceView,
  type Summary,
  txtText,
  vendorOf,
  xaOf,
} from './records';
import { countOf } from './scan_logic';

export const BOARD_LABEL = 'This border router';

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Two ext addresses (or a host name and an ext address) that are the same, ignoring case; never for an empty one. */
function sameExt(a: unknown, b: unknown): boolean {
  return !!a && !!b && String(a).toLowerCase() === String(b).toLowerCase();
}

/** A device's RLOC16; a router the board left it out for has router_id << 10, as Thread defines it. */
export function rlocOf(d: Device): number {
  return d.rloc16 ?? d.routerId << 10;
}

/* ---- SRP hosts of a device ---- */

export type SrpEntry = { host: SrpHost; sum: Summary; xa: string[] };
export type SrpIndex = { isSrpIndex: true; list: SrpEntry[] };

function isIndex(hosts: unknown): hosts is SrpIndex {
  return isObject(hosts) && hosts.isSrpIndex === true && Array.isArray(hosts.list);
}

/** The hosts decoded once; an index is returned as it is, anything but a list is an empty index. */
export function srpIndex(hosts: SrpHost[] | SrpIndex | undefined): SrpIndex {
  if (isIndex(hosts)) return hosts;
  const list = (Array.isArray(hosts) ? hosts : []).filter(isObject).map((h) => {
    const host = h as unknown as SrpHost;
    const sum = describeHost(host);
    const xa = sum.services
      .filter((s) => BR_TYPES.includes(s.type))
      .map(xaOf)
      .filter((x): x is string => x !== null);
    return { host, sum, xa };
  });
  return { isSrpIndex: true, list };
}

function hostMatches(d: Device, entry: SrpEntry, mine: Set<string>): boolean {
  const addrs: unknown[] = Array.isArray(entry.host.addresses) ? entry.host.addresses : [];
  if (addrs.some((a) => mine.has(String(a).toLowerCase()))) return true;
  if (sameExt(entry.host.name, d.ext)) return true;
  return entry.xa.some((x) => sameExt(x, d.ext));
}

/**
 * The entries of the hosts that belong to the device: a shared address (as lower-cased text), a host name equal to
 * its ext address, or a meshcop/TREL xa equal to it. Those with a lease (this board's server) first, else in order.
 */
export function srpEntriesFor(d: Device, hosts: SrpHost[] | SrpIndex): SrpEntry[] {
  const mine = new Set(d.addrs.map((a) => String(a).toLowerCase()));
  const found = srpIndex(hosts).list.filter((e) => hostMatches(d, e, mine));
  const leased = (e: SrpEntry) => typeof e.host.lease_s === 'number';
  return [...found.filter(leased), ...found.filter((e) => !leased(e))];
}

export function srpHostsFor(d: Device, hosts: SrpHost[] | SrpIndex): SrpHost[] {
  return srpEntriesFor(d, hosts).map((e) => e.host);
}

/** A border router's LAN advertisement, not an SRP registration: no lease, only meshcop/TREL services. */
export function lanAdvertised(host: SrpHost): boolean {
  const services: unknown[] = Array.isArray(host.services) ? host.services : [];
  return (
    typeof host.lease_s !== 'number' &&
    services.length > 0 &&
    services.every((s) => isObject(s) && BR_TYPES.includes(s.type as string))
  );
}

/* ---- names ---- */

/** The first non-empty `pick(service)` over the services of `type` of every entry, or null. */
function serviceValue(
  entries: SrpEntry[],
  type: string,
  pick: (s: ServiceView) => string | null,
): string | null {
  for (const e of entries) {
    for (const s of e.sum.services) {
      if (s.type !== type) continue;
      const v = pick(s);
      if (v) return v;
    }
  }
  return null;
}

function friendlyName(entries: SrpEntry[]): string | null {
  return serviceValue(entries, '_esphomelib._tcp', (s) => txtText(s.entries, 'friendly_name'));
}

function nickname(d: Device, names: Record<string, string>): string | null {
  if (!d.ext || !isObject(names) || !Object.hasOwn(names, d.ext)) return null;
  const nick = names[d.ext];
  return typeof nick === 'string' && nick !== '' ? nick : null;
}

/**
 * The device's name, and whether it is only a fallback. First that applies: the nickname; this board's name (else
 * "This border router"); the ESPHome friendly name; the HomeKit, then the meshcop instance name; a matched host name
 * that is not the ext address; "<vendor> <model>" of the device info; "Matter device 0xNNNN" (generic) when a matched
 * host is a Matter device; "Unknown 0xNNNN" (generic).
 */
export function nameInfo(
  d: Device,
  names: Record<string, string>,
  hosts: SrpHost[] | SrpIndex,
  boardName: string | null,
): { text: string; generic: boolean } {
  const nick = nickname(d, names);
  if (nick !== null) return { text: nick, generic: false };
  if (d.thisBoard) return { text: boardName || BOARD_LABEL, generic: false };
  const entries = srpEntriesFor(d, hosts);
  const instance = (s: ServiceView) => s.instance || null;
  const named =
    friendlyName(entries) ??
    serviceValue(entries, '_hap._udp', instance) ??
    serviceValue(entries, '_meshcop._udp', instance) ??
    entries
      .map((e) => e.host.name)
      .find((n): n is string => typeof n === 'string' && n !== '' && !sameExt(n, d.ext)) ??
    infoName(d.info);
  if (named) return { text: named, generic: false };
  const matter = entries.some((e) => e.sum.kind === 'Matter');
  return { text: `${matter ? 'Matter device' : 'Unknown'} ${hex16(rlocOf(d))}`, generic: true };
}

/** This board's name from a GET /device/names body: `hostname_live`, else `hostname`, trimmed; null when blank. */
export function boardName(body: unknown): string | null {
  if (!isObject(body)) return null;
  const n = body.hostname_live || body.hostname;
  return typeof n === 'string' && n.trim() !== '' ? n.trim() : null;
}

/* ---- the page's model ---- */

export interface Model {
  result: TopologyResult;
  devices: Device[];
  links: RouterLink[];
  index: SrpIndex;
  names: Record<string, string>;
  boardName: string | null;
  byId: Map<string, Device>;
  byRloc: Map<number, Device>;
}

/** True when every routers entry is an object with a numeric router_id (a list that is missing counts as empty). */
function routersReadable(result: TopologyResult): boolean {
  const list: unknown[] = Array.isArray(result.routers) ? result.routers : [];
  return list.every((r) => isObject(r) && typeof r.router_id === 'number');
}

/**
 * The model of one scan result; null when it cannot be one: a routers entry that is no object, a router without a
 * numeric router_id, or two devices with one id. Anything else is read as far as it goes.
 */
export function buildModel(
  result: TopologyResult,
  names: Record<string, string>,
  boardName: string | null,
): Model | null {
  if (!isObject(result) || !routersReadable(result)) return null;
  const list = devices(result);
  const byId = new Map<string, Device>();
  const byRloc = new Map<number, Device>();
  for (const d of list) {
    if (byId.has(d.id)) return null;
    byId.set(d.id, d);
    if (!byRloc.has(rlocOf(d))) byRloc.set(rlocOf(d), d);
  }
  return {
    result,
    devices: list,
    links: routerLinks(result),
    index: srpIndex(Array.isArray(result.srp_hosts) ? result.srp_hosts : []),
    names,
    boardName,
    byId,
    byRloc,
  };
}

export function nameOf(model: Model, d: Device): string {
  return nameInfo(d, model.names, model.index, model.boardName).text;
}

/** True when the device shows only a generic name (never this board or a nicknamed device). */
export function unnamed(model: Model, d: Device): boolean {
  return nameInfo(d, model.names, model.index, model.boardName).generic;
}

/** The full map label of every device, by id: its name as `nameOf` gives it (a nickname wins, also for this board). */
export function mapLabels(model: Model): Record<string, string> {
  const out: Record<string, string> = {};
  for (const d of model.devices) {
    out[d.id] = nameOf(model, d);
  }
  return out;
}

/* ---- rows and search ---- */

export type Filter = 'all' | 'routers' | 'end' | 'sleepy';

/**
 * A case-insensitive match of the trimmed query (empty matches all) against the name, `0xNNNN`, the ext address,
 * every matched host name, the ESPHome friendly name, every address, and the info's vendor (without "RD:"), model and
 * stack string. Everything is compared as plain text.
 */
export function matches(model: Model, d: Device, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (q === '') return true;
  const entries = srpEntriesFor(d, model.index);
  const fields: unknown[] = [nameOf(model, d), hex16(rlocOf(d)), d.ext ?? ''];
  for (const e of entries) fields.push(e.host.name ?? '');
  fields.push(friendlyName(entries) ?? '', ...d.addrs);
  if (d.info) {
    fields.push(
      vendorOf(d.info),
      infoText(d.info.vendor_model),
      infoText(d.info.thread_stack_version),
    );
  }
  return fields.some((f) => String(f).toLowerCase().includes(q));
}

/**
 * The table's rows: this board when it is a router, with its children; then the other routers by id, each with its
 * children. A board that is a child stays under its parent. Then the filter and the search.
 */
export function rows(model: Model, filter: Filter, query: string): Device[] {
  const list = model.devices;
  const top = [
    ...list.filter((d) => d.thisBoard && d.parentId === null),
    ...list.filter((d) => !d.thisBoard && d.parentId === null),
  ];
  const ordered = top.flatMap((r) => [r, ...list.filter((d) => d.parentId === r.id)]);
  return ordered.filter((d) => {
    if (filter === 'routers' && d.parentId !== null) return false;
    if (filter === 'end' && d.parentId === null) return false;
    if (filter === 'sleepy' && !d.sleepy) return false;
    return matches(model, d, query);
  });
}

/* ---- service records of a device ---- */

/** A host's services as given, without the entries that are no object (the same list `describe` reads). */
function rawServices(host: SrpHost): Record<string, unknown>[] {
  return (Array.isArray(host.services) ? (host.services as unknown[]) : []).filter(isObject);
}

/** The summary of the first matched host that has a kind and TXT data (older firmware has none: null). */
export function summaryOf(model: Model, d: Device): Summary | null {
  const entry = srpEntriesFor(d, model.index).find(
    (e) => e.sum.kind !== null && rawServices(e.host).some((s) => typeof s.txt === 'string'),
  );
  return entry ? entry.sum : null;
}

export type ServiceItem = { service: ServiceView; host: SrpHost; summary: Summary; raw: boolean };

/** The services of every matched host, this board's records first, each instance and type once. */
export function serviceItems(model: Model, d: Device): ServiceItem[] {
  const seen = new Set<string>();
  const out: ServiceItem[] = [];
  for (const e of srpEntriesFor(d, model.index)) {
    const raw = rawServices(e.host);
    e.sum.services.forEach((service, i) => {
      const key = `${service.instance}|${service.type}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ service, host: e.host, summary: e.sum, raw: typeof raw[i]?.txt === 'string' });
    });
  }
  return out;
}

/* ---- SRP servers ---- */

/** The SRP servers of the result: the entries that are objects with a numeric rloc16; [] when it is no list. */
export function srpServers(model: Model): SrpServer[] {
  const list: unknown[] = Array.isArray(model.result.srp_servers) ? model.result.srp_servers : [];
  return list.filter((x): x is SrpServer => isObject(x) && typeof x.rloc16 === 'number');
}

/* ---- sentence names ---- */

/** A router named in a sentence: "this board", its display name when real, else "router 0xNNNN". */
export function routerName(model: Model, rloc16: number, thisBoard: boolean): string {
  const d = model.byRloc.get(rloc16);
  if (thisBoard || d?.thisBoard) return 'this board';
  return d && !unnamed(model, d) ? nameOf(model, d) : `router ${hex16(rloc16)}`;
}

export function serverName(model: Model, server: SrpServer): string {
  return routerName(model, server.rloc16, server.this_board === true);
}

/** "a", "a and b", "a, b and c". */
export function joinList(items: string[]): string {
  if (items.length < 2) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/* ---- tiles ---- */

export type Tile = {
  label: string;
  value: string;
  sub: { text: string; mono: boolean; tag: string }[];
};

const NO_VALUE = '–';

function line(text: string, mono = false, tag = '') {
  return { text, mono, tag };
}

/** The four tiles of B 2.4: Network, Devices, Leader, Routable prefixes. */
export function tilesView(model: Model): Tile[] {
  const net: TopologyNetwork = isObject(model.result.network) ? model.result.network : {};
  const channel = typeof net.channel === 'number' ? String(net.channel) : NO_VALUE;
  const partition =
    typeof net.partition_id === 'number'
      ? `0x${(net.partition_id >>> 0).toString(16).padStart(8, '0')}`
      : NO_VALUE;
  const c = counts(model.devices);
  const leader = model.devices.find((d) => d.leader && d.parentId === null);
  const omr: unknown[] = Array.isArray(net.omr_prefixes) ? net.omr_prefixes : [];
  const prefixes = omr.map((p) => {
    const cls = addressClass(String(p).split('/')[0] as string, net);
    return line(String(p), true, cls === 'global' ? 'global' : cls === 'ula' ? 'ULA' : '');
  });
  return [
    {
      label: 'Network',
      value: typeof net.name === 'string' && net.name !== '' ? net.name : NO_VALUE,
      sub: [line(`Channel ${channel} · partition ${partition}`)],
    },
    {
      label: 'Devices',
      value: String(c.total),
      sub: [
        line(
          `${countOf(c.routers, 'router')} · ${countOf(c.end, 'end device')}, ${c.sleepy} of them sleepy`,
        ),
      ],
    },
    {
      label: 'Leader',
      value: leader ? nameOf(model, leader) : NO_VALUE,
      sub: leader ? [line(hex16(rlocOf(leader)), true)] : [],
    },
    { label: 'Routable prefixes', value: prefixes.length ? '' : 'None', sub: prefixes },
  ];
}
