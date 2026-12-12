// What the device table says (B 2.4, B 4.9, B 4.12): the chips, each row's cells, the empty state and the SRP notes.
// Pure. Names, kinds and addresses come from the mesh and stay text; nothing throws on a damaged result.

import type { SrpServer } from '../../api/types';
import { hex16 } from '../../lib/format';
import {
  badgeText,
  counts,
  type Device,
  deviceAddresses,
  lqTone,
  type Tone,
  transportParts,
  typeText,
} from './model';
import {
  type Filter,
  joinList,
  type Model,
  nameOf,
  rlocOf,
  serverName,
  summaryOf,
  unnamed,
} from './names';
import { kindLine } from './records';
import { countOf } from './scan_logic';

const NO_VALUE = '–';

/** The filter chips, in order. */
export const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'routers', label: 'Routers' },
  { id: 'end', label: 'End devices' },
  { id: 'sleepy', label: 'Sleepy' },
];

/** The count on each chip; the search text does not change them. */
export function chipCounts(model: Model): Record<Filter, number> {
  const c = counts(model.devices);
  return { all: c.total, routers: c.routers, end: c.end, sleepy: c.sleepy };
}

/** One table row as text. `name` is the display name without the child's "↳ ". */
export type RowView = {
  id: string;
  name: string;
  child: boolean;
  unnamed: boolean;
  badge: string;
  kind: string;
  sub: string;
  type: string;
  via: string;
  transport: { text: string; low: boolean }[];
  lqi: { text: string; tone: Tone | null };
  addresses: { tag: 'Global' | 'ULA'; addr: string }[];
  addressNote: { text: 'Not reported' | 'None yet'; tone: 'muted' | 'warn' } | null;
};

/** The links of the model with the device as an end (the paired links, not the router's own list). */
function linksOf(model: Model, d: Device) {
  return model.links.filter((l) => l.a === d.id || l.b === d.id);
}

/** A child: its parent's display name. A router: "<N router neighbor(s)>". */
function viaText(model: Model, d: Device): string {
  if (d.parentId !== null) {
    const parent = model.byId.get(d.parentId);
    return parent ? nameOf(model, parent) : NO_VALUE;
  }
  return countOf(linksOf(model, d).length, 'router neighbor');
}

/** The transport of this board's link to router `d` (never for the board itself or a child); [] without one. */
function transportOf(model: Model, d: Device): { text: string; low: boolean }[] {
  if (d.parentId !== null || d.thisBoard) return [];
  const link = linksOf(model, d).find((l) => {
    const other = model.byId.get(l.a === d.id ? l.b : l.a);
    return l.transport !== undefined && other?.thisBoard === true;
  });
  return link ? transportParts(link.transport) : [];
}

function lqiOf(d: Device): RowView['lqi'] {
  const lq = d.child?.lq_in;
  return typeof lq === 'number'
    ? { text: String(lq), tone: lqTone(lq) }
    : { text: NO_VALUE, tone: null };
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function rowView(model: Model, d: Device): RowView {
  const network = isObject(model.result.network) ? model.result.network : null;
  const addresses = deviceAddresses(d, network)
    .filter((x) => x.routable)
    .map((x) => ({
      tag: x.cls === 'global' ? ('Global' as const) : ('ULA' as const),
      addr: x.addr,
    }));
  let addressNote: RowView['addressNote'] = null;
  if (addresses.length === 0) {
    addressNote = d.addrsReported
      ? { text: 'None yet', tone: 'warn' }
      : { text: 'Not reported', tone: 'muted' };
  }
  return {
    id: d.id,
    name: nameOf(model, d),
    child: d.parentId !== null,
    unnamed: unnamed(model, d),
    badge: badgeText(d),
    kind: kindLine(summaryOf(model, d), d),
    sub: `${hex16(rlocOf(d))} · ${d.ext ?? NO_VALUE}`,
    type: typeText(d),
    via: viaText(model, d),
    transport: transportOf(model, d),
    lqi: lqiOf(d),
    addresses,
    addressNote,
  };
}

/** The empty state: names the search text when there is one. */
export function emptyText(query: string): string {
  const q = query.trim();
  return q ? `No device matches '${q}'` : 'No devices of this kind.';
}

/** The SRP servers of the result; anything but a list counts as none, an entry without a numeric rloc16 is skipped. */
function serversOf(model: Model): SrpServer[] {
  const list: unknown[] = Array.isArray(model.result.srp_servers) ? model.result.srp_servers : [];
  return list.filter((x): x is SrpServer => isObject(x) && typeof x.rloc16 === 'number');
}

function hostCount(server: SrpServer): number {
  return typeof server.hosts === 'number' ? server.hosts : 0;
}

/** "Service records from 2 SRP servers: this board (4 devices) and …."; "" without servers. */
export function srpHint(model: Model): string {
  const servers = serversOf(model);
  if (servers.length === 0) return '';
  const parts = servers.map((s) => `${serverName(model, s)} (${countOf(hostCount(s), 'device')})`);
  return `Service records from ${countOf(servers.length, 'SRP server')}: ${joinList(parts)}.`;
}

function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** One sentence per server that did not answer or was cut short, joined by one space; "" when all answered. */
export function srpWarning(model: Model): string {
  const out: string[] = [];
  for (const s of serversOf(model)) {
    const who = capital(serverName(model, s));
    if (s.state === 'no_answer') {
      out.push(
        `${who}'s SRP server didn't answer, so the devices registered there show without names.`,
      );
    } else if (s.state === 'cut_short') {
      out.push(
        `${who}'s SRP server's answer was cut short, so some devices registered there may be missing.`,
      );
    }
  }
  return out.join(' ');
}
