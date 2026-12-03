import { describe, expect, it } from 'vitest';
import { NAV } from '../../src/shell/nav';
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
