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

    it("every item's oldPage is the one in the spec's route table; zigbee has none", () => {
      expect(items.map((i) => [i.id, i.route, i.oldPage])).toEqual([
        ['overview', '/ui/', 'index.html'],
        ['board', '/ui/board', 'diagnostics.html'],
        ['thread-network', '/ui/thread/network', 'network.html'],
        ['topology', '/ui/thread/topology', 'topology.html'],
        ['routing', '/ui/thread/routing', 'routing.html'],
        ['mesh-tools', '/ui/thread/tools', 'commission.html'],
        ['console', '/ui/thread/console', 'console.html'],
        ['zigbee', '/ui/zigbee', null],
        ['radios', '/ui/radios', 'radios.html'],
        ['ethernet', '/ui/ethernet', 'ethernet.html'],
        ['usbip', '/ui/usbip', 'usbip.html'],
        ['firmware', '/ui/firmware', 'firmware.html'],
        ['logs', '/ui/logs', 'logs.html'],
        ['capture', '/ui/capture', 'capture.html'],
        ['about', '/ui/about', 'about.html'],
      ]);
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
