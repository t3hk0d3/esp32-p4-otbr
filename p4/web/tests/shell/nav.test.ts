import { describe, expect, it } from 'vitest';
import { hrefFor, itemForPath, NAV } from '../../src/shell/nav';

const items = NAV.flatMap((g) => g.items);

describe('nav', () => {
  describe('NAV', () => {
    it('every route starts with /ui/ and is unique', () => {
      const routes = items.map((i) => i.route);
      for (const r of routes) expect(r.startsWith('/ui/')).toBe(true);
      expect(new Set(routes).size).toBe(routes.length);
    });

    it('every item id is unique', () => {
      const ids = items.map((i) => i.id);
      expect(new Set(ids).size).toBe(ids.length);
    });

    it("every item's id and route are the ones in the spec's route table", () => {
      expect(items.map((i) => [i.id, i.route])).toEqual([
        ['overview', '/ui/'],
        ['board', '/ui/board'],
        ['thread-network', '/ui/thread/network'],
        ['topology', '/ui/thread/topology'],
        ['routing', '/ui/thread/routing'],
        ['mesh-tools', '/ui/thread/tools'],
        ['console', '/ui/thread/console'],
        ['zigbee', '/ui/zigbee'],
        ['radios', '/ui/radios'],
        ['ethernet', '/ui/ethernet'],
        ['usbip', '/ui/usbip'],
        ['firmware', '/ui/firmware'],
        ['security', '/ui/security'],
        ['logs', '/ui/logs'],
        ['capture', '/ui/capture'],
        ['about', '/ui/about'],
      ]);
    });

    it('no item has an old page', () => {
      for (const i of items)
        expect(Object.keys(i).sort()).toEqual(['id', 'keywords', 'label', 'route']);
    });

    it('group order is top, thread, zigbee, hardware, system', () => {
      expect(NAV.map((g) => [g.id, g.label, g.stack])).toEqual([
        ['top', null, null],
        ['thread', 'Thread', 'thread'],
        ['zigbee', 'Zigbee', 'zigbee'],
        ['hardware', 'Hardware', null],
        ['system', 'System', null],
      ]);
    });

    it("labels are the spec's page names", () => {
      expect(items.map((i) => i.label)).toEqual([
        'Overview',
        'Board',
        'Network',
        'Topology',
        'Routing',
        'Mesh tools',
        'Console',
        'Coordinator',
        'Radios',
        'Ethernet',
        'USB/IP',
        'Firmware',
        'Security',
        'Logs',
        'Packet capture',
        'About',
      ]);
    });
  });

  describe('itemForPath', () => {
    describe('on a route with or without its trailing slash', () => {
      it('returns its item', () => {
        expect(itemForPath('/ui/')?.id).toBe('overview');
        expect(itemForPath('/ui')?.id).toBe('overview');
        expect(itemForPath('/ui/thread/tools')?.id).toBe('mesh-tools');
        expect(itemForPath('/ui/logs/')?.id).toBe('logs');
      });
    });
    describe('on a path that is no route', () => {
      it('returns null', () => {
        expect(itemForPath('/ui/nope')).toBeNull();
        expect(itemForPath('/')).toBeNull();
      });
    });
  });

  describe('hrefFor', () => {
    describe('on a known id', () => {
      it("returns that item's route", () => {
        expect(hrefFor('radios')).toBe('/ui/radios');
        expect(hrefFor('overview')).toBe('/ui/');
      });
    });
    describe('on an unknown id', () => {
      it('throws', () => {
        expect(() => hrefFor('nope')).toThrow();
      });
    });
  });
});
