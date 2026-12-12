// A topology scan result as devices and links (B 4.1 to 4.3, B 4.12): pure, and nothing here throws on a damaged
// result. Entries that cannot be read (a router that is no object or has no numeric router_id, a child without a
// numeric rloc16) are skipped; missing lists count as empty.

import type {
  RadioPreference,
  TopologyChild,
  TopologyInfo,
  TopologyLink,
  TopologyNetwork,
  TopologyResult,
  TopologyRouter,
} from '../../api/types';
import { preferenceParts, radioPref } from '../../lib/radio_pref';

/* ---- IPv6 ---- */

export type AddressClass =
  | 'global'
  | 'ula'
  | 'mleid'
  | 'rloc'
  | 'aloc'
  | 'linklocal'
  | 'multicast'
  | 'other';

const GROUP = /^[0-9a-fA-F]{1,4}$/;

/** The groups of one side of "::"; null when one is no 1-4 digit hex group. */
function groups(part: string): number[] | null {
  if (part === '') return [];
  const out: number[] = [];
  for (const item of part.split(':')) {
    if (!GROUP.test(item)) return null;
    out.push(Number.parseInt(item, 16));
  }
  return out;
}

/** The eight 16-bit groups of an IPv6 address, or null. One "::" standing for at least one group; no IPv4 tail, no zone. */
export function parseV6(text: string): number[] | null {
  if (typeof text !== 'string') return null;
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const head = groups(halves[0] as string);
  const tail = halves.length === 2 ? groups(halves[1] as string) : [];
  if (head === null || tail === null) return null;
  if (halves.length === 1) return head.length === 8 ? head : null;
  const fill = 8 - head.length - tail.length;
  if (fill < 1) return null;
  return [...head, ...new Array<number>(fill).fill(0), ...tail];
}

/** `{g, len}` of a prefix such as "fdde:ad00:beef::/64", or null; `len` is read as parseInt does (0..128). */
export function parsePrefix(text: string): { g: number[]; len: number } | null {
  if (typeof text !== 'string') return null;
  const at = text.indexOf('/');
  if (at < 0) return null;
  const g = parseV6(text.slice(0, at));
  const len = Number.parseInt(text.slice(at + 1), 10);
  if (g === null || !(len >= 0 && len <= 128)) return null;
  return { g, len };
}

/** The first `len` bits of `g` equal the prefix's. */
export function underPrefix(g: number[], prefix: { g: number[]; len: number }): boolean {
  let bits = prefix.len;
  for (let i = 0; i < 8 && bits > 0; i++, bits -= 16) {
    const mask = (0xffff << (16 - Math.min(16, bits))) & 0xffff;
    if (((g[i] ?? 0) & mask) !== ((prefix.g[i] ?? 0) & mask)) return false;
  }
  return true;
}

/** What kind of address `addr` is in this network; the first rule that matches wins (B 4.1). */
export function addressClass(
  addr: string,
  network: TopologyNetwork | null | undefined,
): AddressClass {
  const g = parseV6(addr);
  if (g === null) return 'other';
  const net = network ?? {};
  const omr = Array.isArray(net.omr_prefixes) ? net.omr_prefixes : [];
  for (const text of omr) {
    const p = parsePrefix(text);
    if (p === null || !underPrefix(g, p)) continue;
    const first = p.g[0] ?? 0;
    if ((first & 0xe000) === 0x2000) return 'global';
    if ((first & 0xfe00) === 0xfc00) return 'ula';
  }
  const ml = parsePrefix(net.mesh_local_prefix ?? '');
  if (ml !== null && underPrefix(g, ml)) {
    if (g[4] === 0 && g[5] === 0x00ff && g[6] === 0xfe00) {
      return (g[7] ?? 0) >= 0xfc00 ? 'aloc' : 'rloc';
    }
    return 'mleid';
  }
  const first = g[0] ?? 0;
  if ((first & 0xffc0) === 0xfe80) return 'linklocal';
  if ((first & 0xff00) === 0xff00) return 'multicast';
  return 'other';
}

/* ---- devices ---- */

export type DeviceKind = 'br' | 'leader' | 'router' | 'stub' | 'med' | 'sed';

/** One router, stub or child of a scan (B 4.2). */
export interface Device {
  /** `r<router_id>` or `c<rloc16>` (decimal). */
  id: string;
  kind: DeviceKind;
  /** null when the board left it out. */
  rloc16: number | null;
  ext: string | null;
  /** The router itself, or a child's parent. */
  routerId: number;
  parentId: string | null;
  thisBoard: boolean;
  leader: boolean;
  borderRouter: boolean;
  /** A border router that is not this board; its kind stays `router` or `leader`. */
  otherBr: boolean;
  sleepy: boolean;
  responded: boolean;
  /** A router that answered with its child table, or a child that table listed. */
  detail: boolean;
  /** The raw child, null for a router. */
  child: TopologyChild | null;
  addrs: string[];
  /** False only for a child that was asked for its addresses and did not answer. */
  addrsReported: boolean;
  version: number | null;
  mode: TopologyChild['mode'] | null;
  info: TopologyInfo | null;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function listOf<T>(v: T[] | undefined | null): T[] {
  return Array.isArray(v) ? v : [];
}

function networkOf(result: TopologyResult): TopologyNetwork {
  return isObject(result.network) ? result.network : {};
}

/** The routers that can be read, in router-id order. */
function readableRouters(result: TopologyResult): TopologyRouter[] {
  return listOf(result.routers as unknown[])
    .filter((r): r is TopologyRouter => isObject(r) && typeof r.router_id === 'number')
    .sort((a, b) => a.router_id - b.router_id);
}

function numberOrNull(v: unknown): number | null {
  return typeof v === 'number' ? v : null;
}

/** One entry per router, stub and child: routers by router id, each followed by its children by rloc16. */
export function devices(result: TopologyResult): Device[] {
  const out: Device[] = [];
  const net = networkOf(result);
  const routers = readableRouters(result);
  const routerThis = routers.some((r) => r.this_device === true);
  for (const r of routers) {
    const responded = r.responded !== false;
    const leader = r.leader === true || r.router_id === net.leader_router_id;
    const thisBoard = r.this_device === true;
    const id = `r${r.router_id}`;
    out.push({
      id,
      kind: thisBoard ? 'br' : !responded ? 'stub' : leader ? 'leader' : 'router',
      rloc16: numberOrNull(r.rloc16),
      ext: r.ext_address || null,
      routerId: r.router_id,
      parentId: null,
      thisBoard,
      leader,
      borderRouter: r.border_router === true,
      otherBr: r.border_router === true && !thisBoard,
      sleepy: false,
      responded,
      detail: responded && r.children_detail !== false,
      child: null,
      addrs: listOf(r.addresses),
      addrsReported: true,
      version: numberOrNull(r.version),
      mode: null,
      info: r.info || null,
    });
    const children = listOf(r.children as unknown[])
      .filter((c): c is TopologyChild => isObject(c) && typeof c.rloc16 === 'number')
      .sort((a, b) => a.rloc16 - b.rloc16);
    for (const c of children) {
      const mode = c.mode || null;
      const sleepy = mode !== null && mode.rx_on_when_idle === false;
      const board = !routerThis && c.rloc16 === net.this_rloc16;
      out.push({
        id: `c${c.rloc16}`,
        kind: board ? 'br' : sleepy ? 'sed' : 'med',
        rloc16: c.rloc16,
        ext: c.ext_address || null,
        routerId: r.router_id,
        parentId: id,
        thisBoard: board,
        leader: false,
        borderRouter: board,
        otherBr: false,
        sleepy,
        responded: true,
        detail: c.timeout_s !== undefined,
        child: c,
        addrs: listOf(c.addresses),
        addrsReported: c.addresses_reported !== false,
        version: numberOrNull(c.version),
        mode,
        info: c.info || null,
      });
    }
  }
  return out;
}

/* ---- links ---- */

/**
 * A link between two routers, `a` the lower router id. `lqAB` is b's lq_in for a (out of a), `lqBA` a's lq_in for b
 * (into a); null for the side of a router that did not answer. `transport` only on this board's links.
 */
export interface RouterLink {
  a: string;
  b: string;
  lqAB: number | null;
  lqBA: number | null;
  transport?: RadioPreference;
}

/** One link per pair of known routers that at least one side lists, sorted by the lower id, then the higher. */
export function routerLinks(result: TopologyResult): RouterLink[] {
  const routers = readableRouters(result);
  const responded = new Map<number, boolean>(
    routers.map((r) => [r.router_id, r.responded !== false]),
  );
  const byPair = new Map<string, RouterLink & { lo: number; hi: number }>();
  for (const r of routers) {
    for (const l of listOf(r.links as unknown[])) {
      if (!isObject(l) || typeof l.router_id !== 'number') continue;
      const link = l as unknown as TopologyLink;
      const other = link.router_id;
      if (!responded.has(other) || other === r.router_id) continue;
      const lo = Math.min(r.router_id, other);
      const hi = Math.max(r.router_id, other);
      const key = `${lo}:${hi}`;
      let entry = byPair.get(key);
      if (!entry) {
        entry = {
          a: `r${lo}`,
          b: `r${hi}`,
          lqAB: responded.get(hi) ? 0 : null,
          lqBA: responded.get(lo) ? 0 : null,
          lo,
          hi,
        };
        byPair.set(key, entry);
      }
      const lq = typeof link.lq_in === 'number' ? link.lq_in : 0;
      if (r.router_id === lo) entry.lqBA = lq;
      else entry.lqAB = lq;
      if (r.this_device === true && isObject(link.transport)) entry.transport = link.transport;
    }
  }
  return [...byPair.values()]
    .sort((x, y) => x.lo - y.lo || x.hi - y.hi)
    .map(({ a, b, lqAB, lqBA, transport }) =>
      transport ? { a, b, lqAB, lqBA, transport } : { a, b, lqAB, lqBA },
    );
}

/** "3" when both sides agree or only one is known, else "in/out" in a's view: lqBA then lqAB. */
export function linkText(link: RouterLink): string {
  if (link.lqAB === null || link.lqBA === null) return String(link.lqAB ?? link.lqBA);
  return link.lqAB === link.lqBA ? String(link.lqAB) : `${link.lqBA}/${link.lqAB}`;
}

/** The quality a link is drawn with: the lower of its known sides. */
export function linkQuality(link: RouterLink): number {
  if (link.lqAB === null || link.lqBA === null) return (link.lqAB ?? link.lqBA) as number;
  return Math.min(link.lqAB, link.lqBA);
}

export type Tone = 'ok' | 'warn' | 'fault' | 'muted';

/** The tone of a link quality: 3 and above ok, 2 warn, 1 fault, anything else muted. */
export function lqTone(q: number | null | undefined): Tone {
  if (typeof q !== 'number') return 'muted';
  if (q >= 3) return 'ok';
  if (q === 2) return 'warn';
  if (q === 1) return 'fault';
  return 'muted';
}

/* ---- transport of this board's links ---- */

/** OpenThread's kHighPreference (radio_selector.hpp). */
const HIGH_PREFERENCE = 220;

/**
 * The radio OpenThread sends on, as RadioSelector::Select picks it: TREL is tried first, then 15.4; the first with a
 * preference of at least 220 wins; when none reaches it the higher wins, a tie going to TREL. null when neither is used.
 */
export function sendsOver(t: RadioPreference | null | undefined): 'TREL' | '15.4' | null {
  const order: ['trel' | 'ieee802154', 'TREL' | '15.4'][] = [
    ['trel', 'TREL'],
    ['ieee802154', '15.4'],
  ];
  let best: 'TREL' | '15.4' | null = null;
  let bestPref = -1;
  for (const [radio, name] of order) {
    const p = radioPref(t, radio);
    if (p === null) continue;
    if (p >= HIGH_PREFERENCE) return name;
    if (best === null || bestPref < p) {
      best = name;
      bestPref = p;
    }
  }
  return best;
}

/** "15.4 100% · TREL 22%, sends over 15.4" as parts; `low` marks the TREL figure when it is below 15.4's. */
export function transportParts(
  t: RadioPreference | null | undefined,
): { text: string; low: boolean }[] {
  const parts = preferenceParts(t);
  if (radioPref(t, 'ieee802154') !== null && radioPref(t, 'trel') !== null) {
    parts.push({ text: `, sends over ${sendsOver(t)}`, low: false });
  }
  return parts;
}

export function transportText(t: RadioPreference | null | undefined): string {
  return transportParts(t)
    .map((p) => p.text)
    .join('');
}

/* ---- page rules (B 4.12) ---- */

/** The chip counts: routers are the devices without a parent. */
export function counts(list: Device[]): {
  total: number;
  routers: number;
  end: number;
  sleepy: number;
} {
  const routers = list.filter((d) => d.parentId === null).length;
  return {
    total: list.length,
    routers,
    end: list.length - routers,
    sleepy: list.filter((d) => d.sleepy).length,
  };
}

/** The device, every router linked to it, its children and its parent; empty for an unknown id. */
export function neighbourhood(id: string, list: Device[], links: RouterLink[]): Set<string> {
  const near = new Set<string>();
  const dev = list.find((d) => d.id === id);
  if (!dev) return near;
  near.add(id);
  for (const l of links) {
    if (l.a === id) near.add(l.b);
    if (l.b === id) near.add(l.a);
  }
  for (const d of list) if (d.parentId === id) near.add(d.id);
  if (dev.parentId !== null) near.add(dev.parentId);
  return near;
}

export type ShownAddress = { addr: string; cls: AddressClass; routable: boolean };

/** The addresses a device shows: all but ALOC and multicast ones; global and ULA ones are routable. */
export function deviceAddresses(
  d: Device,
  network: TopologyNetwork | null | undefined,
): ShownAddress[] {
  return d.addrs
    .map((addr) => ({ addr, cls: addressClass(addr, network) }))
    .filter((x) => x.cls !== 'multicast' && x.cls !== 'aloc')
    .map((x) => ({ ...x, routable: x.cls === 'global' || x.cls === 'ula' }));
}

const TYPE_TEXT: Record<DeviceKind, string> = {
  br: 'Border router',
  leader: 'Router',
  router: 'Router',
  stub: 'Router (no answer)',
  med: 'End device',
  sed: 'Sleepy end device',
};

/** The type a device shows; another border router reads "Border router" whatever its router kind. */
export function typeText(d: Device): string {
  return d.otherBr ? TYPE_TEXT.br : TYPE_TEXT[d.kind];
}

/** "This board" wins over "Leader": a board that leads shows only "This board". */
export function badgeText(d: Device): '' | 'This board' | 'Leader' {
  if (d.thisBoard) return 'This board';
  return d.leader && d.parentId === null ? 'Leader' : '';
}
