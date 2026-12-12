import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type {
  RadioPreference,
  TopologyChild,
  TopologyResult,
  TopologyRouter,
} from '../../../src/api/types';
import {
  type Box,
  CHAR_W_CHILD,
  CHAR_W_ROUTER,
  CLEAR,
  HOME_H,
  HOME_W,
  LABEL_H,
  layout,
  MARGIN,
  type MapLayout,
  MIN_HEIGHT,
  MIN_WIDTH,
  mapLabel,
  nodeBox,
  nodeHalf,
  overlaps,
  type Point,
  ringOrder,
  textUnits,
} from '../../../src/pages/topology/layout';
import { type Device, devices, routerLinks } from '../../../src/pages/topology/model';
import { B, M, R, SH, TR } from './fixtures';
import { type Mesh, type MeshOptions, mesh } from './mesh_generator';

/* ---- building scans ---- */

type RouterSpec = {
  id: number;
  /** [other router id, lq_in, transport] as this router lists them. */
  links?: [number, number, RadioPreference?][];
  kids?: number;
  board?: boolean;
  leader?: boolean;
  br?: boolean;
  stub?: boolean;
};

/** A scan of these routers as devices, links and labels; `boardChildOf` makes the board an end device of that router. */
function scan(
  specs: RouterSpec[],
  opts: { boardChildOf?: number; names?: (d: Device) => string } = {},
): Mesh {
  let thisRloc16 = 0xfffe;
  const routers: TopologyRouter[] = specs.map((s) => {
    if (s.stub) return { router_id: s.id, rloc16: s.id << 10, responded: false };
    const children: TopologyChild[] = Array.from({ length: s.kids ?? 0 }, (_, k) => ({
      rloc16: (s.id << 10) + k + 1,
      mode: { rx_on_when_idle: true },
      lq_in: 3,
      addresses: [],
    }));
    if (opts.boardChildOf === s.id) {
      thisRloc16 = (s.id << 10) + 500;
      children.push({ rloc16: thisRloc16, mode: { rx_on_when_idle: true }, lq_in: 3 });
    }
    if (s.board) thisRloc16 = s.id << 10;
    return {
      router_id: s.id,
      rloc16: s.id << 10,
      responded: true,
      leader: s.leader === true,
      this_device: s.board === true,
      border_router: s.board === true || s.br === true,
      links: (s.links ?? []).map(([other, lq, transport]) =>
        transport ? { router_id: other, lq_in: lq, transport } : { router_id: other, lq_in: lq },
      ),
      children,
    };
  });
  const result: TopologyResult = { network: { this_rloc16: thisRloc16 }, routers };
  const list = devices(result);
  const names = opts.names ?? ((d: Device) => `Device ${d.id}`);
  return {
    devices: list,
    links: routerLinks(result),
    labels: Object.fromEntries(list.map((d) => [d.id, names(d)])),
  };
}

/** A fixture as devices, links and labels of mixed lengths. */
function fromResult(result: TopologyResult): Mesh {
  const list = devices(result);
  const labels: Record<string, string> = {};
  list.forEach((d, i) => {
    labels[d.id] = i % 2 === 0 ? `A rather long name of ${d.id}` : d.id;
  });
  return { devices: list, links: routerLinks(result), labels };
}

function run(m: Mesh): MapLayout {
  return layout(m.devices, m.links, m.labels);
}

function at(lay: MapLayout, id: string): Point {
  const p = lay.nodes[id];
  if (!p) throw new Error(`no node ${id}`);
  return p;
}

function device(list: Device[], id: string): Device {
  const d = list.find((x) => x.id === id);
  if (!d) throw new Error(`no device ${id}`);
  return d;
}

function centreOf(lay: MapLayout): Point {
  if (!lay.centre) throw new Error('no centre');
  return lay.centre;
}

function dist(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function homeBox(lay: MapLayout): Box {
  if (!lay.home) throw new Error('no home box');
  return {
    x0: lay.home.x,
    y0: lay.home.y,
    x1: lay.home.x + lay.home.w,
    y1: lay.home.y + lay.home.h,
  };
}

/** The angle from 12 o'clock, clockwise on screen, in [0, 2π). */
function clockAngle(p: Point, c: Point): number {
  const a = Math.atan2(p.x - c.x, c.y - p.y);
  return a < 0 ? a + 2 * Math.PI : a;
}

/** The ring's centre: the box's, else that of the circle through the routers. */
function ringCentre(lay: MapLayout, list: Device[]): Point {
  if (lay.centre) return lay.centre;
  const rs = list.filter((d) => d.parentId === null).map((d) => at(lay, d.id));
  const [a, b, c] = rs;
  if (!a) throw new Error('no routers');
  if (!b) return { x: a.x, y: a.y + 95 };
  if (!c) return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  const n = (p: Point) => p.x * p.x + p.y * p.y;
  return {
    x: (n(a) * (b.y - c.y) + n(b) * (c.y - a.y) + n(c) * (a.y - b.y)) / d,
    y: (n(a) * (c.x - b.x) + n(b) * (a.x - c.x) + n(c) * (b.x - a.x)) / d,
  };
}

/** The points of an SVG path of one line (M L) or one curve (M Q). */
function pathParts(path: string): { kind: 'L' | 'Q'; pts: Point[] } {
  const kinds = path.match(/[MLQ]/g) ?? [];
  const nums = (path.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
  const pts: Point[] = [];
  for (let i = 0; i + 1 < nums.length; i += 2)
    pts.push({ x: nums[i] as number, y: nums[i + 1] as number });
  const kind = kinds.join('') === 'ML' ? 'L' : kinds.join('') === 'MQ' ? 'Q' : null;
  if (kind === null) throw new Error(`not one segment: ${path}`);
  return { kind, pts };
}

/** The point at `t` along a path of pathParts. */
function pointAt(path: string, t: number): Point {
  const { kind, pts } = pathParts(path);
  const [a, b, c] = pts as [Point, Point, Point?];
  if (kind === 'L') return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  const e = c as Point;
  const u = 1 - t;
  return {
    x: u * u * a.x + 2 * u * t * b.x + t * t * e.x,
    y: u * u * a.y + 2 * u * t * b.y + t * t * e.y,
  };
}

/** The nearest distance from `p` to a path, sampled. */
function distToPath(path: string, p: Point): number {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i <= 400; i++) best = Math.min(best, dist(pointAt(path, i / 400), p));
  return best;
}

function inside(p: Point, b: Box): boolean {
  return p.x > b.x0 && p.x < b.x1 && p.y > b.y0 && p.y < b.y1;
}

/** Distance of the middle of the straight line between two points from `c`. */
function middleDist(a: Point, b: Point, c: Point): number {
  return Math.hypot((a.x + b.x) / 2 - c.x, (a.y + b.y) / 2 - c.y);
}

function badgeAt(lay: MapLayout, a: string, b: string): { x: number; y: number; text: string } {
  const l = lay.links.find((x) => x.a === a && x.b === b);
  if (!l?.badge) throw new Error(`no badge on ${a}-${b}`);
  return l.badge;
}

/* ---- the fixtures and the generated meshes ---- */

const FIXTURES: [string, Mesh][] = [
  ['R', fromResult(R)],
  ['B', fromResult(B)],
  ['M', fromResult(M)],
  ['SH', fromResult(SH)],
  ['TR', fromResult(TR)],
];

const BASE: MeshOptions = {
  routers: 32,
  maxChildren: 16,
  board: 'router',
  stubs: 0,
  trel: 3,
  density: 0.3,
  uneven: 0.5,
};

/** The board an end device of the anchor, no links and no other end devices, every name 18 characters. */
const LONE_BOARD: MeshOptions = {
  ...BASE,
  board: 'child',
  maxChildren: 0,
  trel: 0,
  density: 0,
  nameChars: 18,
};

const NAMED: [string, number, MeshOptions][] = [
  [
    '32 routers with 16 end devices each, every name 18 characters',
    1001,
    { ...BASE, fullChildren: true, nameChars: 18 },
  ],
  [
    '32 routers with 16 end devices each, every name 18 wide characters',
    1002,
    { ...BASE, fullChildren: true, nameChars: 18, wide: true },
  ],
  [
    'one router with 64 end devices',
    1003,
    { ...BASE, routers: 1, maxChildren: 64, fullChildren: true, nameChars: 18 },
  ],
  [
    'one router with 64 end devices, every name 18 wide characters',
    1008,
    { ...BASE, routers: 1, maxChildren: 64, fullChildren: true, nameChars: 18, wide: true },
  ],
  ['32 routers of which 8 did not answer', 1004, { ...BASE, stubs: 8, maxChildren: 6 }],
  ['32 routers without this board', 1005, { ...BASE, board: 'none', trel: 0, maxChildren: 8 }],
  ['32 routers, the board an end device', 1006, { ...BASE, board: 'child', maxChildren: 8 }],
  ['32 routers, every pair linked', 1007, { ...BASE, density: 1, uneven: 1, trel: 31 }],
  [
    '8 routers, no links, the board an end device of the anchor, every name 18 characters',
    1009,
    { ...LONE_BOARD, routers: 8 },
  ],
  [
    '32 routers, no links, the board an end device of the anchor, every name 18 wide characters',
    1010,
    { ...LONE_BOARD, routers: 32, wide: true },
  ],
  ...[8, 12, 16, 24].map((routers): [string, number, MeshOptions] => [
    `${routers} routers, the board an end device, every name 18 characters`,
    1100 + routers,
    { ...BASE, routers, board: 'child', maxChildren: 4, nameChars: 18 },
  ]),
];

const BOARDS = ['router', 'child', 'none'] as const;
const NAMES: Pick<MeshOptions, 'nameChars' | 'wide'>[] = [
  {},
  { nameChars: 18 },
  { nameChars: 18, wide: true },
  { wide: true },
];
const DENSITY = [0.05, 0.2, 0.5, 1];
const UNEVEN = [0, 0.5, 1];

/**
 * The fixed sweep: seeds 1 to 72, every option turned by the seed. The board kind and the names are independent:
 * seed % 3 picks the board, floor(seed / 3) % 4 the names (1 to 18 plain, 18 plain, 18 wide, 1 to 18 wide), so every
 * board kind meets every kind of name six times.
 */
const SWEEP: [string, number, MeshOptions][] = Array.from({ length: 72 }, (_, i) => {
  const seed = i + 1;
  const routers = 1 + ((seed * 11) % 32);
  const opts: MeshOptions = {
    routers,
    maxChildren: (seed * 5) % 17,
    board: BOARDS[seed % 3] as MeshOptions['board'],
    stubs: seed % 4 === 0 ? Math.floor(routers / 4) : 0,
    trel: seed % 5,
    density: DENSITY[(seed >> 2) % 4] as number,
    uneven: UNEVEN[(seed >> 1) % 3] as number,
    ...NAMES[Math.floor(seed / 3) % 4],
  };
  return [`seed ${seed}`, seed, opts];
});

const GENERATED: [string, Mesh][] = [...NAMED, ...SWEEP].map(([name, seed, opts]) => [
  name,
  mesh(seed, opts),
]);

const ALL: [string, Mesh][] = [...FIXTURES, ...GENERATED];

const laid = new Map<string, MapLayout>();
function laidOut(name: string, m: Mesh): MapLayout {
  let lay = laid.get(name);
  if (!lay) {
    lay = run(m);
    laid.set(name, lay);
  }
  return lay;
}

/** The failures of `check` on every fixture and generated mesh, as "<mesh>: <what>". */
function everyMesh(check: (lay: MapLayout, m: Mesh) => string[]): string[] {
  const out: string[] = [];
  for (const [name, m] of ALL) {
    for (const f of check(laidOut(name, m), m)) out.push(`${name}: ${f}`);
  }
  return out;
}

function nodeBoxes(lay: MapLayout, m: Mesh): [string, Box][] {
  return m.devices.map((d) => [d.id, nodeBox(d, at(lay, d.id))]);
}

function labelBoxes(lay: MapLayout): [string, Box][] {
  return Object.entries(lay.labels).map(([id, l]) => [id, l.box]);
}

describe('layout', () => {
  describe('nodeHalf', () => {
    const DR = devices(R);
    const DB = devices(B);
    describe('On the board as a router, the board as a child, a child, a router, a leader', () => {
      it('is 20, 9, 9, 16, 21', () => {
        expect(
          [
            device(DR, 'r34'),
            device(DB, `c${0xa002}`),
            device(DR, `c${0x2401}`),
            device(DR, 'r23'),
            device(DR, 'r9'),
          ].map(nodeHalf),
        ).toEqual([20, 9, 9, 16, 21]);
      });
    });
    describe('On another border router, and on a leader that is one', () => {
      it('is 21, 26', () => {
        const leaderBr = { ...device(DR, 'r9'), otherBr: true, borderRouter: true };
        expect([nodeHalf(device(DR, 'r53')), nodeHalf(leaderBr)]).toEqual([21, 26]);
      });
    });
  });

  describe('nodeBox', () => {
    describe('On a router at (100, 100)', () => {
      it('is the square of nodeHalf around that point', () => {
        expect(nodeBox(device(devices(R), 'r23'), { x: 100, y: 100 })).toEqual({
          x0: 84,
          y0: 84,
          x1: 116,
          y1: 116,
        });
      });
    });
  });

  describe('mapLabel', () => {
    describe('On "This border router" (18 characters)', () => {
      it('is unchanged', () => {
        expect(mapLabel('This border router')).toBe('This border router');
      });
    });
    describe('On 23 characters', () => {
      it('is the first 17 and "…"', () => {
        expect(mapLabel('abcdefghijklmnopqrstuvw')).toBe('abcdefghijklmnopq…');
      });
    });
    describe('On 30 emoji', () => {
      it('is 17 whole emoji and "…"', () => {
        expect(mapLabel('😀'.repeat(30))).toBe(`${'😀'.repeat(17)}…`);
      });
    });
  });

  describe('textUnits', () => {
    describe('On "abc", on three emoji, on "日本語"', () => {
      it('is 3, 6 and 6', () => {
        expect([textUnits('abc'), textUnits('😀🏠💡'), textUnits('日本語')]).toEqual([3, 6, 6]);
      });
    });
    describe('On an emoji followed by U+FE0F, and on two emoji joined by U+200D', () => {
      it('is 2 and 4', () => {
        const heart = String.fromCodePoint(0x2764, 0xfe0f);
        const couple = String.fromCodePoint(0x1f468, 0x200d, 0x1f469);
        expect([textUnits(heart), textUnits(couple)]).toEqual([2, 4]);
      });
    });
    describe('On ""', () => {
      it('is 0', () => {
        expect(textUnits('')).toBe(0);
      });
    });
  });

  describe('overlaps', () => {
    const a: Box = { x0: 0, y0: 0, x1: 10, y1: 10 };
    describe('On two boxes closer than the gap', () => {
      it('is true', () => {
        expect(overlaps(a, { x0: 14, y0: 0, x1: 20, y1: 10 }, 5)).toBe(true);
        expect(overlaps(a, { x0: 0, y0: 14, x1: 10, y1: 20 }, 5)).toBe(true);
      });
    });
    describe('On two boxes the gap apart, and farther', () => {
      it('is false', () => {
        expect(overlaps(a, { x0: 15, y0: 0, x1: 20, y1: 10 }, 5)).toBe(false);
        expect(overlaps(a, { x0: 0, y0: 30, x1: 10, y1: 40 }, 5)).toBe(false);
      });
    });
  });

  describe('ringOrder', () => {
    describe('On the board as a router', () => {
      it('starts with the board', () => {
        expect(ringOrder(devices(R), routerLinks(R))[0]).toBe('r34');
      });
    });
    describe('On the board as an end device', () => {
      it('starts with its parent', () => {
        expect(ringOrder(devices(B), routerLinks(B))[0]).toBe('r40');
      });
    });
    describe('On no board in the scan', () => {
      it('starts with the leader, or with the lowest router id when there is no leader', () => {
        const led = scan([{ id: 7 }, { id: 3 }, { id: 20, leader: true }]);
        const none = scan([{ id: 7 }, { id: 3 }, { id: 20 }]);
        expect(ringOrder(led.devices, led.links)[0]).toBe('r20');
        expect(ringOrder(none.devices, none.links)[0]).toBe('r3');
      });
    });
    describe('On strong links A-B, B-C, C-D among routers given in another id order', () => {
      it('puts B between A and C, and C between B and D', () => {
        // A = 30 (the leader), B = 5, C = 50, D = 12; 40 and 20 have weak links only.
        const m = scan([
          {
            id: 50,
            links: [
              [5, 3],
              [12, 3],
            ],
          },
          {
            id: 12,
            links: [
              [50, 3],
              [20, 1],
            ],
          },
          { id: 40, links: [[30, 1]] },
          {
            id: 30,
            leader: true,
            links: [
              [5, 3],
              [40, 1],
            ],
          },
          { id: 20, links: [[12, 1]] },
          {
            id: 5,
            links: [
              [30, 3],
              [50, 3],
            ],
          },
        ]);
        const order = ringOrder(m.devices, m.links);
        const n = order.length;
        const next = (x: string, y: string) => {
          const d = Math.abs(order.indexOf(x) - order.indexOf(y));
          return Math.min(d, n - d) === 1;
        };
        expect(next('r5', 'r30') && next('r5', 'r50')).toBe(true);
        expect(next('r50', 'r5') && next('r50', 'r12')).toBe(true);
      });
    });
    describe('On equal qualities', () => {
      it('takes the lower router id first', () => {
        const m = scan([
          {
            id: 10,
            leader: true,
            links: [
              [30, 3],
              [20, 3],
            ],
          },
          { id: 20, links: [[10, 3]] },
          { id: 30, links: [[10, 3]] },
        ]);
        expect(ringOrder(m.devices, m.links)).toEqual(['r10', 'r20', 'r30']);
      });
    });
    describe('On routers without links, and on stubs', () => {
      it('lists every router once', () => {
        const m = scan([{ id: 9 }, { id: 2, stub: true }, { id: 4 }, { id: 60, stub: true }]);
        expect([...ringOrder(m.devices, m.links)].sort()).toEqual(['r2', 'r4', 'r60', 'r9']);
      });
    });
    describe('On a TREL-only link', () => {
      it('counts it as quality 0', () => {
        const m = scan([
          {
            id: 10,
            board: true,
            links: [
              [20, 3, { ieee802154: null, trel: 200 }],
              [30, 1],
            ],
          },
          { id: 20, links: [[10, 3]] },
          { id: 30, links: [[10, 1]] },
        ]);
        expect(ringOrder(m.devices, m.links)).toEqual(['r10', 'r30', 'r20']);
      });
    });
    describe('On the same input twice', () => {
      it('gives the same order', () => {
        const m = mesh(7, { ...BASE, density: 0.4 });
        expect(ringOrder(m.devices, m.links)).toEqual(ringOrder(m.devices, m.links));
      });
    });
  });

  describe('layout', () => {
    describe('On no devices', () => {
      it('is 320 x 200 with no nodes, no links, no home box and centre null', () => {
        const lay = layout([], [], {});
        expect([lay.width, lay.height]).toEqual([320, 200]);
        expect(lay.nodes).toEqual({});
        expect(lay.links).toEqual([]);
        expect(lay.home).toBeNull();
        expect(lay.centre).toBeNull();
      });
    });

    describe('On one router that is the board', () => {
      const lay = run(scan([{ id: 5, board: true }]));
      it('puts the home box (112 x 42) in the middle and the board 95 above its centre', () => {
        const c = centreOf(lay);
        expect(lay.home).toEqual({ x: c.x - 56, y: c.y - 21, w: HOME_W, h: HOME_H });
        expect([HOME_W, HOME_H]).toEqual([112, 42]);
        expect(at(lay, 'r5')).toEqual({ x: c.x, y: c.y - 95 });
      });
      it("has an uplink from the board's centre to the box's centre", () => {
        expect(lay.uplink).toEqual({ from: at(lay, 'r5'), to: centreOf(lay) });
      });
    });

    describe('On one router with the board as its end device', () => {
      const m = scan([{ id: 5, kids: 2 }], { boardChildOf: 5 });
      const lay = run(m);
      const board = device(m.devices, `c${(5 << 10) + 500}`);
      it('puts the board between the router and the box, its node box at least 5 from the home box', () => {
        const c = centreOf(lay);
        const p = at(lay, board.id);
        expect(p.x).toBe(c.x);
        expect(p.y).toBeGreaterThan(at(lay, 'r5').y);
        expect(p.y).toBeLessThan(c.y);
        expect(overlaps(nodeBox(board, p), homeBox(lay), CLEAR)).toBe(false);
      });
      it('puts the router more than 95 above the centre', () => {
        expect(centreOf(lay).y - at(lay, 'r5').y).toBeGreaterThan(95);
      });
    });

    describe('On two routers', () => {
      it('puts the anchor above the box and the other on the ring, the box between them', () => {
        const lay = run(
          scan([
            { id: 5, board: true, links: [[9, 3]] },
            { id: 9, links: [[5, 3]] },
          ]),
        );
        const c = centreOf(lay);
        expect(at(lay, 'r5').x).toBe(c.x);
        expect(at(lay, 'r5').y).toBeLessThan(c.y - HOME_H / 2);
        expect(Math.abs(at(lay, 'r9').x - c.x)).toBeLessThanOrEqual(1);
        expect(at(lay, 'r9').y).toBeGreaterThan(c.y + HOME_H / 2);
      });
    });

    describe('On fixture R', () => {
      const m = fromResult(R);
      const lay = run(m);
      const routers = m.devices.filter((d) => d.parentId === null);
      it("puts the board at the top: no router has a smaller y, and its x is the box's", () => {
        const top = at(lay, 'r34');
        expect(routers.every((d) => at(lay, d.id).y >= top.y)).toBe(true);
        expect(top.x).toBe(centreOf(lay).x);
      });
      it('puts every router at one distance from the centre (within 1), at least 185', () => {
        const ds = routers.map((d) => dist(at(lay, d.id), centreOf(lay)));
        expect(Math.max(...ds) - Math.min(...ds)).toBeLessThanOrEqual(1);
        expect(Math.min(...ds)).toBeGreaterThanOrEqual(184.5);
      });
      it("places the routers clockwise in the order of ringOrder (each one's angle from the top is larger than the one before)", () => {
        const angles = ringOrder(m.devices, m.links).map((id) =>
          clockAngle(at(lay, id), centreOf(lay)),
        );
        for (let i = 1; i < angles.length; i++) {
          expect(angles[i]).toBeGreaterThan(angles[i - 1] as number);
        }
      });
      it('has an uplink from the board to the box and no spoke', () => {
        expect(lay.uplink).toEqual({ from: at(lay, 'r34'), to: centreOf(lay) });
        expect(lay.spokes).toEqual([]);
      });
    });

    describe('On a scan without this board, with a leader', () => {
      it('puts the leader at the top', () => {
        const m = scan([
          { id: 3, links: [[8, 3]] },
          { id: 8, links: [[3, 3]] },
          { id: 11, leader: true },
          { id: 15 },
        ]);
        const lay = run(m);
        const top = at(lay, 'r11');
        expect(['r3', 'r8', 'r15'].every((id) => at(lay, id).y > top.y)).toBe(true);
      });
    });

    describe('On a router with many end devices next to routers with none', () => {
      it('gives it a larger share of the circle than they have', () => {
        const m = scan([
          { id: 1, board: true },
          { id: 2 },
          { id: 3, kids: 10 },
          { id: 4 },
          { id: 5 },
          { id: 6 },
        ]);
        const lay = run(m);
        const order = ringOrder(m.devices, m.links);
        const angle = (id: string) => clockAngle(at(lay, id), centreOf(lay));
        const span = (i: number) => {
          const n = order.length;
          const prev = angle(order[(i + n - 1) % n] as string);
          const next = angle(order[(i + 1) % n] as string);
          return (next - prev + 2 * Math.PI) % (2 * Math.PI);
        };
        const busy = order.indexOf('r3');
        for (let i = 0; i < order.length; i++) {
          if (i !== busy && Math.abs(i - busy) !== 1) expect(span(busy)).toBeGreaterThan(span(i));
        }
      });
    });

    describe('On the anchor (a router at the top of the ring) with one end device', () => {
      it('puts it 58 (within 1) from its parent, straight away from the centre', () => {
        const lay = run(scan([{ id: 1, board: true, kids: 1 }, { id: 2 }, { id: 3 }]));
        const parent = at(lay, 'r1');
        const kid = at(lay, `c${(1 << 10) + 1}`);
        expect(Math.abs(dist(kid, parent) - 58)).toBeLessThanOrEqual(1);
        expect(Math.abs(kid.x - parent.x)).toBeLessThanOrEqual(1);
        expect(kid.y).toBeLessThan(parent.y);
      });
    });

    describe('On the anchor with three end devices', () => {
      it('puts the lowest rloc16 on the outward direction and the next two on either side of it', () => {
        const lay = run(scan([{ id: 1, board: true, kids: 3 }, { id: 2 }, { id: 3 }]));
        const parent = at(lay, 'r1');
        const [first, second, third] = [1, 2, 3].map((k) => at(lay, `c${(1 << 10) + k}`)) as [
          Point,
          Point,
          Point,
        ];
        expect(Math.abs(first.x - parent.x)).toBeLessThanOrEqual(1);
        expect(first.y).toBeLessThan(parent.y);
        expect(Math.sign(second.x - first.x) * Math.sign(third.x - first.x)).toBe(-1);
      });
    });

    describe('On a router at the side of the ring with one end device', () => {
      it("puts it in the first row (58 from its parent, within 1), clear of the router's label", () => {
        const m = scan([{ id: 1, leader: true }, { id: 2, kids: 1 }, { id: 3 }, { id: 4 }], {
          names: (d) => (d.id === 'r2' ? 'A router with a long name' : d.id),
        });
        const lay = run(m);
        const parent = at(lay, 'r2');
        const kid = device(m.devices, `c${(2 << 10) + 1}`);
        const label = lay.labels.r2;
        expect(label?.anchor).toBe('start');
        expect(Math.abs(dist(at(lay, kid.id), parent) - 58)).toBeLessThanOrEqual(1);
        expect(overlaps(nodeBox(kid, at(lay, kid.id)), label?.box as Box, CLEAR)).toBe(false);
      });
    });

    describe('On a router with 64 end devices', () => {
      // Wide names: 64 end devices with 18 plain characters fit in 11 rows.
      const [name, seed, opts] = NAMED[3] as [string, number, MeshOptions];
      const m = mesh(seed, opts);
      const lay = laidOut(name, m);
      it('places every one without an overlap, in more than 12 rows', () => {
        const router = m.devices.find((d) => d.parentId === null) as Device;
        const kids = m.devices.filter((d) => d.parentId === router.id && !d.thisBoard);
        expect(kids.length).toBe(64);
        const boxes = [...nodeBoxes(lay, m), ...labelBoxes(lay)].map(([, b]) => b);
        let hits = 0;
        for (let i = 0; i < boxes.length; i++) {
          for (let j = i + 1; j < boxes.length; j++) {
            if (overlaps(boxes[i] as Box, boxes[j] as Box, 0)) hits++;
          }
        }
        expect(hits).toBe(0);
        const rows = new Set(
          kids.map((k) => Math.round((dist(at(lay, k.id), at(lay, router.id)) - 58) / 40)),
        );
        expect(Math.max(...rows) + 1).toBeGreaterThan(12);
      });
    });

    describe('On 12 routers with end devices', () => {
      it('has a radius above 185', () => {
        const specs: RouterSpec[] = Array.from({ length: 12 }, (_, i) => ({
          id: i + 1,
          kids: 3,
          board: i === 0,
        }));
        const lay = run(scan(specs));
        expect(dist(at(lay, 'r2'), centreOf(lay))).toBeGreaterThan(185);
      });
    });

    describe('On fixture B (the board is an end device)', () => {
      const m = fromResult(B);
      const lay = run(m);
      const board = `c${0xa002}`;
      it("puts the board's parent at the top", () => {
        const top = at(lay, 'r40');
        expect(
          m.devices.filter((d) => d.parentId === null).every((d) => at(lay, d.id).y >= top.y),
        ).toBe(true);
      });
      it('puts the board 74 (within 1) from its parent towards the centre, its label to the right of it', () => {
        const p = at(lay, board);
        const parent = at(lay, 'r40');
        const c = centreOf(lay);
        expect(Math.abs(dist(p, parent) - 74)).toBeLessThanOrEqual(1);
        expect(Math.abs(dist(p, c) + dist(p, parent) - dist(parent, c))).toBeLessThanOrEqual(1);
        expect(lay.labels[board]?.anchor).toBe('start');
        expect(lay.labels[board]?.box.x0).toBeGreaterThan(p.x);
      });
      it('has an uplink from the board to the box and no spoke', () => {
        expect(lay.uplink).toEqual({ from: at(lay, board), to: centreOf(lay) });
        expect(lay.spokes).toEqual([]);
      });
    });

    describe('On the board as an end device whose label to the right would touch a router', () => {
      // 8 routers without links: router 2 sits where the board's label to the right would be (the review's case).
      const m = scan(
        Array.from({ length: 8 }, (_, i) => ({ id: i + 1, leader: i === 0 })),
        { boardChildOf: 1, names: (d) => (d.thisBoard ? 'This border router' : d.id) },
      );
      const lay = run(m);
      const board = device(m.devices, `c${(1 << 10) + 500}`);
      it("keeps the board's node 74 (within 1) from its parent towards the centre", () => {
        const p = at(lay, board.id);
        expect(Math.abs(dist(p, at(lay, 'r1')) - 74)).toBeLessThanOrEqual(1);
        expect(p.x).toBe(centreOf(lay).x);
      });
      it("puts the board's label clear of every node, label and the home box", () => {
        const label = lay.labels[board.id]?.box as Box;
        const others = [
          ...nodeBoxes(lay, m).filter(([id]) => id !== board.id),
          ...labelBoxes(lay).filter(([id]) => id !== board.id),
          ['home', homeBox(lay)] as [string, Box],
        ];
        expect(others.filter(([, b]) => overlaps(label, b, CLEAR)).map(([id]) => id)).toEqual([]);
      });
    });

    describe('On a scan without this board', () => {
      it('has no home box, no uplink and no spoke, and every link is straight', () => {
        const result = structuredClone(R);
        for (const r of result.routers ?? []) r.this_device = false;
        result.network = { ...result.network, this_rloc16: 0xfffe };
        const lay = run(fromResult(result));
        expect([lay.home, lay.centre, lay.uplink]).toEqual([null, null, null]);
        expect(lay.spokes).toEqual([]);
        expect(lay.links.length).toBeGreaterThan(0);
        expect(lay.links.every((l) => pathParts(l.path).kind === 'L' && !l.bent)).toBe(true);
      });
    });

    describe('On fixture TR', () => {
      const lay = run(fromResult(TR));
      it('has a spoke from router 9 and one from router 40, with the badges "TREL 22%" and "TREL 100%"', () => {
        expect(lay.spokes.map((s) => [s.router, s.badge.text])).toEqual([
          ['r9', 'TREL 22%'],
          ['r40', 'TREL 100%'],
        ]);
        for (const s of lay.spokes) {
          expect(s.from).toEqual(at(lay, s.router));
          expect(s.to).toEqual(centreOf(lay));
        }
      });
      it('marks only the spoke of router 9 low', () => {
        expect(lay.spokes.map((s) => s.low)).toEqual([true, false]);
      });
      it('has a radio link between routers 9 and 34 and none between 34 and 40', () => {
        const pairs = lay.links.map((l) => `${l.a}-${l.b}`);
        expect(pairs).toContain('r9-r34');
        expect(pairs).not.toContain('r34-r40');
      });
      it("puts each spoke's badge 0.6 of the way from the box to the router when nothing is there (M 4.6)", () => {
        const c = centreOf(lay);
        for (const s of lay.spokes) {
          const r = at(lay, s.router);
          expect(Math.abs(s.badge.x - (c.x + 0.6 * (r.x - c.x)))).toBeLessThanOrEqual(1);
          expect(Math.abs(s.badge.y - (c.y + 0.6 * (r.y - c.y)))).toBeLessThanOrEqual(1);
        }
      });
    });

    describe('On a spoke badge and a link badge that want the same place', () => {
      // Seven routers held in id order by a ring of strong links. Router 4 has a TREL-only link to the board, so its
      // spoke's badge wants 0.6 x 185 = 111 from the centre; the straight link 3-5 between its neighbours has its
      // middle 185 x cos(360 / 7) = 115 from the centre in the same direction.
      const ring = (id: number): [number, number][] => [
        [id === 1 ? 7 : id - 1, 3],
        [id === 7 ? 1 : id + 1, 3],
      ];
      const m = scan([
        { id: 1, board: true, links: [...ring(1), [4, 3, { ieee802154: null, trel: 200 }]] },
        { id: 2, links: ring(2) },
        { id: 3, links: [...ring(3), [5, 1]] },
        { id: 4, links: [...ring(4), [1, 3]] },
        { id: 5, links: [...ring(5), [3, 3]] },
        { id: 6, links: ring(6) },
        { id: 7, links: ring(7) },
      ]);
      const lay = run(m);
      it("gives it to the spoke's badge; the link's badge takes its next free spot", () => {
        const spoke = lay.spokes[0];
        if (!spoke) throw new Error('no spoke');
        const c = centreOf(lay);
        const r = at(lay, 'r4');
        expect(Math.abs(spoke.badge.x - (c.x + 0.6 * (r.x - c.x)))).toBeLessThanOrEqual(1);
        const link = lay.links.find((l) => l.a === 'r3' && l.b === 'r5');
        if (!link?.badge) throw new Error('no link badge');
        const first = pointAt(link.path, 0.5);
        expect(overlaps(link.badge.box, spoke.badge.box, 0)).toBe(false);
        expect(dist(link.badge, first)).toBeGreaterThan(1);
        expect(distToPath(link.path, link.badge)).toBeLessThanOrEqual(1);
      });
    });

    describe('On a badge with no free spot', () => {
      it('takes its first spot', () => {
        // 15 routers without end devices; 8 and 9 are border routers next to each other at the bottom, so every spot
        // of their link's badge touches one of them.
        const specs: RouterSpec[] = Array.from({ length: 15 }, (_, i) => ({
          id: i + 1,
          leader: i === 0,
          br: i === 7 || i === 8,
        }));
        (specs[7] as RouterSpec).links = [[9, 1]];
        (specs[8] as RouterSpec).links = [[8, 3]];
        const m = scan(specs);
        const lay = run(m);
        const link = lay.links.find((l) => l.a === 'r8' && l.b === 'r9');
        if (!link?.badge) throw new Error('no badge');
        expect(dist(link.badge, pointAt(link.path, 0.5))).toBeLessThanOrEqual(1);
        const r8 = nodeBox(device(m.devices, 'r8'), at(lay, 'r8'));
        const r9 = nodeBox(device(m.devices, 'r9'), at(lay, 'r9'));
        expect(overlaps(link.badge.box, r8, CLEAR) || overlaps(link.badge.box, r9, CLEAR)).toBe(
          true,
        );
      });
    });

    describe('On a link whose straight line passes closer than 115 to the centre', () => {
      it('is bent: one curve that does not cross the home box', () => {
        const lay = run(fromResult(R));
        const c = centreOf(lay);
        const near = lay.links.filter((l) => {
          const [a, b] = [at(lay, l.a), at(lay, l.b)];
          return middleDist(a, b, c) < 115;
        });
        expect(near.length).toBeGreaterThan(0);
        for (const l of near) {
          expect(l.bent).toBe(true);
          expect(pathParts(l.path).kind).toBe('Q');
          for (let i = 0; i <= 100; i++)
            expect(inside(pointAt(l.path, i / 100), homeBox(lay))).toBe(false);
        }
      });
    });

    describe('On two routers opposite each other (the line goes through the centre)', () => {
      it('bends to the left of the direction from the lower id to the higher, the same on every run', () => {
        for (const [top, bottom] of [
          [5, 9],
          [40, 5],
        ] as [number, number][]) {
          const m = scan([
            { id: top, board: true, links: [[bottom, 3]] },
            { id: bottom, links: [[top, 3]] },
          ]);
          const lay = run(m);
          const link = lay.links[0];
          if (!link) throw new Error('no link');
          const lo = at(lay, `r${Math.min(top, bottom)}`);
          const hi = at(lay, `r${Math.max(top, bottom)}`);
          const mid = pointAt(link.path, 0.5);
          const c = centreOf(lay);
          // Left of the heading (dx, dy) on screen, where y grows downwards, is (dy, -dx).
          const left = (hi.y - lo.y) * (mid.x - c.x) - (hi.x - lo.x) * (mid.y - c.y);
          expect(link.bent).toBe(true);
          expect(left).toBeGreaterThan(0);
          expect(run(m).links[0]?.path).toBe(link.path);
        }
      });
    });

    describe('On a link whose straight line stays 115 or more from the centre', () => {
      it('is straight', () => {
        const lay = run(fromResult(R));
        const c = centreOf(lay);
        const far = lay.links.filter((l) => middleDist(at(lay, l.a), at(lay, l.b), c) >= 115);
        expect(far.length).toBeGreaterThan(0);
        for (const l of far) {
          expect(l.bent).toBe(false);
          expect(pathParts(l.path).kind).toBe('L');
        }
      });
    });

    describe('On a link with equal sides, and on a stub link with one known side', () => {
      it('has no badge', () => {
        const lay = run(fromResult(R));
        expect(lay.links.find((l) => l.a === 'r9' && l.b === 'r34')?.badge).toBeNull();
        const stub = run(
          scan([
            { id: 1, board: true, links: [[2, 2]] },
            { id: 2, stub: true },
          ]),
        );
        expect(stub.links).toHaveLength(1);
        expect(stub.links[0]?.badge).toBeNull();
      });
    });

    describe('On a link with sides 1 and 3', () => {
      it('has the badge "1/3" on its path', () => {
        const lay = run(fromResult(R));
        const badge = badgeAt(lay, 'r9', 'r40');
        const link = lay.links.find((l) => l.a === 'r9' && l.b === 'r40');
        expect(badge.text).toBe('1/3');
        expect(distToPath(link?.path as string, badge)).toBeLessThanOrEqual(1);
      });
    });

    describe('On the labels', () => {
      it('a router at the right of the ring has its label to its right, one at the left to its left, one at the top above and one at the bottom below', () => {
        const lay = run(scan([{ id: 1, leader: true }, { id: 2 }, { id: 3 }, { id: 4 }]));
        const side = (id: string) => {
          const l = lay.labels[id];
          const p = at(lay, id);
          if (!l) throw new Error(`no label ${id}`);
          if (l.anchor === 'start' && l.box.x0 > p.x) return 'right';
          if (l.anchor === 'end' && l.box.x1 < p.x) return 'left';
          if (l.anchor === 'middle' && l.box.y1 < p.y) return 'above';
          if (l.anchor === 'middle' && l.box.y0 > p.y) return 'below';
          return 'on';
        };
        expect(['r1', 'r2', 'r3', 'r4'].map(side)).toEqual(['above', 'right', 'below', 'left']);
      });
      it('a stub has two lines, the second "didn\'t answer", and a box two lines high', () => {
        const label = run(fromResult(R)).labels.r55;
        expect(label?.lines).toHaveLength(2);
        expect(label?.lines[1]).toBe("didn't answer");
        expect((label?.box.y1 ?? 0) - (label?.box.y0 ?? 0)).toBe(2 * LABEL_H);
      });
      it("a label's box is the units of its cut text (textUnits) times 7 (router) or 6.5 (end device) wide", () => {
        for (const wide of [false, true]) {
          const m = mesh(42, { ...BASE, routers: 6, maxChildren: 3, nameChars: 24, wide });
          const lay = run(m);
          for (const d of m.devices) {
            if (d.kind === 'stub') continue;
            const box = lay.labels[d.id]?.box as Box;
            const charW = d.parentId === null ? CHAR_W_ROUTER : CHAR_W_CHILD;
            expect(box.x1 - box.x0).toBeCloseTo(
              textUnits(mapLabel(m.labels[d.id] as string)) * charW,
            );
          }
        }
      });
    });

    describe('On every fixture (R, B, M, SH, TR)', () => {
      it('no badge overlaps a router, another badge or the home box', () => {
        const out: string[] = [];
        for (const [name, m] of FIXTURES) {
          const lay = laidOut(name, m);
          const badges = [
            ...lay.spokes.map((s) => s.badge),
            ...lay.links.flatMap((l) => (l.badge ? [l.badge] : [])),
          ];
          const routers = m.devices
            .filter((d) => d.parentId === null)
            .map((d) => nodeBox(d, at(lay, d.id)));
          badges.forEach((b, i) => {
            if (routers.some((r) => overlaps(b.box, r, 0)))
              out.push(`${name}: ${b.text} on a router`);
            if (lay.home && overlaps(b.box, homeBox(lay), 0))
              out.push(`${name}: ${b.text} on the box`);
            for (const o of badges.slice(i + 1)) {
              if (overlaps(b.box, o.box, 0)) out.push(`${name}: ${b.text} on ${o.text}`);
            }
          });
        }
        expect(out).toEqual([]);
      });
    });

    describe('On every fixture and on the generated meshes', () => {
      it('no node box overlaps another node box', () => {
        const out = everyMesh((lay, m) => {
          const boxes = nodeBoxes(lay, m);
          const f: string[] = [];
          for (let i = 0; i < boxes.length; i++) {
            for (let j = i + 1; j < boxes.length; j++) {
              const [a, b] = [boxes[i], boxes[j]] as [[string, Box], [string, Box]];
              if (overlaps(a[1], b[1], 0)) f.push(`node ${a[0]} on node ${b[0]}`);
            }
          }
          return f;
        });
        expect(out).toEqual([]);
      });
      it('no label box overlaps a node box or another label box', () => {
        const out = everyMesh((lay, m) => {
          const labels = labelBoxes(lay);
          const nodes = nodeBoxes(lay, m);
          const f: string[] = [];
          for (let i = 0; i < labels.length; i++) {
            const [id, box] = labels[i] as [string, Box];
            for (const [n, nb] of nodes)
              if (overlaps(box, nb, 0)) f.push(`label ${id} on node ${n}`);
            for (const [o, ob] of labels.slice(i + 1)) {
              if (overlaps(box, ob, 0)) f.push(`label ${id} on label ${o}`);
            }
          }
          return f;
        });
        expect(out).toEqual([]);
      });
      it('no node or label overlaps the home box', () => {
        const out = everyMesh((lay, m) => {
          if (!lay.home) return [];
          const home = homeBox(lay);
          return [...nodeBoxes(lay, m), ...labelBoxes(lay)]
            .filter(([, b]) => overlaps(b, home, 0))
            .map(([id]) => `${id} on the box`);
        });
        expect(out).toEqual([]);
      });
      it('every end device but the board is farther from the centre than its parent', () => {
        const out = everyMesh((lay, m) => {
          const c = ringCentre(lay, m.devices);
          return m.devices
            .filter((d) => d.parentId !== null && !d.thisBoard)
            .filter((d) => dist(at(lay, d.id), c) <= dist(at(lay, d.parentId as string), c))
            .map((d) => `${d.id} not outside ${d.parentId}`);
        });
        expect(out).toEqual([]);
      });
      it('everything lies inside the canvas, 16 from its edges, and the canvas is at least 320 x 200', () => {
        const out = everyMesh((lay, m) => {
          const f: string[] = [];
          if (lay.width < MIN_WIDTH || lay.height < MIN_HEIGHT)
            f.push(`canvas ${lay.width} x ${lay.height}`);
          const boxes: [string, Box][] = [
            ...nodeBoxes(lay, m),
            ...labelBoxes(lay).map(([id, b]): [string, Box] => [`label ${id}`, b]),
            ...lay.spokes.map((s): [string, Box] => [`spoke badge ${s.router}`, s.badge.box]),
            ...lay.links.flatMap((l): [string, Box][] =>
              l.badge ? [[`badge ${l.a}-${l.b}`, l.badge.box]] : [],
            ),
          ];
          if (lay.home) boxes.push(['home', homeBox(lay)]);
          for (const [id, b] of boxes) {
            if (
              b.x0 < MARGIN ||
              b.y0 < MARGIN ||
              b.x1 > lay.width - MARGIN ||
              b.y1 > lay.height - MARGIN
            ) {
              f.push(`${id} outside`);
            }
          }
          return f;
        });
        expect(out).toEqual([]);
      });
      it('every position is a whole number', () => {
        const out = everyMesh((lay) => {
          const pts: [string, Point][] = [
            ...Object.entries(lay.nodes),
            ...Object.entries(lay.labels).map(([id, l]): [string, Point] => [`label ${id}`, l]),
            ...lay.spokes.flatMap((s): [string, Point][] => [
              [`spoke ${s.router}`, s.from],
              [`spoke ${s.router} to`, s.to],
              [`spoke badge ${s.router}`, s.badge],
            ]),
            ...lay.links.flatMap((l): [string, Point][] =>
              l.badge ? [[`badge ${l.a}-${l.b}`, l.badge]] : [],
            ),
          ];
          if (lay.centre) pts.push(['centre', lay.centre]);
          if (lay.home) pts.push(['home', lay.home]);
          if (lay.uplink) pts.push(['uplink', lay.uplink.from]);
          const f = pts
            .filter(([, p]) => !Number.isInteger(p.x) || !Number.isInteger(p.y))
            .map(([id]) => id);
          if (!Number.isInteger(lay.width) || !Number.isInteger(lay.height)) f.push('canvas');
          return f;
        });
        expect(out).toEqual([]);
      });
    });

    describe('On the same input twice', () => {
      it('gives deep-equal output', () => {
        for (const [, m] of [...FIXTURES, ...GENERATED.slice(0, 3)]) expect(run(m)).toEqual(run(m));
      });
    });
  });

  describe('the source file', () => {
    describe('On the text of layout.ts', () => {
      it('holds no "Math.random", no "Date" and no "performance"', () => {
        const text = readFileSync(resolve(process.cwd(), 'src/pages/topology/layout.ts'), 'utf8');
        expect(text).not.toContain('Math.random');
        expect(text).not.toContain('Date');
        expect(text).not.toContain('performance');
      });
    });
  });
});
