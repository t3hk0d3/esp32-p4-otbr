import { describe, expect, it } from 'vitest';
import { NAV, type NavGroup, type NavItem } from '../../src/shell/nav';
import { searchPages } from '../../src/shell/search';

const all = NAV.flatMap((g) => g.items);
const ids = (q: string) => searchPages(q, NAV).map((i) => i.id);

describe('search', () => {
  describe('searchPages', () => {
    describe('on an empty or whitespace query', () => {
      it('returns every item in NAV order', () => {
        expect(searchPages('', NAV)).toEqual(all);
        expect(searchPages('   ', NAV)).toEqual(all);
      });
    });

    describe('on "eth"', () => {
      it('returns Ethernet first', () => {
        expect(ids('eth')[0]).toBe('ethernet');
      });
    });

    describe('on "vlan"', () => {
      it('returns Ethernet (keyword)', () => {
        expect(ids('vlan')).toEqual(['ethernet']);
      });
    });

    describe('on "ROUT"', () => {
      it('matches Routing (case-insensitive)', () => {
        expect(ids('ROUT')).toContain('routing');
      });
    });

    describe('on a label prefix, a label substring and a keyword', () => {
      it('ranks them in that order, keeping NAV order within a rank', () => {
        // "net": prefix of Network; substring of none else by label? keyword "network" on others.
        const r = ids('work');
        expect(r[0]).toBe('thread-network');
        const nav = (id: string) => all.findIndex((i) => i.id === id);
        const rest = r.slice(1);
        expect(rest).toEqual([...rest].sort((a, b) => nav(a) - nav(b)));
      });
    });

    describe('on a group name', () => {
      it('"thread" returns the Thread group\'s pages in NAV order (Network first), then Radios (keyword)', () => {
        expect(ids('thread')).toEqual([
          'thread-network',
          'topology',
          'routing',
          'mesh-tools',
          'console',
          'radios',
        ]);
      });
      it('"hardware" returns Radios, Ethernet and USB/IP (and Overview, whose keyword it is), in NAV order', () => {
        expect(ids('hardware')).toEqual(['overview', 'radios', 'ethernet', 'usbip']);
      });
      it('"thread network" finds Network (the group and the label)', () => {
        expect(ids('thread network')).toEqual(['thread-network']);
      });
      it('ranks a group-name match after label matches, with keyword matches in NAV order', () => {
        const page = (id: string, label: string, keywords: string[] = ['x']): NavItem => ({
          id,
          label,
          route: `/ui/${id}`,
          oldPage: null,
          keywords,
        });
        const nav: NavGroup[] = [
          {
            id: 'top',
            label: 'Other',
            stack: null,
            items: [
              page('alpha', 'Alpha'),
              page('beta', 'Beta', ['tools']),
              page('box', 'Toolbox'),
            ],
          },
          { id: 'system', label: 'Tools', stack: null, items: [page('gamma', 'Gamma')] },
        ];
        expect(searchPages('tool', nav).map((i) => i.id)).toEqual(['box', 'beta', 'gamma']);
      });
    });

    describe('on a query matching nothing', () => {
      it('returns []', () => {
        expect(searchPages('zzzqqq', NAV)).toEqual([]);
      });
    });
  });

  describe('NAV keywords', () => {
    it('are non-empty and lowercase for every item', () => {
      for (const i of all) {
        expect(i.keywords.length).toBeGreaterThan(0);
        for (const k of i.keywords) expect(k).toBe(k.toLowerCase());
      }
    });

    it("Ethernet's are the setup, interface, TREL, mDNS, hostname and time words", () => {
      const eth = all.find((i) => i.id === 'ethernet');
      expect(eth?.keywords).toEqual([
        'vlan',
        'ip',
        'dhcp',
        'split',
        'mdns',
        'hostname',
        'time',
        'ntp',
        'trel',
      ]);
    });
  });
});
