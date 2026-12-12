import { describe, expect, it } from 'vitest';
import type { TopologyResult } from '../../../src/api/types';
import {
  addressClass,
  badgeText,
  counts,
  type Device,
  deviceAddresses,
  devices,
  linkQuality,
  linkText,
  lqTone,
  neighbourhood,
  parsePrefix,
  parseV6,
  type RouterLink,
  routerLinks,
  sendsOver,
  transportParts,
  transportText,
  typeText,
  underPrefix,
} from '../../../src/pages/topology/model';
import { B, M, NET, R, routers, TR } from './fixtures';

const D = devices(R);
const DB = devices(B);
const LK = routerLinks(R);

function byId(list: Device[], id: string): Device {
  const d = list.find((x) => x.id === id);
  if (!d) throw new Error(`no device ${id}`);
  return d;
}

function v6(text: string): number[] {
  const g = parseV6(text);
  if (!g) throw new Error(`no address ${text}`);
  return g;
}

function prefix(text: string): { g: number[]; len: number } {
  const p = parsePrefix(text);
  if (!p) throw new Error(`no prefix ${text}`);
  return p;
}

/** A result whose `routers` holds whatever a damaged scan or saved result may hold. */
function damaged(list: unknown[]): TopologyResult {
  return { routers: list } as TopologyResult;
}

describe('model', () => {
  describe('parseV6', () => {
    describe('On eight groups, or one "::" that stands for at least one group', () => {
      it('gives eight numbers', () => {
        expect(parseV6('1:2:3:4:5:6:7:fFfF')).toEqual([1, 2, 3, 4, 5, 6, 7, 0xffff]);
        expect(parseV6('fd00::1')).toEqual([0xfd00, 0, 0, 0, 0, 0, 0, 1]);
        expect(parseV6('1:2:3::5:6:7:8')).toEqual([1, 2, 3, 0, 5, 6, 7, 8]);
        expect(parseV6('::')).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
      });
    });
    describe('On two "::", nine groups, a group of five digits, an IPv4 tail, a zone id, or ""', () => {
      it('is null', () => {
        for (const text of [
          '1::2::3',
          '1:2:3:4:5:6:7:8:9',
          '1:2:3:4::5:6:7:8',
          '12345::1',
          '::ffff:192.168.1.20',
          'fe80::1%eth0',
          '',
        ]) {
          expect(parseV6(text)).toBeNull();
        }
      });
    });
  });

  describe('parsePrefix', () => {
    describe('On "fd00:1::/64"', () => {
      it('gives the groups and len 64', () => {
        expect(parsePrefix('fd00:1::/64')).toEqual({
          g: [0xfd00, 1, 0, 0, 0, 0, 0, 0],
          len: 64,
        });
      });
    });
    describe('On no "/", a length over 128, or no address', () => {
      it('is null', () => {
        expect(parsePrefix('fd00:1::')).toBeNull();
        expect(parsePrefix('fd00:1::/129')).toBeNull();
        expect(parsePrefix('/64')).toBeNull();
        expect(parsePrefix('nonsense/64')).toBeNull();
      });
    });
  });

  describe('underPrefix', () => {
    describe("On an address whose first len bits equal the prefix's (len 64, and len 7 for fc00::/7)", () => {
      it('is true', () => {
        expect(underPrefix(v6('fd00:1::5'), prefix('fd00:1::/64'))).toBe(true);
        expect(underPrefix(v6('fdde:ad00::1'), prefix('fc00::/7'))).toBe(true);
      });
    });
    describe('On one that differs inside those bits', () => {
      it('is false', () => {
        expect(underPrefix(v6('fd00:2::5'), prefix('fd00:1::/64'))).toBe(false);
        expect(underPrefix(v6('fe00::1'), prefix('fc00::/7'))).toBe(false);
      });
    });
    describe('On len 0', () => {
      it('is true', () => {
        expect(underPrefix(v6('2001:db8::1'), prefix('fd00::/0'))).toBe(true);
      });
    });
  });

  describe('addressClass', () => {
    describe('On an address under a global OMR prefix', () => {
      it('is "global"', () => {
        expect(addressClass('2001:db8:4a2:1:2be4:6c19:a0f7:3381', NET)).toBe('global');
      });
    });
    describe('On an address under a ULA OMR prefix', () => {
      it('is "ula"', () => {
        expect(addressClass('fd7a:91c3:22e0:1::77', NET)).toBe('ula');
      });
    });
    describe('On an OMR prefix outside 2000::/3 and fc00::/7', () => {
      it('does not classify by it and goes on to the next rule', () => {
        expect(addressClass('fe80::1', { ...NET, omr_prefixes: ['fe80::/16'] })).toBe('linklocal');
      });
    });
    describe('On a mesh-local address with interface id 0:ff:fe00:5c00', () => {
      it('is "rloc"', () => {
        expect(addressClass('fdde:ad00:beef::ff:fe00:5c00', NET)).toBe('rloc');
      });
    });
    describe('On a mesh-local address with interface id 0:ff:fe00:fc00', () => {
      it('is "aloc"', () => {
        expect(addressClass('fdde:ad00:beef:0:0:ff:fe00:fc00', NET)).toBe('aloc');
      });
    });
    describe('On another mesh-local address', () => {
      it('is "mleid"', () => {
        expect(addressClass('fdde:ad00:beef::1c88:f02a:b4d6', NET)).toBe('mleid');
      });
    });
    describe('On fe80::1', () => {
      it('is "linklocal"', () => {
        expect(addressClass('fe80::1', NET)).toBe('linklocal');
      });
    });
    describe('On ff03::1', () => {
      it('is "multicast"', () => {
        expect(addressClass('ff03::1', NET)).toBe('multicast');
      });
    });
    describe('On an address under no known prefix, on text that is no address, and on no network', () => {
      it('is "other"', () => {
        expect(addressClass('2a00:1::1', NET)).toBe('other');
        expect(addressClass('nonsense', NET)).toBe('other');
        expect(addressClass('2001:db8:4a2:1::1', null)).toBe('other');
        expect(addressClass('fdde:ad00:beef::1', undefined)).toBe('other');
      });
    });
  });

  describe('devices', () => {
    describe('On fixture R', () => {
      it('gives the 13 entries [id, kind, parentId, rloc16] of B 6.2 in order (routers by id, children by rloc16)', () => {
        expect(D.map((d) => [d.id, d.kind, d.parentId, d.rloc16])).toEqual([
          ['r9', 'leader', null, 0x2400],
          ['c9217', 'sed', 'r9', 0x2401],
          ['r23', 'router', null, 0x5c00],
          ['c23553', 'med', 'r23', 0x5c01],
          ['c23554', 'sed', 'r23', 0x5c02],
          ['r34', 'br', null, 0x8800],
          ['c34817', 'med', 'r34', 0x8801],
          ['c34818', 'sed', 'r34', 0x8802],
          ['c34819', 'sed', 'r34', 0x8803],
          ['r40', 'router', null, 0xa000],
          ['c40961', 'sed', 'r40', 0xa001],
          ['r53', 'router', null, 0xd400],
          ['r55', 'stub', null, 0xdc00],
        ]);
      });
      it('flags only router 34 as this board', () => {
        expect(D.filter((d) => d.thisBoard).map((d) => d.id)).toEqual(['r34']);
      });
    });
    describe('On a router that did not answer', () => {
      it('is kind "stub" with ext null, no addresses, responded false, detail false', () => {
        const stub = byId(D, 'r55');
        expect([stub.kind, stub.ext, stub.addrs, stub.responded, stub.detail]).toEqual([
          'stub',
          null,
          [],
          false,
          false,
        ]);
      });
    });
    describe('On a stub that leader_router_id names', () => {
      it('keeps kind "stub" and has leader true', () => {
        const stub = byId(devices({ ...R, network: { ...NET, leader_router_id: 55 } }), 'r55');
        expect([stub.kind, stub.leader]).toEqual(['stub', true]);
      });
    });
    describe('On a router without a version', () => {
      it('has version null', () => {
        expect(byId(D, 'r53').version).toBeNull();
        expect(byId(D, 'r9').version).toBe(5);
      });
    });
    describe('On children_detail false, and on a child without timeout_s', () => {
      it('has detail false', () => {
        expect(byId(D, 'r23').detail).toBe(false);
        expect(byId(D, 'c23554').detail).toBe(false);
        expect([byId(D, 'r34').detail, byId(D, 'c34818').detail]).toEqual([true, true]);
      });
    });
    describe('On a child with mode.rx_on_when_idle false', () => {
      it('is kind "sed" and sleepy', () => {
        const c = byId(D, 'c34818');
        expect([c.kind, c.sleepy]).toEqual(['sed', true]);
        expect(byId(D, 'c34817').sleepy).toBe(false);
      });
    });
    describe('On no router with this_device and a child whose rloc16 is this_rloc16 (fixture B)', () => {
      it('makes that child kind "br", thisBoard and borderRouter, and no other device thisBoard', () => {
        const board = byId(DB, 'c40962');
        expect([board.kind, board.thisBoard, board.borderRouter, board.parentId]).toEqual([
          'br',
          true,
          true,
          'r40',
        ]);
        expect(DB.filter((d) => d.thisBoard).map((d) => d.id)).toEqual(['c40962']);
      });
    });
    describe('On a child with addresses_reported false', () => {
      it('has addrsReported false; every other device has it true', () => {
        expect(D.filter((d) => !d.addrsReported).map((d) => d.id)).toEqual(['c23553']);
        expect(byId(devices(M), 'c13313').addrsReported).toBe(false);
      });
    });
    describe('On another border router', () => {
      it('keeps kind "router" or "leader" and has otherBr true', () => {
        const x = routers();
        const first = x[0];
        if (first) first.border_router = true;
        const DX = devices({ ...R, routers: x });
        expect([byId(D, 'r53').kind, byId(D, 'r53').otherBr]).toEqual(['router', true]);
        expect([byId(DX, 'r9').kind, byId(DX, 'r9').otherBr]).toEqual(['leader', true]);
        expect(['r34', 'r23', 'r55', 'c34817'].map((id) => byId(D, id).otherBr)).toEqual([
          false,
          false,
          false,
          false,
        ]);
      });
    });
    describe('On info on a router and on a child', () => {
      it('carries it through; null without it', () => {
        const info = { state: 'answered', vendor_name: 'Acme' };
        const childInfo = { state: 'no_answer' };
        const DI = devices({
          routers: [
            {
              router_id: 1,
              rloc16: 0x400,
              info,
              children: [{ rloc16: 0x401, info: childInfo }, { rloc16: 0x402 }],
            },
          ],
        });
        expect(DI.map((d) => d.info)).toEqual([info, childInfo, null]);
      });
    });
    describe('On a router without links, children or addresses, and on a child that is null or has no numeric rloc16', () => {
      it('gives empty lists, skips the broken child and does not throw', () => {
        const got = devices(
          damaged([
            { router_id: 1, rloc16: 0x400 },
            {
              router_id: 2,
              rloc16: 0x800,
              children: [null, { rloc16: '0x801' }, { rloc16: 0x802 }],
            },
          ]),
        );
        expect(got.map((d) => d.id)).toEqual(['r1', 'r2', 'c2050']);
        expect(byId(got, 'r1').addrs).toEqual([]);
        expect(routerLinks(damaged([{ router_id: 1 }, { router_id: 2, links: 'x' }]))).toEqual([]);
      });
    });
    describe('On a routers entry that is no object, and on a router without a numeric router_id', () => {
      it('skips that entry and does not throw (buildModel of Task 4 turns such a result down)', () => {
        const result = damaged([
          null,
          5,
          'x',
          { rloc16: 0x400 },
          { router_id: '3' },
          { router_id: 7 },
        ]);
        expect(devices(result).map((d) => d.id)).toEqual(['r7']);
        expect(routerLinks(result)).toEqual([]);
      });
    });
  });

  describe('routerLinks', () => {
    describe('On two routers that list each other', () => {
      it("gives one link, lower id as a, lqBA = a's lq_in for b, lqAB = b's lq_in for a", () => {
        expect(LK.filter((l) => l.a === 'r9' && l.b === 'r34')).toEqual([
          { a: 'r9', b: 'r34', lqAB: 3, lqBA: 3 },
        ]);
        expect(LK.filter((l) => l.a === 'r9' && l.b === 'r40')).toEqual([
          { a: 'r9', b: 'r40', lqAB: 3, lqBA: 1 },
        ]);
      });
    });
    describe('On a side its owner did not list', () => {
      it('is 0 when that owner answered', () => {
        expect(LK.filter((l) => l.a === 'r23' && l.b === 'r34')).toEqual([
          { a: 'r23', b: 'r34', lqAB: 0, lqBA: 3 },
        ]);
      });
      it('is null when that owner is a stub', () => {
        expect(
          routerLinks({
            routers: [
              { router_id: 9, responded: true, links: [{ router_id: 55, lq_in: 2 }] },
              { router_id: 55, responded: false },
              { router_id: 3, responded: true, links: [{ router_id: 55, lq_in: 1 }] },
            ],
          }),
        ).toEqual([
          { a: 'r3', b: 'r55', lqAB: null, lqBA: 1 },
          { a: 'r9', b: 'r55', lqAB: null, lqBA: 2 },
        ]);
      });
    });
    describe('On a link without lq_in, and on one with lq_in "3"', () => {
      it('gives 0 for that side, and linkText and linkQuality give numbers', () => {
        const links = routerLinks({
          routers: [
            { router_id: 1, links: [{ router_id: 2 } as never] },
            { router_id: 2, links: [{ router_id: 1, lq_in: '3' } as never] },
          ],
        });
        expect(links).toEqual([{ a: 'r1', b: 'r2', lqAB: 0, lqBA: 0 }]);
        const link = links[0] as RouterLink;
        expect(linkText(link)).toBe('0');
        expect(linkQuality(link)).toBe(0);
      });
    });
    describe('On a link to an unknown router id, and on a self link', () => {
      it('is dropped (5 links in R)', () => {
        expect(LK.some((l) => l.a === 'r99' || l.b === 'r99')).toBe(false);
        expect(LK.map((l) => [l.a, l.b])).toEqual([
          ['r9', 'r23'],
          ['r9', 'r34'],
          ['r9', 'r40'],
          ['r23', 'r34'],
          ['r34', 'r40'],
        ]);
        expect(
          routerLinks({ routers: [{ router_id: 1, links: [{ router_id: 1, lq_in: 3 }] }] }),
        ).toEqual([]);
      });
    });
    describe('On fixture TR', () => {
      it('copies transport onto the links r9-r34 and r34-r40 only', () => {
        expect(
          routerLinks(TR)
            .filter((l) => l.transport)
            .map((l) => [l.a, l.b, l.transport]),
        ).toEqual([
          ['r9', 'r34', { ieee802154: 230, trel: 55 }],
          ['r34', 'r40', { ieee802154: null, trel: 255 }],
        ]);
      });
      it('gives links between other routers no transport key', () => {
        expect(
          routerLinks(TR)
            .filter((l) => l.a !== 'r34' && l.b !== 'r34')
            .some((l) => 'transport' in l),
        ).toBe(false);
      });
    });
  });

  describe('linkText', () => {
    describe('On equal sides', () => {
      it('is that number', () => {
        expect(linkText({ a: 'r1', b: 'r2', lqAB: 3, lqBA: 3 })).toBe('3');
      });
    });
    describe('On different sides {lqAB: 3, lqBA: 2}', () => {
      it('is "2/3"', () => {
        expect(linkText({ a: 'r1', b: 'r2', lqAB: 3, lqBA: 2 })).toBe('2/3');
      });
    });
    describe('On one side null', () => {
      it('is the known side', () => {
        expect(linkText({ a: 'r1', b: 'r2', lqAB: null, lqBA: 2 })).toBe('2');
        expect(linkText({ a: 'r1', b: 'r2', lqAB: 1, lqBA: null })).toBe('1');
      });
    });
  });

  describe('linkQuality', () => {
    describe('On two known sides', () => {
      it('is the lower', () => {
        expect(linkQuality({ a: 'r1', b: 'r2', lqAB: 3, lqBA: 1 })).toBe(1);
      });
    });
    describe('On one side null', () => {
      it('is the known side', () => {
        expect(linkQuality({ a: 'r1', b: 'r2', lqAB: null, lqBA: 3 })).toBe(3);
        expect(linkQuality({ a: 'r1', b: 'r2', lqAB: 2, lqBA: null })).toBe(2);
      });
    });
  });

  describe('lqTone', () => {
    describe('On 3 and above, 2, 1', () => {
      it('is "ok", "warn", "fault"', () => {
        expect([3, 4, 2, 1].map(lqTone)).toEqual(['ok', 'ok', 'warn', 'fault']);
      });
    });
    describe('On 0, null and undefined', () => {
      it('is "muted"', () => {
        expect([0, null, undefined].map(lqTone)).toEqual(['muted', 'muted', 'muted']);
      });
    });
  });

  describe('sendsOver', () => {
    describe('On (15.4 255, TREL 255), (255, 230), (200, 200)', () => {
      it('is "TREL"', () => {
        expect(sendsOver({ ieee802154: 255, trel: 255 })).toBe('TREL');
        expect(sendsOver({ ieee802154: 255, trel: 230 })).toBe('TREL');
        expect(sendsOver({ ieee802154: 200, trel: 200 })).toBe('TREL');
      });
    });
    describe('On (210, 200) and (200, none)', () => {
      it('is "15.4"', () => {
        expect(sendsOver({ ieee802154: 210, trel: 200 })).toBe('15.4');
        expect(sendsOver({ ieee802154: 200, trel: null })).toBe('15.4');
      });
    });
    describe('On neither radio used', () => {
      it('is null', () => {
        expect(sendsOver({ ieee802154: null, trel: null })).toBeNull();
        expect(sendsOver(null)).toBeNull();
        expect(sendsOver(undefined)).toBeNull();
      });
    });
  });

  describe('transportText', () => {
    describe('On 15.4 alone, TREL alone', () => {
      it('is "15.4 100%", "TREL 100%"', () => {
        expect(transportText({ ieee802154: 255, trel: null })).toBe('15.4 100%');
        expect(transportText({ ieee802154: null, trel: 255 })).toBe('TREL 100%');
      });
    });
    describe('On both with TREL lower', () => {
      it('is "15.4 100% · TREL 22%, sends over 15.4" and only the part "22%" is low', () => {
        const t = { ieee802154: 255, trel: 55 };
        expect(transportText(t)).toBe('15.4 100% · TREL 22%, sends over 15.4');
        expect(
          transportParts(t)
            .filter((p) => p.low)
            .map((p) => p.text),
        ).toEqual(['22%']);
      });
    });
    describe('On both at 255', () => {
      it('is "15.4 100% · TREL 100%, sends over TREL"', () => {
        expect(transportText({ ieee802154: 255, trel: 255 })).toBe(
          '15.4 100% · TREL 100%, sends over TREL',
        );
      });
    });
  });

  describe('counts', () => {
    describe('On fixture R', () => {
      it('is {total 13, routers 6, end 7, sleepy 5}', () => {
        expect(counts(D)).toEqual({ total: 13, routers: 6, end: 7, sleepy: 5 });
      });
    });
  });

  describe('neighbourhood', () => {
    describe('On router 23 of R', () => {
      it('holds it, its two link neighbours and its two children, and no other device', () => {
        expect([...neighbourhood('r23', D, LK)].sort()).toEqual(
          ['c23553', 'c23554', 'r23', 'r34', 'r9'].sort(),
        );
      });
    });
    describe('On a child', () => {
      it('holds it and its parent', () => {
        expect([...neighbourhood('c34818', D, LK)].sort()).toEqual(['c34818', 'r34']);
      });
    });
    describe('On an unknown id', () => {
      it('is empty', () => {
        expect(neighbourhood('r99', D, LK).size).toBe(0);
      });
    });
  });

  describe('deviceAddresses', () => {
    describe('On a device with a global, a mesh-local, an RLOC, an ALOC and a multicast address', () => {
      it('lists all but the ALOC and the multicast one, with only the global one routable', () => {
        const d: Device = {
          ...byId(D, 'r34'),
          addrs: [
            '2001:db8:4a2:1::1',
            'fdde:ad00:beef::1c88:f02a:b4d6',
            'fdde:ad00:beef::ff:fe00:8800',
            'fdde:ad00:beef::ff:fe00:fc00',
            'ff03::1',
          ],
        };
        expect(deviceAddresses(d, NET)).toEqual([
          { addr: '2001:db8:4a2:1::1', cls: 'global', routable: true },
          { addr: 'fdde:ad00:beef::1c88:f02a:b4d6', cls: 'mleid', routable: false },
          { addr: 'fdde:ad00:beef::ff:fe00:8800', cls: 'rloc', routable: false },
        ]);
      });
    });
  });

  describe('typeText', () => {
    describe('On this board (as a router or a child) and on another border router', () => {
      it('is "Border router"', () => {
        expect([byId(D, 'r34'), byId(DB, 'c40962'), byId(D, 'r53')].map(typeText)).toEqual([
          'Border router',
          'Border router',
          'Border router',
        ]);
      });
    });
    describe('On a router and on the leader', () => {
      it('is "Router"', () => {
        expect([byId(D, 'r23'), byId(D, 'r9')].map(typeText)).toEqual(['Router', 'Router']);
      });
    });
    describe('On a stub, an awake child, a sleepy child', () => {
      it('is "Router (no answer)", "End device", "Sleepy end device"', () => {
        expect([byId(D, 'r55'), byId(D, 'c23553'), byId(D, 'c23554')].map(typeText)).toEqual([
          'Router (no answer)',
          'End device',
          'Sleepy end device',
        ]);
      });
    });
  });

  describe('badgeText', () => {
    describe('On this board, also when it leads', () => {
      it('is "This board"', () => {
        const leading = devices({ ...R, network: { ...NET, leader_router_id: 34 } });
        expect(badgeText(byId(D, 'r34'))).toBe('This board');
        expect(byId(leading, 'r34').leader).toBe(true);
        expect(badgeText(byId(leading, 'r34'))).toBe('This board');
        expect(badgeText(byId(DB, 'c40962'))).toBe('This board');
      });
    });
    describe('On a leader that is not this board', () => {
      it('is "Leader"', () => {
        expect(badgeText(byId(D, 'r9'))).toBe('Leader');
      });
    });
    describe('On any other device', () => {
      it('is ""', () => {
        expect(
          ['r23', 'r53', 'r55', 'c9217', 'c34818'].map((id) => badgeText(byId(D, id))),
        ).toEqual(['', '', '', '', '']);
      });
    });
  });
});
