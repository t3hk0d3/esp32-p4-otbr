// Seeded scan results for the layout's property tests (M 5): a mesh is built as the board would report it and run
// through `devices` and `routerLinks`. Its own small generator (mulberry32), so a seed always gives the same mesh.

import type {
  TopologyChild,
  TopologyLink,
  TopologyResult,
  TopologyRouter,
} from '../../../src/api/types';
import {
  type Device,
  devices,
  type RouterLink,
  routerLinks,
} from '../../../src/pages/topology/model';

export interface MeshOptions {
  routers: number;
  /** End devices per answering router: 0 to this many, or exactly this many with `fullChildren`. */
  maxChildren: number;
  board: 'router' | 'child' | 'none';
  /** Routers that did not answer (never the board). */
  stubs: number;
  /** Links of the board (as a router) that carry TREL; a third of them TREL only. */
  trel: number;
  /** The share of router pairs that are linked. */
  density: number;
  /** The share of links whose two sides differ. */
  uneven: number;
  /** A fixed name length; else 1 to 18 characters. */
  nameChars?: number;
  /** Names of emoji and CJK characters. */
  wide?: boolean;
  /** Every answering router has exactly `maxChildren` end devices. */
  fullChildren?: boolean;
}

export interface Mesh {
  devices: Device[];
  links: RouterLink[];
  labels: Record<string, string>;
}

function generator(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PLAIN = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 -_.';
const WIDE = ['😀', '🏠', '💡', '🔌', '日', '本', '語', '電', '灯', '台', '所', '👨‍👩‍👧', '❤️'];

export function mesh(seed: number, opts: MeshOptions): Mesh {
  const rand = generator(seed);
  const int = (n: number) => Math.floor(rand() * n);

  const pool = Array.from({ length: 63 }, (_, i) => i);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = int(i + 1);
    [pool[i], pool[j]] = [pool[j] as number, pool[i] as number];
  }
  const ids = pool.slice(0, Math.max(1, Math.min(32, opts.routers)));
  const stubCount = Math.min(opts.stubs, ids.length - 1);
  const stub = new Set(ids.slice(ids.length - stubCount));
  const answering = ids.filter((id) => !stub.has(id));
  const boardRouter = opts.board === 'router' ? (answering[int(answering.length)] as number) : -1;
  const leader = answering[int(answering.length)] as number;

  const routers = new Map<number, TopologyRouter>();
  for (const id of ids) {
    if (stub.has(id)) {
      routers.set(id, { router_id: id, rloc16: id << 10, responded: false });
      continue;
    }
    const count = opts.fullChildren ? opts.maxChildren : int(opts.maxChildren + 1);
    const children: TopologyChild[] = Array.from({ length: count }, (_, k) => ({
      rloc16: (id << 10) + k + 1,
      mode: { rx_on_when_idle: rand() < 0.5 },
      lq_in: 1 + int(3),
      addresses: [],
    }));
    routers.set(id, {
      router_id: id,
      rloc16: id << 10,
      ext_address: (id << 10).toString(16).padStart(16, '0'),
      version: 5,
      leader: id === leader,
      this_device: id === boardRouter,
      border_router: id === boardRouter || rand() < 0.2,
      responded: true,
      children_detail: true,
      addresses: [],
      links: [],
      children,
    });
  }

  const listLink = (from: number, link: TopologyLink) => {
    const r = routers.get(from);
    if (r?.responded !== false) r?.links?.push(link);
  };
  const linked = new Set<string>();
  const link = (x: number, y: number) => {
    if (stub.has(x) && stub.has(y)) return;
    linked.add(`${Math.min(x, y)}:${Math.max(x, y)}`);
    const q = 1 + int(3);
    const other = rand() < opts.uneven ? (q + 1 + int(3)) % 4 : q;
    listLink(x, { router_id: y, lq_in: q });
    listLink(y, { router_id: x, lq_in: other });
  };
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      if (rand() < opts.density) link(ids[i] as number, ids[j] as number);
    }
  }

  if (boardRouter >= 0) {
    const peers = answering.filter((id) => id !== boardRouter);
    for (let k = 0; k < Math.min(opts.trel, peers.length); k++) {
      const peer = peers[k] as number;
      if (!linked.has(`${Math.min(peer, boardRouter)}:${Math.max(peer, boardRouter)}`)) {
        link(boardRouter, peer);
      }
      const entry = routers.get(boardRouter)?.links?.find((l) => l.router_id === peer);
      if (entry) {
        entry.transport = { ieee802154: k % 3 === 2 ? null : int(256), trel: int(256) };
      }
    }
  }

  let thisRloc16 = 0xfffe;
  if (opts.board === 'child') {
    const parent = routers.get(answering[int(answering.length)] as number);
    const rloc16 = ((parent?.router_id ?? 0) << 10) + 1000;
    parent?.children?.push({ rloc16, mode: { rx_on_when_idle: true }, lq_in: 3, addresses: [] });
    thisRloc16 = rloc16;
  } else if (boardRouter >= 0) {
    thisRloc16 = boardRouter << 10;
  }

  const result: TopologyResult = {
    partial: stubCount > 0,
    network: { name: 'Gen', leader_router_id: leader, this_rloc16: thisRloc16 },
    routers: [...routers.values()],
    srp_hosts: [],
  };
  const list = devices(result);
  const labels: Record<string, string> = {};
  for (const d of list) {
    const length = opts.nameChars ?? 1 + int(18);
    let name = '';
    for (let k = 0; k < length; k++) {
      name += opts.wide ? WIDE[int(WIDE.length)] : PLAIN[int(PLAIN.length)];
    }
    labels[d.id] = name;
  }
  return { devices: list, links: routerLinks(result), labels };
}
