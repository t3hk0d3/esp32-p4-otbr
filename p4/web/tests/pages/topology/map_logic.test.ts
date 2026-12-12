import { describe, expect, it } from 'vitest';
import type { TopologyResult } from '../../../src/api/types';
import { layout, type MapLayout } from '../../../src/pages/topology/layout';
import {
  homeLit,
  legendItems,
  linkLit,
  litId,
  litView,
  mapFit,
  nodeAria,
  nodeLit,
  parentLit,
  spokeLit,
} from '../../../src/pages/topology/map_logic';
import { buildModel, type Model, mapLabels } from '../../../src/pages/topology/names';
import { R, TR } from './fixtures';

function modelOf(result: TopologyResult, boardName: string | null = null): Model {
  const m = buildModel(result, {}, boardName);
  if (!m) throw new Error('fixture is no model');
  return m;
}

function layoutOf(result: TopologyResult): MapLayout {
  const m = modelOf(result);
  return layout(m.devices, m.links, mapLabels(m));
}

const device = (m: Model, id: string) => {
  const d = m.byId.get(id);
  if (!d) throw new Error(`no device ${id}`);
  return d;
};

const LEGEND_WITHOUT_TREL = [
  'This border router',
  'Router',
  'Leader',
  'Other border router',
  "Didn't answer",
  'End device',
  'Sleepy',
  'Link quality (LQI)',
  '3',
  '2',
  '1',
  '= in / out differ',
  'Parent',
];

describe('map_logic', () => {
  describe('litId', () => {
    describe('On a hovered node', () => {
      it('is it, whatever has focus or is kept', () => {
        expect(litId('r9', 'r23', 'r34')).toBe('r9');
        expect(litId('r9', null, null)).toBe('r9');
      });
    });

    describe('On no hover and a focused node', () => {
      it('is the focused one', () => {
        expect(litId(null, 'r23', 'r34')).toBe('r23');
      });
    });

    describe('On neither', () => {
      it('is the kept one, or null', () => {
        expect(litId(null, null, 'r34')).toBe('r34');
        expect(litId(null, null, null)).toBeNull();
      });
    });
  });

  describe('litView', () => {
    describe('On null', () => {
      it('lights everything', () => {
        const m = modelOf(R);
        const v = litView(null, m);
        expect(v.all).toBe(true);
        expect(m.devices.every((d) => nodeLit(v, d.id))).toBe(true);
        expect(linkLit(v, 'r9', 'r34')).toBe(true);
        expect(parentLit(v, 'c9217', 'r9')).toBe(true);
        expect(spokeLit(v, 'r9')).toBe(true);
        expect(homeLit(v)).toBe(true);
      });
    });

    describe('On router 23 of R', () => {
      const m = modelOf(R);
      const v = litView('r23', m);

      it('lights it, its two link neighbours and its two children; no other node', () => {
        const lit = m.devices.filter((d) => nodeLit(v, d.id)).map((d) => d.id);
        expect(lit.sort()).toEqual(['c23553', 'c23554', 'r23', 'r34', 'r9']);
      });

      it('lights a link only when 23 is one of its ends', () => {
        expect(linkLit(v, 'r9', 'r23')).toBe(true);
        expect(linkLit(v, 'r23', 'r34')).toBe(true);
        expect(linkLit(v, 'r9', 'r34')).toBe(false);
        expect(linkLit(v, 'r9', 'r40')).toBe(false);
      });

      it('lights the parent lines of its children', () => {
        expect(parentLit(v, 'c23553', 'r23')).toBe(true);
        expect(parentLit(v, 'c23554', 'r23')).toBe(true);
        expect(parentLit(v, 'c9217', 'r9')).toBe(false);
      });

      it('dims the home box and the uplink', () => {
        expect(homeLit(v)).toBe(false);
      });
    });

    describe('On the board', () => {
      it('lights the home box, the uplink and every spoke', () => {
        const v = litView('r34', modelOf(TR));
        expect(homeLit(v)).toBe(true);
        expect(spokeLit(v, 'r9')).toBe(true);
        expect(spokeLit(v, 'r40')).toBe(true);
      });
    });

    describe('On a router that has a spoke', () => {
      it("lights its spoke; another router's spoke is dim", () => {
        const v = litView('r9', modelOf(TR));
        expect(spokeLit(v, 'r9')).toBe(true);
        expect(spokeLit(v, 'r40')).toBe(false);
      });
    });

    describe('On an end device', () => {
      it('lights it, its parent and the line between them', () => {
        const m = modelOf(R);
        const v = litView('c9217', m);
        const lit = m.devices.filter((d) => nodeLit(v, d.id)).map((d) => d.id);
        expect(lit.sort()).toEqual(['c9217', 'r9']);
        expect(parentLit(v, 'c9217', 'r9')).toBe(true);
      });
    });
  });

  describe('nodeAria', () => {
    describe('On the leader of R, the board, the board named "otbr-attic", another border router', () => {
      it('is "Unknown 0x2400, Router", "This border router, Border router", "otbr-attic, Border router", and a text that ends ", Border router"', () => {
        const m = modelOf(R);
        const named = modelOf(R, 'otbr-attic');
        expect(nodeAria(m, device(m, 'r9'))).toBe('Unknown 0x2400, Router');
        expect(nodeAria(m, device(m, 'r34'))).toBe('This border router, Border router');
        expect(nodeAria(named, device(named, 'r34'))).toBe('otbr-attic, Border router');
        expect(nodeAria(m, device(m, 'r53'))).toMatch(/, Border router$/);
      });
    });
  });

  describe('mapFit', () => {
    describe('On 1000', () => {
      it('is {minWidth: 700, maxWidth: 1000}', () => {
        expect(mapFit(1000)).toEqual({ minWidth: 700, maxWidth: 1000 });
      });
    });
  });

  describe('legendItems', () => {
    describe('On a layout without spokes', () => {
      it('is the entries of B 2.4 in order without the TREL one', () => {
        expect(legendItems(layoutOf(R)).map((i) => i.text)).toEqual(LEGEND_WITHOUT_TREL);
      });
    });

    describe('On a layout with a spoke', () => {
      it('adds "TREL (tunnel over Ethernet)" last', () => {
        expect(legendItems(layoutOf(TR)).map((i) => i.text)).toEqual([
          ...LEGEND_WITHOUT_TREL,
          'TREL (tunnel over Ethernet)',
        ]);
      });
    });
  });
});
