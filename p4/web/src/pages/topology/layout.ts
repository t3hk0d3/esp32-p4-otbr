// The Topology map's layout (M 4): routers on a ring, the home network box in the middle, end devices fanned out away
// from it, TREL links and the board's uplink as spokes to the box. Pure and deterministic: the same devices, links and
// labels always give the same positions; text widths are estimates (M 4.5), nothing is measured.
//
// Everything is placed around the ring's centre at (0, 0), each position rounded to a whole pixel as it is placed, and
// moved into the canvas at the end by a whole number. No node sits on a node or a label, and no label on a label:
// - Router nodes and the board's node as an end device have fixed spots; they are clear by the ring's geometry (see
//   the ring below).
// - Every label and every other end device is placed only where it clears everything placed before it by CLEAR.
//
// Placement rule added under M 8: the board as an end device keeps its label to the right (M 4.2) when that is clear;
// else it takes the left side, else below the board (towards the box); when none of the three is clear, the label to
// the right moves further right, one LABEL_H at a time, until it is clear. The board's node stays 74 from its parent.

import { preferencePercent, radioPref, trelLow } from '../../lib/radio_pref';
import { type Device, linkQuality, linkText, type RouterLink } from './model';

/* ---- sizes (M 4) ---- */

export const LABEL_CHARS = 18;
/** Estimated px per character of a router label (12 px text) and an end device's (11 px). */
export const CHAR_W_ROUTER = 7;
export const CHAR_W_CHILD = 6.5;
export const LABEL_H = 14;
/** The room every placement keeps to what is placed before it. */
export const CLEAR = 5;
export const HOME_W = 112;
export const HOME_H = 42;
export const MARGIN = 16;
export const MIN_WIDTH = 320;
export const MIN_HEIGHT = 200;

/** From a node's edge to its label. */
const LABEL_GAP = 4;
/** The ring of another border router, outside its disc or leader ring. */
const BR_RING_GAP = 5;
const RING_MIN = 185;
/** Px of ring per unit of share; a router's share is 1 plus SHARE_PER_CHILD per end device. */
const RING_PER_SHARE = 82;
const SHARE_PER_CHILD = 0.3;
const SWAP_PASSES = 20;
/** A lone router sits this far above the centre. */
const LONE_RISE = 95;
/** The board as an end device sits this far from its parent towards the centre. */
const BOARD_INWARD = 74;
const ROW_FIRST = 58;
const ROW_STEP = 40;
/** Spots in a row are this far apart along the arc, up to FAN_MAX to each side of the outward direction. */
const SPOT_ARC = 26;
const FAN_MAX = (80 * Math.PI) / 180;
/** A label sits beside its node when the outward direction is this sideways, else above or below it. */
const SIDE_COS = 0.45;
/** A link whose middle is nearer the centre than BEND_NEAR bends out to between BEND_MIN and BEND_NEAR. */
const BEND_NEAR = 115;
const BEND_MIN = 66;
const SPOKE_SPOTS = [0.6, 0.5, 0.7, 0.42, 0.8];
const LINK_SPOTS = [0.5, 0.4, 0.6, 0.3, 0.7, 0.22, 0.78];
const NO_ANSWER = "didn't answer";
/** Badge sizes: TREL `12 + 6.6 x characters` by 18, a link's `10 + 7 x characters` by 16. */
const SPOKE_BADGE = { pad: 12, charW: 6.6, h: 18 };
const LINK_BADGE = { pad: 10, charW: 7, h: 16 };
/** Cell size of the index of placed boxes. */
const CELL = 64;

/* ---- types ---- */

export type Point = { x: number; y: number };
export type Box = { x0: number; y0: number; x1: number; y1: number };

/** `x` is the left edge, the middle or the right edge of the text, as `anchor` says; `y` the middle of the first line. */
export type PlacedLabel = {
  lines: string[];
  x: number;
  y: number;
  anchor: 'start' | 'middle' | 'end';
  box: Box;
};

/** `x`, `y` is the badge's centre, `w` and `h` its size, `box` the same rectangle. */
export type PlacedBadge = { text: string; x: number; y: number; w: number; h: number; box: Box };

/** `path` is SVG path data: one line, or one curve around the home box when `bent`. */
export type PlacedLink = {
  a: string;
  b: string;
  quality: number;
  path: string;
  bent: boolean;
  badge: PlacedBadge | null;
};

/** From the router's centre to the home box's centre. */
export type PlacedSpoke = {
  router: string;
  from: Point;
  to: Point;
  low: boolean;
  badge: PlacedBadge;
};

/** Every coordinate is in canvas pixels, (0, 0) the top-left corner. `home` is the box's top-left corner and size. */
export interface MapLayout {
  width: number;
  height: number;
  centre: Point | null;
  nodes: Record<string, Point>;
  labels: Record<string, PlacedLabel>;
  parents: { child: string; parent: string }[];
  links: PlacedLink[];
  spokes: PlacedSpoke[];
  uplink: { from: Point; to: Point } | null;
  home: { x: number; y: number; w: number; h: number } | null;
}

/* ---- nodes and text ---- */

/** Half the size of a node's shape: the board 20 (9 as an end device), an end device 9, a router 16, a leader 21. */
export function nodeHalf(d: Device): number {
  if (d.kind === 'br') return d.parentId === null ? 20 : 9;
  if (d.parentId !== null) return 9;
  return (d.leader ? 21 : 16) + (d.otherBr ? BR_RING_GAP : 0);
}

export function nodeBox(d: Device, at: Point): Box {
  const h = nodeHalf(d);
  return { x0: at.x - h, y0: at.y - h, x1: at.x + h, y1: at.y + h };
}

/** At most LABEL_CHARS characters (code points, so an emoji is never split); longer ones cut with "…". */
export function mapLabel(text: string): string {
  const chars = Array.from(String(text));
  return chars.length > LABEL_CHARS
    ? `${chars.slice(0, LABEL_CHARS - 1).join('')}…`
    : chars.join('');
}

const MARK = /^\p{M}$/u;
/** U+200D (zero width joiner) and U+FE0F (emoji presentation selector) take no room. */
const ZERO_WIDTH = new Set([0x200d, 0xfe0f]);
const PICTOGRAPHIC = /^\p{Extended_Pictographic}$/u;
/** East Asian wide and full-width ranges, and the regional indicators of flags. */
const WIDE: [number, number][] = [
  [0x1100, 0x115f],
  [0x2e80, 0x303e],
  [0x3041, 0x33ff],
  [0x3400, 0x4dbf],
  [0x4e00, 0x9fff],
  [0xa000, 0xa4cf],
  [0xa960, 0xa97f],
  [0xac00, 0xd7a3],
  [0xf900, 0xfaff],
  [0xfe10, 0xfe19],
  [0xfe30, 0xfe6f],
  [0xff00, 0xff60],
  [0xffe0, 0xffe6],
  [0x1f1e6, 0x1f1ff],
  [0x20000, 0x3fffd],
];

/** A text's estimated width in characters: 2 for a wide one (emoji, East Asian wide), 0 for a joiner or a mark. */
export function textUnits(text: string): number {
  let units = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (ZERO_WIDTH.has(cp) || MARK.test(ch)) continue;
    const wide = PICTOGRAPHIC.test(ch) || WIDE.some(([lo, hi]) => cp >= lo && cp <= hi);
    units += wide ? 2 : 1;
  }
  return units;
}

/** The boxes overlap or are less than `gap` apart. */
export function overlaps(a: Box, b: Box, gap: number): boolean {
  return a.x0 < b.x1 + gap && b.x0 < a.x1 + gap && a.y0 < b.y1 + gap && b.y0 < a.y1 + gap;
}

/* ---- the ring order (M 4.1) ---- */

/** A link drawn as a radio line: any but a TREL-only link of the board. */
function isRadio(l: RouterLink): boolean {
  return l.transport === undefined || radioPref(l.transport, 'ieee802154') !== null;
}

/** The routers, by router id. */
function routersOf(list: Device[]): Device[] {
  return list.filter((d) => d.parentId === null).sort((a, b) => a.routerId - b.routerId);
}

/** This board when it is a router; else its parent; else the leader; else the lowest router id. */
function anchorOf(routers: Device[], list: Device[]): Device {
  const board = list.find((d) => d.thisBoard);
  if (board?.parentId === null) return board;
  const parent = board ? routers.find((r) => r.id === board.parentId) : undefined;
  return parent ?? routers.find((r) => r.leader) ?? (routers[0] as Device);
}

/** The router ids clockwise from the anchor: strong links join ring neighbours (M 4.1's chain and swap passes). */
export function ringOrder(devices: Device[], links: RouterLink[]): string[] {
  const routers = routersOf(devices);
  if (routers.length === 0) return [];
  const anchor = anchorOf(routers, devices);
  const known = new Set(routers.map((r) => r.id));
  const quality = new Map<string, number>();
  for (const l of links) {
    if (!isRadio(l) || !known.has(l.a) || !known.has(l.b)) continue;
    const q = linkQuality(l);
    quality.set(`${l.a}|${l.b}`, q);
    quality.set(`${l.b}|${l.a}`, q);
  }
  const q = (x: string, y: string) => quality.get(`${x}|${y}`) ?? 0;

  const left = routers.filter((r) => r !== anchor);
  const order = [anchor.id];
  let previous = anchor.id;
  while (left.length > 0) {
    let best = 0;
    for (let i = 1; i < left.length; i++) {
      if (q(previous, (left[i] as Device).id) > q(previous, (left[best] as Device).id)) best = i;
    }
    previous = (left.splice(best, 1)[0] as Device).id;
    order.push(previous);
  }

  const n = order.length;
  const index = new Map(order.map((id, i) => [id, i]));
  const edges: [string, string, number][] = [];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const w = q(order[i] as string, order[j] as string) ** 2;
      if (w > 0) edges.push([order[i] as string, order[j] as string, w]);
    }
  }
  const cost = () => {
    let sum = 0;
    for (const [x, y, w] of edges) {
      const d = Math.abs((index.get(x) as number) - (index.get(y) as number));
      sum += w * Math.min(d, n - d);
    }
    return sum;
  };
  const swap = (i: number, j: number) => {
    const x = order[i] as string;
    const y = order[j] as string;
    order[i] = y;
    order[j] = x;
    index.set(y, i);
    index.set(x, j);
  };
  let current = cost();
  for (let pass = 0; pass < SWAP_PASSES; pass++) {
    let swapped = false;
    for (let i = 1; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        swap(i, j);
        const c = cost();
        if (c < current) {
          current = c;
          swapped = true;
        } else {
          swap(i, j);
        }
      }
    }
    if (!swapped) break;
  }
  return order;
}

/* ---- placing ---- */

/** The boxes placed so far, indexed by cells of CELL px. */
class Placed {
  private cells = new Map<number, Box[]>();

  private keys(b: Box, gap: number): number[] {
    const out: number[] = [];
    const x0 = Math.floor((b.x0 - gap) / CELL);
    const x1 = Math.floor((b.x1 + gap) / CELL);
    const y0 = Math.floor((b.y0 - gap) / CELL);
    const y1 = Math.floor((b.y1 + gap) / CELL);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push(x * 65536 + y);
    return out;
  }

  add(b: Box): void {
    for (const k of this.keys(b, 0)) {
      const cell = this.cells.get(k);
      if (cell) cell.push(b);
      else this.cells.set(k, [b]);
    }
  }

  /** `b` comes closer than CLEAR to a placed box other than `except`. */
  hits(b: Box, except: Box | null = null): boolean {
    for (const k of this.keys(b, CLEAR)) {
      for (const o of this.cells.get(k) ?? [])
        if (o !== except && overlaps(b, o, CLEAR)) return true;
    }
    return false;
  }
}

type Side = 'right' | 'left' | 'above' | 'below';

/** The side of a node its label takes for the outward direction (ux, uy). */
function sideFor(ux: number, uy: number): Side {
  if (Math.abs(ux) > SIDE_COS) return ux > 0 ? 'right' : 'left';
  return uy > 0 ? 'below' : 'above';
}

/** A label beside a node of half size `half` at `at` (whole numbers, so the label's x and y are too). */
function labelAt(lines: string[], at: Point, half: number, side: Side, charW: number): PlacedLabel {
  const w = Math.max(...lines.map((l) => textUnits(l) * charW));
  const h = LABEL_H * lines.length;
  if (side === 'right' || side === 'left') {
    const right = side === 'right';
    const x = right ? at.x + half + LABEL_GAP : at.x - half - LABEL_GAP;
    const y0 = at.y - LABEL_H / 2;
    const box = { x0: right ? x : x - w, y0, x1: right ? x + w : x, y1: y0 + h };
    return { lines, x, y: at.y, anchor: right ? 'start' : 'end', box };
  }
  const y0 = side === 'below' ? at.y + half + LABEL_GAP : at.y - half - LABEL_GAP - h;
  return {
    lines,
    x: at.x,
    y: y0 + LABEL_H / 2,
    anchor: 'middle',
    box: { x0: at.x - w / 2, y0, x1: at.x + w / 2, y1: y0 + h },
  };
}

function shifted(l: PlacedLabel, dx: number, dy: number): PlacedLabel {
  const b = l.box;
  return {
    ...l,
    x: l.x + dx,
    y: l.y + dy,
    box: { x0: b.x0 + dx, y0: b.y0 + dy, x1: b.x1 + dx, y1: b.y1 + dy },
  };
}

function point(x: number, y: number): Point {
  return { x: Math.round(x), y: Math.round(y) };
}

function badgeAt(
  text: string,
  at: Point,
  size: { pad: number; charW: number; h: number },
): PlacedBadge {
  const w = Math.ceil(size.pad + size.charW * text.length);
  const { h } = size;
  return {
    text,
    x: at.x,
    y: at.y,
    w,
    h,
    box: { x0: at.x - w / 2, y0: at.y - h / 2, x1: at.x + w / 2, y1: at.y + h / 2 },
  };
}

/** The first spot along a line whose badge clears `taken`; the first spot when none does. */
function placeBadge(
  text: string,
  along: (t: number) => Point,
  spots: number[],
  size: { pad: number; charW: number; h: number },
  taken: Box[],
): PlacedBadge {
  const candidates = spots.map((t) => badgeAt(text, along(t), size));
  const free = candidates.find((c) => !taken.some((o) => overlaps(c.box, o, CLEAR)));
  const badge = free ?? (candidates[0] as PlacedBadge);
  taken.push(badge.box);
  return badge;
}

type LinkShape = { link: RouterLink; a: Point; b: Point; control: Point | null };

/** A link's shape: straight, or one curve around the box when its middle is near the centre (M 4.3). */
function shapeOf(
  link: RouterLink,
  a: Point,
  b: Point,
  lower: Point,
  higher: Point,
  bend: boolean,
): LinkShape {
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  const m = Math.hypot(mx, my);
  if (!bend || m >= BEND_NEAR) return { link, a, b, control: null };
  let ux = mx / m;
  let uy = my / m;
  if (m < 1) {
    // Through the centre: to the left of the heading from the lower id to the higher (y grows downwards).
    const dx = higher.x - lower.x;
    const dy = higher.y - lower.y;
    const len = Math.hypot(dx, dy) || 1;
    ux = dy / len;
    uy = -dx / len;
  }
  const out = BEND_MIN + (m * (BEND_NEAR - BEND_MIN)) / BEND_NEAR;
  return { link, a, b, control: point(2 * ux * out - mx, 2 * uy * out - my) };
}

function along(s: LinkShape, t: number): Point {
  const { a, b, control: c } = s;
  if (!c) return point(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
  const u = 1 - t;
  return point(
    u * u * a.x + 2 * u * t * c.x + t * t * b.x,
    u * u * a.y + 2 * u * t * c.y + t * t * b.y,
  );
}

function emptyLayout(): MapLayout {
  return {
    width: MIN_WIDTH,
    height: MIN_HEIGHT,
    centre: null,
    nodes: {},
    labels: {},
    parents: [],
    links: [],
    spokes: [],
    uplink: null,
    home: null,
  };
}

/** The map of a scan: `labels` holds each device's full name by id (cut here by mapLabel). */
export function layout(
  devices: Device[],
  links: RouterLink[],
  labels: Record<string, string>,
): MapLayout {
  const routers = routersOf(devices);
  if (routers.length === 0) return emptyLayout();
  const byId = new Map(devices.map((d) => [d.id, d]));
  const order = ringOrder(devices, links);
  const board = devices.find((d) => d.thisBoard) ?? null;
  const home: Box | null = board
    ? { x0: -HOME_W / 2, y0: -HOME_H / 2, x1: HOME_W / 2, y1: HOME_H / 2 }
    : null;
  const kids = new Map<string, Device[]>();
  for (const d of devices) {
    if (d.parentId === null || d.thisBoard) continue;
    kids.set(d.parentId, [...(kids.get(d.parentId) ?? []), d]);
  }
  for (const list of kids.values()) list.sort((x, y) => (x.rloc16 ?? 0) - (y.rloc16 ?? 0));
  const name = (d: Device) => mapLabel(Object.hasOwn(labels, d.id) ? String(labels[d.id]) : '');

  const nodes = new Map<string, Point>();
  const outward = new Map<string, number>();
  const placed = new Placed();
  const nodeBoxes = new Map<string, Box>();
  const labelOf = new Map<string, PlacedLabel>();
  const setNode = (d: Device, p: Point) => {
    nodes.set(d.id, p);
    const b = nodeBox(d, p);
    nodeBoxes.set(d.id, b);
    placed.add(b);
  };
  const setLabel = (d: Device, l: PlacedLabel) => {
    labelOf.set(d.id, l);
    placed.add(l.box);
  };

  // The ring (M 4.1); a lone router sits above the centre, higher when the board is its end device (review rule).
  if (order.length === 1) {
    const only = byId.get(order[0] as string) as Device;
    const rise =
      board && board.parentId === only.id
        ? Math.max(LONE_RISE, HOME_H / 2 + CLEAR + nodeHalf(board) + BOARD_INWARD)
        : LONE_RISE;
    setNode(only, { x: 0, y: -rise });
    outward.set(only.id, -Math.PI / 2);
  } else {
    const shares = order.map((id) => 1 + SHARE_PER_CHILD * (kids.get(id)?.length ?? 0));
    if (board && board.parentId !== null) {
      const i = order.indexOf(board.parentId);
      shares[i] = (shares[i] as number) + SHARE_PER_CHILD;
    }
    // Clear by geometry: neighbours are at least RING_PER_SHARE (82) apart along the arc on a radius of at least
    // RING_MIN (185), so their centres are at least 2 x 185 x sin(82 / 370) = 81.3 apart, at least 57.5 along one
    // axis. The two largest neighbours are a leader that is another border router (half 26) and another border
    // router (21): 26 + 21 + CLEAR = 52, with room for rounding. The nearest router edge to the centre is
    // 185 - 26 = 159 away, far outside the home box (56 x 21 from the centre). The board as an end device sits
    // 74 inside its parent at the top, at least 111 from the centre; its parent's neighbours are at least
    // 185 x sin(82 / 185) = 79 to its side (more than 26 + 9 + CLEAR = 40), or, with two routers, at the bottom of
    // the ring.
    const total = shares.reduce((s, w) => s + w, 0);
    const radius = Math.max(RING_MIN, (RING_PER_SHARE * total) / (2 * Math.PI));
    let angle = -Math.PI / 2;
    order.forEach((id, i) => {
      if (i > 0) angle += (Math.PI * ((shares[i - 1] as number) + (shares[i] as number))) / total;
      setNode(byId.get(id) as Device, point(radius * Math.cos(angle), radius * Math.sin(angle)));
      outward.set(id, angle);
    });
  }
  if (home) placed.add(home);

  // The board as an end device: towards the centre from its parent; its label by the rule in the header (M 4.2, M 8).
  if (board && board.parentId !== null) {
    const parent = nodes.get(board.parentId) as Point;
    const len = Math.hypot(parent.x, parent.y) || 1;
    const p = point(
      parent.x - (parent.x / len) * BOARD_INWARD,
      parent.y - (parent.y / len) * BOARD_INWARD,
    );
    setNode(board, p);
    const own = nodeBoxes.get(board.id) as Box;
    const lines = [name(board)];
    const half = nodeHalf(board);
    const sides: Side[] = ['right', 'left', 'below'];
    const tries = sides.map((side) => labelAt(lines, p, half, side, CHAR_W_CHILD));
    let label = tries.find((l) => !placed.hits(l.box, own));
    const right = tries[0] as PlacedLabel;
    for (let k = 1; !label; k++) {
      const moved = shifted(right, k * LABEL_H, 0);
      if (!placed.hits(moved.box, own)) label = moved;
    }
    setLabel(board, label);
  }

  // Router labels in ring order, each moved outward one label height at a time until it is clear (M 4.5).
  for (const id of order) {
    const d = byId.get(id) as Device;
    const p = nodes.get(id) as Point;
    const a = outward.get(id) as number;
    const ux = Math.cos(a);
    const uy = Math.sin(a);
    const lines = d.kind === 'stub' ? [name(d), NO_ANSWER] : [name(d)];
    const base = labelAt(lines, p, nodeHalf(d), sideFor(ux, uy), CHAR_W_ROUTER);
    const own = nodeBoxes.get(id) as Box;
    let label = base;
    for (let k = 1; placed.hits(label.box, own); k++) {
      label = shifted(base, Math.round(k * LABEL_H * ux), Math.round(k * LABEL_H * uy));
    }
    setLabel(d, label);
  }

  // End devices: rows outward from the parent, spots alternating to either side, the first clear spot (M 4.4).
  for (const id of order) {
    const parent = nodes.get(id) as Point;
    const a0 = outward.get(id) as number;
    for (const d of kids.get(id) ?? []) {
      const lines = [name(d)];
      const half = nodeHalf(d);
      let done = false;
      for (let row = 0; !done; row++) {
        const f = ROW_FIRST + ROW_STEP * row;
        const step = SPOT_ARC / f;
        const each = Math.floor(FAN_MAX / step);
        for (let j = 0; j <= 2 * each && !done; j++) {
          const a = a0 + (j % 2 === 1 ? 1 : -1) * Math.ceil(j / 2) * step;
          const ux = Math.cos(a);
          const uy = Math.sin(a);
          const p = point(parent.x + f * ux, parent.y + f * uy);
          const box = nodeBox(d, p);
          if (placed.hits(box)) continue;
          const label = labelAt(lines, p, half, sideFor(ux, uy), CHAR_W_CHILD);
          if (placed.hits(label.box)) continue;
          setNode(d, p);
          setLabel(d, label);
          done = true;
        }
      }
    }
  }

  // Links, spokes and badges: TREL badges first, then link numbers (M 4.6).
  const radio = links.filter((l) => isRadio(l) && nodes.has(l.a) && nodes.has(l.b));
  const shapes = radio.map((l) => {
    const [da, db] = [byId.get(l.a) as Device, byId.get(l.b) as Device];
    const [lo, hi] = da.routerId <= db.routerId ? [l.a, l.b] : [l.b, l.a];
    return shapeOf(
      l,
      nodes.get(l.a) as Point,
      nodes.get(l.b) as Point,
      nodes.get(lo) as Point,
      nodes.get(hi) as Point,
      home !== null,
    );
  });
  const taken: Box[] = [...nodeBoxesOfRouters(routers, nodeBoxes)];
  if (home) taken.push(home);
  const spokes: { router: string; low: boolean; badge: PlacedBadge }[] = [];
  if (board && board.parentId === null) {
    for (const l of links) {
      if (l.a !== board.id && l.b !== board.id) continue;
      const trel = radioPref(l.transport, 'trel');
      const other = l.a === board.id ? l.b : l.a;
      const r = nodes.get(other);
      if (trel === null || !r) continue;
      const text = `TREL ${preferencePercent(trel)}`;
      const badge = placeBadge(
        text,
        (t) => point(r.x * t, r.y * t),
        SPOKE_SPOTS,
        SPOKE_BADGE,
        taken,
      );
      spokes.push({ router: other, low: trelLow(l.transport), badge });
    }
  }
  const linkBadges = shapes.map((s) => {
    const { lqAB, lqBA } = s.link;
    if (lqAB === null || lqBA === null || lqAB === lqBA) return null;
    return placeBadge(linkText(s.link), (t) => along(s, t), LINK_SPOTS, LINK_BADGE, taken);
  });

  // The canvas: the bounds of everything drawn plus MARGIN, at least MIN_WIDTH x MIN_HEIGHT (M 4.7).
  const boxes: Box[] = [...nodeBoxes.values(), ...[...labelOf.values()].map((l) => l.box)];
  boxes.push(...spokes.map((s) => s.badge.box));
  for (const b of linkBadges) if (b) boxes.push(b.box);
  if (home) boxes.push(home);
  const minX = Math.min(...boxes.map((b) => b.x0));
  const minY = Math.min(...boxes.map((b) => b.y0));
  const maxX = Math.max(...boxes.map((b) => b.x1));
  const maxY = Math.max(...boxes.map((b) => b.y1));
  let dx = Math.ceil(MARGIN - minX);
  let dy = Math.ceil(MARGIN - minY);
  let width = Math.ceil(maxX + dx + MARGIN);
  let height = Math.ceil(maxY + dy + MARGIN);
  if (width < MIN_WIDTH) {
    dx += Math.floor((MIN_WIDTH - width) / 2);
    width = MIN_WIDTH;
  }
  if (height < MIN_HEIGHT) {
    dy += Math.floor((MIN_HEIGHT - height) / 2);
    height = MIN_HEIGHT;
  }

  const move = (p: Point): Point => ({ x: p.x + dx, y: p.y + dy });
  const moveBox = (b: Box): Box => ({ x0: b.x0 + dx, y0: b.y0 + dy, x1: b.x1 + dx, y1: b.y1 + dy });
  const moveBadge = (b: PlacedBadge): PlacedBadge => ({
    ...b,
    x: b.x + dx,
    y: b.y + dy,
    box: moveBox(b.box),
  });
  const centre = home ? move({ x: 0, y: 0 }) : null;

  const outNodes: Record<string, Point> = {};
  for (const [id, p] of nodes) outNodes[id] = move(p);
  const outLabels: Record<string, PlacedLabel> = {};
  for (const [id, l] of labelOf) outLabels[id] = shifted(l, dx, dy);

  return {
    width,
    height,
    centre,
    nodes: outNodes,
    labels: outLabels,
    parents: devices
      .filter((d) => d.parentId !== null && nodes.has(d.id))
      .map((d) => ({ child: d.id, parent: d.parentId as string })),
    links: shapes.map((s, i) => {
      const a = move(s.a);
      const b = move(s.b);
      const c = s.control ? move(s.control) : null;
      const badge = linkBadges[i];
      return {
        a: s.link.a,
        b: s.link.b,
        quality: linkQuality(s.link),
        path: c ? `M${a.x} ${a.y}Q${c.x} ${c.y} ${b.x} ${b.y}` : `M${a.x} ${a.y}L${b.x} ${b.y}`,
        bent: c !== null,
        badge: badge ? moveBadge(badge) : null,
      };
    }),
    spokes: spokes.map((s) => ({
      router: s.router,
      from: outNodes[s.router] as Point,
      to: centre as Point,
      low: s.low,
      badge: moveBadge(s.badge),
    })),
    uplink: board && centre ? { from: outNodes[board.id] as Point, to: centre } : null,
    home: centre
      ? { x: centre.x - HOME_W / 2, y: centre.y - HOME_H / 2, w: HOME_W, h: HOME_H }
      : null,
  };
}

function nodeBoxesOfRouters(routers: Device[], boxes: Map<string, Box>): Box[] {
  return routers.flatMap((r) => {
    const b = boxes.get(r.id);
    return b ? [b] : [];
  });
}
