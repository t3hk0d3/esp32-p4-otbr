// The Topology map's decisions (M 4.7, M 4.9, decision 10, B 2.4): which device is lit and what that lights, a node's
// accessible name, how far the map scales down, and the legend. Pure.

import type { MapLayout } from './layout';
import { type Device, neighbourhood, typeText } from './model';
import { type Model, nameOf } from './names';

export const MAP_HINT = 'Click a device to open its details.';

/** The map scales down to this share of its own width; below it the card scrolls sideways (M 4.7). */
const MIN_SCALE = 0.7;

/** The device whose neighbourhood is lit: a mouse over a node wins over keyboard focus, focus over the kept device. */
export function litId(
  hover: string | null,
  focused: string | null,
  kept: string | null,
): string | null {
  return hover ?? focused ?? kept;
}

/** `all`: nothing is dimmed. Else `nodes` is the lit neighbourhood of `device`; `board` is this board's id. */
export type LitView = {
  all: boolean;
  nodes: Set<string>;
  device: string | null;
  board: string | null;
};

/** Nothing dimmed. */
export const ALL_LIT: LitView = { all: true, nodes: new Set(), device: null, board: null };

/** What the device `id` lights (M 4.9); everything for null or an id the model does not have. */
export function litView(id: string | null, model: Model): LitView {
  if (id === null || !model.byId.has(id)) return ALL_LIT;
  return {
    all: false,
    nodes: neighbourhood(id, model.devices, model.links),
    device: id,
    board: model.devices.find((d) => d.thisBoard)?.id ?? null,
  };
}

export function nodeLit(v: LitView, id: string): boolean {
  return v.all || v.nodes.has(id);
}

/** A radio link is lit only when the lit device is one of its ends. */
export function linkLit(v: LitView, a: string, b: string): boolean {
  return v.all || v.device === a || v.device === b;
}

/** A parent line is lit when the lit device is the child or the parent. */
export function parentLit(v: LitView, child: string, parent: string): boolean {
  return v.all || v.device === child || v.device === parent;
}

/** A TREL spoke is part of the link between the board and its router. */
export function spokeLit(v: LitView, router: string): boolean {
  return v.all || v.device === router || (v.board !== null && v.device === v.board);
}

/** The home box and the uplink follow the board. */
export function homeLit(v: LitView): boolean {
  return v.all || (v.board !== null && v.device === v.board);
}

/** A node's accessible name: `<name>, <type>`. */
export function nodeAria(model: Model, d: Device): string {
  return `${nameOf(model, d)}, ${typeText(d)}`;
}

/** The map draws at most at its own width and scales down to 70 % of it (M 4.7). */
export function mapFit(width: number): { minWidth: number; maxWidth: number } {
  return { minWidth: Math.round(width * MIN_SCALE), maxWidth: width };
}

export type LegendItem = { id: string; text: string };

const LEGEND: LegendItem[] = [
  { id: 'board', text: 'This border router' },
  { id: 'router', text: 'Router' },
  { id: 'leader', text: 'Leader' },
  { id: 'otherBr', text: 'Other border router' },
  { id: 'stub', text: "Didn't answer" },
  { id: 'end', text: 'End device' },
  { id: 'sleepy', text: 'Sleepy' },
  { id: 'lq', text: 'Link quality (LQI)' },
  { id: 'lq3', text: '3' },
  { id: 'lq2', text: '2' },
  { id: 'lq1', text: '1' },
  { id: 'differ', text: '= in / out differ' },
  { id: 'parent', text: 'Parent' },
];

const TREL_ITEM: LegendItem = { id: 'trel', text: 'TREL (tunnel over Ethernet)' };

/** The legend of B 2.4 in its order; the TREL entry only when the map draws a spoke. */
export function legendItems(l: MapLayout): LegendItem[] {
  return l.spokes.length > 0 ? [...LEGEND, TREL_ITEM] : [...LEGEND];
}
