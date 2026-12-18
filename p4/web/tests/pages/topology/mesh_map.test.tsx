import { act, fireEvent, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TopologyResult } from '../../../src/api/types';
import { layout } from '../../../src/pages/topology/layout';
import { mapFit, nodeAria } from '../../../src/pages/topology/map_logic';
import { nameOf } from '../../../src/pages/topology/names';
import {
  clearKept,
  closeDevice,
  load,
  mapLayout,
  model,
  openDevice,
  topologyState,
} from '../../../src/pages/topology/topology_state';
import { B, R, routers, SRP, TR } from './fixtures';
import {
  advance,
  type FakeBoard,
  openTopology,
  scan,
  startHarness,
  stopHarness,
  storageWith,
} from './harness';
import { BOLD_TXT, svc } from './srp_fixtures';

// The layout is counted, not replaced: hover, focus and selection must not run it again.
vi.mock('../../../src/pages/topology/layout', async (actual) => {
  const mod = await actual<typeof import('../../../src/pages/topology/layout')>();
  return { ...mod, layout: vi.fn(mod.layout) };
});

const s = topologyState;
let board: FakeBoard;

/** R with a leader (router 9) that is another border router. */
const LEADER_BR: TopologyResult = (() => {
  const list = routers();
  (list[0] as { border_router: boolean }).border_router = true;
  return { ...R, routers: list };
})();

/** R with an ESPHome host whose friendly name is markup, on the child 0x8801. */
const MARKUP: TopologyResult = {
  ...R,
  srp_hosts: [
    ...SRP,
    {
      name: 'esp-hi',
      addresses: ['2001:db8:4a2:1::8801'],
      services: [svc('esp-hi', '_esphomelib._tcp', 6053, 1, BOLD_TXT)],
    },
  ],
};

/** Opens the page with `result` saved, shows it, and returns the map. */
async function showMap(result: TopologyResult): Promise<SVGSVGElement> {
  storageWith(result);
  await openTopology();
  fireEvent.click(screen.getByRole('button', { name: 'Show last result' }));
  await advance();
  return map();
}

const map = () => screen.getByRole('group', { name: 'Network map' }) as unknown as SVGSVGElement;
const cls = (el: Element | null | undefined) => el?.getAttribute('class') ?? '';
const node = (id: string) => {
  const el = map().querySelector(`[data-id="${id}"]`);
  if (!el) throw new Error(`no node ${id}`);
  return el as SVGGElement;
};
const nodes = () => [...map().querySelectorAll('[data-id]')] as SVGGElement[];
const dimmed = () =>
  nodes()
    .filter((n) => cls(n).includes('dimmed'))
    .map((n) => n.getAttribute('data-id'))
    .sort();
const lit = () =>
  nodes()
    .filter((n) => !cls(n).includes('dimmed'))
    .map((n) => n.getAttribute('data-id'))
    .sort();
const ringed = () =>
  nodes()
    .filter((n) => n.querySelector('[data-ring]'))
    .map((n) => n.getAttribute('data-id'));
const layer = (name: string) => map().querySelector(`[data-layer="${name}"]`) as SVGGElement;
const link = (a: string, b: string) => map().querySelector(`[data-link="${a}|${b}"]`);
/** Runs a state action inside act, so the map renders what it changed. */
const run = (action: () => void) => act(action);
const tab = () => fireEvent.keyDown(document.body, { key: 'Tab' });
const focus = (el: SVGGElement) => act(() => el.focus());
const blur = (el: SVGGElement) => act(() => el.blur());

/** The neighbourhood of 0x5c00 (r23) in R: it, routers 9 and 34, its children 0x5c01 and 0x5c02. */
const NEAR_23 = ['c23553', 'c23554', 'r23', 'r34', 'r9'];

beforeEach(() => {
  board = startHarness();
  vi.mocked(layout).mockClear();
});
afterEach(() => {
  stopHarness();
});

describe('MeshMap', () => {
  describe('On fixture R', () => {
    it('draws 13 nodes, each with tabindex 0, role button, its aria-label and a <title> with its full name', async () => {
      await showMap(R);
      const m = model.value;
      expect(nodes()).toHaveLength(13);
      for (const d of m?.devices ?? []) {
        const n = node(d.id);
        expect(n.getAttribute('tabindex')).toBe('0');
        expect(n.getAttribute('role')).toBe('button');
        expect(n.getAttribute('aria-label')).toBe(nodeAria(m as NonNullable<typeof m>, d));
        expect(n.querySelector('title')?.textContent).toBe(nameOf(m as NonNullable<typeof m>, d));
      }
    });

    it("has the layout's size as viewBox and the widths of mapFit as limits", async () => {
      const svg = await showMap(R);
      const l = mapLayout.value;
      const fit = mapFit(l?.width ?? 0);
      expect(svg.getAttribute('viewBox')).toBe(`0 0 ${l?.width} ${l?.height}`);
      expect(svg.style.minWidth).toBe(`${fit.minWidth}px`);
      expect(svg.style.maxWidth).toBe(`${fit.maxWidth}px`);
    });

    it('draws, bottom to top: parent lines, radio links, the uplink and spokes, the home box, badges, nodes', async () => {
      const svg = await showMap(R);
      const order = [...svg.children].map((c) => c.getAttribute('data-layer'));
      expect(order).toEqual(['parents', 'links', 'spokes', 'home', 'badges', 'nodes']);
      expect(layer('parents').querySelectorAll('line')).toHaveLength(7);
      expect(layer('links').querySelectorAll('path')).toHaveLength(
        mapLayout.value?.links.length ?? -1,
      );
      expect(layer('spokes').querySelector('[data-uplink]')).toBeTruthy();
    });

    it('draws the board as a square with "BR", the leader with a second ring, another border router with a ring of the board\'s colour class, a stub in the muted class with the second label line "didn\'t answer", a sleepy end device with a dashed edge', async () => {
      await showMap(R);
      const br = node('r34');
      expect(br.querySelector('rect')?.getAttribute('width')).toBe('40');
      expect(br.querySelector('[data-br]')?.textContent).toBe('BR');
      expect([...node('r9').querySelectorAll('circle')].map((c) => c.getAttribute('r'))).toEqual([
        '16',
        '21',
      ]);
      const rings = [...node('r53').querySelectorAll('circle')];
      expect(rings.map((c) => c.getAttribute('r'))).toEqual(['16', '21']);
      expect(cls(rings[1])).toContain('boardRing');
      expect(cls(node('r9').querySelectorAll('circle')[1])).not.toContain('boardRing');
      expect(cls(node('r55').querySelector('circle'))).toContain('muted');
      const stubLines = [...node('r55').querySelectorAll('[data-label] tspan')].map(
        (t) => t.textContent,
      );
      expect(stubLines).toEqual(['Unknown 0xdc00', "didn't answer"]);
      expect(node('c9217').querySelector('circle')?.getAttribute('stroke-dasharray')).toBe('3 2');
      expect(node('c34817').querySelector('circle')?.getAttribute('stroke-dasharray')).toBeNull();
    });

    it('writes "Home network" and "Ethernet" in the home box', async () => {
      await showMap(R);
      const lines = [...layer('home').querySelectorAll('tspan')].map((t) => t.textContent);
      expect(lines).toEqual(['Home network', 'Ethernet']);
      expect(layer('home').querySelectorAll('rect')).toHaveLength(1);
    });

    it('draws the uplink dashed, and every label with the outline class', async () => {
      await showMap(R);
      expect(
        layer('spokes').querySelector('[data-uplink]')?.getAttribute('stroke-dasharray'),
      ).toBeTruthy();
      const labels = [...map().querySelectorAll('[data-label]')];
      expect(labels).toHaveLength(13);
      for (const l of labels) expect(cls(l)).toContain('outline');
    });

    it("puts each label's text at its PlacedLabel x and y with the text-anchor of its anchor", async () => {
      await showMap(R);
      const placed = mapLayout.value?.labels ?? {};
      for (const [id, p] of Object.entries(placed)) {
        const text = node(id).querySelector('[data-label]');
        expect(text?.getAttribute('x')).toBe(String(p.x));
        expect(text?.getAttribute('y')).toBe(String(p.y));
        expect(text?.getAttribute('text-anchor')).toBe(p.anchor);
      }
    });
  });

  describe('On a leader that is another border router', () => {
    it('draws three shapes: r 16, a ring r 21, a ring r 26', async () => {
      await showMap(LEADER_BR);
      const circles = [...node('r9').querySelectorAll('circle')];
      expect(circles.map((c) => c.getAttribute('r'))).toEqual(['16', '21', '26']);
      expect(cls(circles[2])).toContain('boardRing');
    });
  });

  describe('On the board as an end device (fixture B)', () => {
    it('draws it as a small square without text', async () => {
      await showMap(B);
      const n = node('c40962');
      expect(n.querySelector('rect')?.getAttribute('width')).toBe('18');
      expect(n.querySelector('[data-br]')).toBeNull();
    });
  });

  describe('On link qualities 3, 2, 1 and 0', () => {
    it('draws a thick line with tone ok, a thin one with tone warn, dashed ones with tone fault and muted', async () => {
      await showMap(R);
      const look = (a: string, b: string) => {
        const l = link(a, b);
        return [
          l?.getAttribute('stroke-width'),
          l?.getAttribute('data-tone'),
          l?.getAttribute('stroke-dasharray'),
        ];
      };
      expect(look('r9', 'r34')).toEqual(['3', 'ok', null]);
      expect(look('r9', 'r23')).toEqual(['2', 'warn', null]);
      expect(look('r9', 'r40')).toEqual(['2', 'fault', '6 4']);
      expect(look('r23', 'r34')).toEqual(['2', 'muted', '6 4']);
    });
  });

  describe('On the badges of R', () => {
    it('shows only "1/3" and "3/0"', async () => {
      await showMap(R);
      const texts = [...layer('badges').querySelectorAll('text')].map((t) => t.textContent).sort();
      expect(texts).toEqual(['1/3', '3/0']);
    });
  });

  describe('On fixture TR', () => {
    it('draws two dashed spokes with the badges "TREL 22%" and "TREL 100%"', async () => {
      await showMap(TR);
      const spokes = [...layer('spokes').querySelectorAll('[data-spoke]')];
      expect(spokes.map((l) => l.getAttribute('data-spoke')).sort()).toEqual(['r40', 'r9']);
      for (const l of spokes) expect(l.getAttribute('stroke-dasharray')).toBeTruthy();
      const badges = [...layer('badges').querySelectorAll('[data-trel]')].map((t) => t.textContent);
      expect(badges.sort()).toEqual(['TREL 100%', 'TREL 22%']);
    });

    it('gives only the figure of "TREL 22%" the fault tone', async () => {
      await showMap(TR);
      const faults = [...layer('badges').querySelectorAll('[data-trel] [data-tone="fault"]')].map(
        (t) => t.textContent,
      );
      expect(faults).toEqual(['22%']);
    });

    it('draws no radio line between routers 34 and 40, and keeps the one between 9 and 34', async () => {
      await showMap(TR);
      expect(link('r34', 'r40')).toBeNull();
      expect(link('r9', 'r34')).toBeTruthy();
    });

    it('shows the TREL legend entry; fixture R does not', async () => {
      await showMap(TR);
      expect(screen.queryByText('TREL (tunnel over Ethernet)')).toBeTruthy();
      stopHarness();
      board = startHarness();
      await showMap(R);
      expect(screen.queryByText('TREL (tunnel over Ethernet)')).toBeNull();
    });
  });

  describe('On a click on a node, and on Enter or Space on a focused node', () => {
    it("opens the dialog for it; the key's default action is prevented", async () => {
      await showMap(R);
      fireEvent.click(node('r23'));
      expect([s.selected.value, s.dialogOpen.value]).toEqual(['r23', true]);
      await run(closeDevice);
      expect(fireEvent.keyDown(node('r40'), { key: 'Enter' })).toBe(false);
      expect([s.selected.value, s.dialogOpen.value]).toEqual(['r40', true]);
      await run(closeDevice);
      expect(fireEvent.keyDown(node('r9'), { key: ' ' })).toBe(false);
      expect([s.selected.value, s.dialogOpen.value]).toEqual(['r9', true]);
    });
  });

  describe('On another key on a focused node', () => {
    it('does nothing', async () => {
      await showMap(R);
      expect(fireEvent.keyDown(node('r23'), { key: 'a' })).toBe(true);
      expect([s.selected.value, s.dialogOpen.value]).toEqual([null, false]);
    });
  });

  describe('On a mouse pointer over a node', () => {
    it('dims everything outside its neighbourhood; leaving undims it', async () => {
      await showMap(R);
      fireEvent.pointerEnter(node('r23'), { pointerType: 'mouse' });
      await advance();
      expect(lit()).toEqual(NEAR_23);
      fireEvent.pointerLeave(node('r23'), { pointerType: 'mouse' });
      await advance();
      expect(dimmed()).toEqual([]);
    });
  });

  describe('On a touch pointer entering a node (a tap)', () => {
    it('changes no lighting, and nothing stays lit by hover afterwards', async () => {
      await showMap(R);
      fireEvent.pointerEnter(node('r23'), { pointerType: 'touch' });
      await advance();
      expect(dimmed()).toEqual([]);
      fireEvent.pointerEnter(node('r40'), { pointerType: 'pen' });
      await advance();
      expect(dimmed()).toEqual([]);
      expect(s.hover.value).toBeNull();
    });
  });

  describe('On focus that arrives on a node by Tab', () => {
    it('dims everything outside its neighbourhood; blur undims it', async () => {
      await showMap(R);
      tab();
      await focus(node('r23'));
      expect(lit()).toEqual(NEAR_23);
      await blur(node('r23'));
      expect(dimmed()).toEqual([]);
    });
  });

  describe('On focus that arrives without a Tab press before it (a click, or focus set by script)', () => {
    it('changes no lighting', async () => {
      await showMap(R);
      tab();
      fireEvent.pointerDown(node('r23'), { pointerType: 'mouse' });
      await focus(node('r23'));
      expect(dimmed()).toEqual([]);
      await blur(node('r23'));
      fireEvent.keyDown(document.body, { key: 'Shift' });
      await focus(node('r40'));
      expect(dimmed()).toEqual([]);
    });
  });

  describe('On the dialog open for 0x5c00', () => {
    it("lights it, its two link neighbours and its two children; dims routers 40 and 53 and another router's child", async () => {
      await showMap(R);
      await run(() => openDevice('r23'));
      expect(lit()).toEqual(NEAR_23);
      expect(dimmed()).toEqual(expect.arrayContaining(['r40', 'r53', 'c9217']));
    });

    it('shows the selection ring on it only', async () => {
      await showMap(R);
      await run(() => openDevice('r23'));
      expect(ringed()).toEqual(['r23']);
    });
  });

  describe('On the dialog switching to another device', () => {
    it('moves the dimming and the ring to it', async () => {
      await showMap(R);
      await run(() => openDevice('r23'));
      await run(() => openDevice('r9'));
      expect(ringed()).toEqual(['r9']);
      expect(lit()).toEqual(['c9217', 'r23', 'r34', 'r40', 'r9']);
    });
  });

  describe('On the dialog closing with Esc, focus going back to the node that opened it', () => {
    it('keeps the device it showed lit and ringed', async () => {
      await showMap(R);
      tab();
      await focus(node('r23'));
      fireEvent.keyDown(node('r23'), { key: 'Enter' });
      await blur(node('r23'));
      fireEvent.keyDown(document.body, { key: 'Escape' });
      await run(closeDevice);
      await focus(node('r23'));
      expect(lit()).toEqual(NEAR_23);
      expect(ringed()).toEqual(['r23']);
    });
  });

  describe('On the dialog closing after a switch to another device, focus going back to the first node', () => {
    it('lights the device the dialog showed last, not the node that has focus', async () => {
      await showMap(R);
      tab();
      await focus(node('r23'));
      fireEvent.keyDown(node('r23'), { key: 'Enter' });
      await blur(node('r23'));
      await run(() => openDevice('r9'));
      fireEvent.keyDown(document.body, { key: 'Escape' });
      await run(closeDevice);
      await focus(node('r23'));
      expect(lit()).toEqual(['c9217', 'r23', 'r34', 'r40', 'r9']);
      expect(ringed()).toEqual(['r9']);
    });
  });

  describe('On Tab to a node, then Tab to another node', () => {
    it("lights the second node's neighbourhood", async () => {
      await showMap(R);
      tab();
      await focus(node('r23'));
      tab();
      await blur(node('r23'));
      await focus(node('r53'));
      expect(lit()).toEqual(['r53']);
    });
  });

  describe('On Esc with no dialog open, and on a click on the empty map, while the node that opened the dialog still has focus', () => {
    it('dims nothing; the ring stays', async () => {
      await showMap(R);
      fireEvent.pointerDown(node('r23'), { pointerType: 'mouse' });
      fireEvent.click(node('r23'));
      await run(closeDevice);
      await focus(node('r23'));
      expect(lit()).toEqual(NEAR_23);
      fireEvent.keyDown(node('r23'), { key: 'Escape' });
      await advance();
      expect(dimmed()).toEqual([]);
      expect(ringed()).toEqual(['r23']);

      await run(() => openDevice('r40'));
      await run(closeDevice);
      await focus(node('r40'));
      fireEvent.click(map());
      await advance();
      expect(dimmed()).toEqual([]);
      expect(ringed()).toEqual(['r40']);
    });
  });

  describe('On the pointer over a node while a device is kept', () => {
    it("lights the hovered node's neighbourhood, and the kept one again after leaving", async () => {
      await showMap(R);
      await run(() => openDevice('r23'));
      await run(closeDevice);
      fireEvent.pointerEnter(node('r53'), { pointerType: 'mouse' });
      await advance();
      expect(lit()).toEqual(['r53']);
      fireEvent.pointerLeave(node('r53'), { pointerType: 'mouse' });
      await advance();
      expect(lit()).toEqual(NEAR_23);
    });
  });

  describe('On hover, focus and selection changes', () => {
    it('layout() is not called again', async () => {
      await showMap(R);
      expect(layout).toHaveBeenCalledTimes(1);
      vi.mocked(layout).mockClear();
      fireEvent.pointerEnter(node('r23'), { pointerType: 'mouse' });
      fireEvent.pointerLeave(node('r23'), { pointerType: 'mouse' });
      tab();
      await focus(node('r40'));
      await blur(node('r40'));
      await run(() => openDevice('r9'));
      await run(() => openDevice('r53'));
      await run(closeDevice);
      await run(clearKept);
      await advance();
      expect(layout).not.toHaveBeenCalled();
    });
  });

  describe('On a host named <b>"x"</b> and a friendly name <b>Hi</b>', () => {
    it('shows them as text in the label, the <title> and the aria-label; the svg holds no <b> element', async () => {
      const svg = await showMap(MARKUP);
      for (const [id, name] of [
        ['c34818', '<b>"x"</b>'],
        ['c34817', '<b>Hi</b>'],
      ] as const) {
        const n = node(id);
        expect(n.querySelector('[data-label]')?.textContent).toBe(name);
        expect(n.querySelector('title')?.textContent).toBe(name);
        expect(n.getAttribute('aria-label')).toBe(
          `${name}, ${id === 'c34818' ? 'Sleepy end device' : 'End device'}`,
        );
      }
      expect(svg.querySelector('b')).toBeNull();
    });
  });

  describe('On a new result while a device is selected', () => {
    it('keeps the ring when the device still exists', async () => {
      await showMap(R);
      await run(() => openDevice('r23'));
      await run(closeDevice);
      board.queue('POST /device/topology', scan({ state: 'done', age_s: 0, result: R }));
      await act(() => load());
      await advance();
      expect(s.shown.value?.live).toBe(true);
      expect(ringed()).toEqual(['r23']);
    });
  });
});
