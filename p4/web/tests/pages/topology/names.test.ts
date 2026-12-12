import { describe, expect, it } from 'vitest';
import type { SrpHost, SrpService, TopologyResult, TopologyRouter } from '../../../src/api/types';
import {
  BOARD_LABEL,
  boardName,
  buildModel,
  joinList,
  lanAdvertised,
  type Model,
  mapLabels,
  matches,
  nameInfo,
  nameOf,
  rlocOf,
  routerName,
  rows,
  serverName,
  serviceItems,
  srpEntriesFor,
  srpHostsFor,
  srpIndex,
  srpServers,
  summaryOf,
  tilesView,
  unnamed,
} from '../../../src/pages/topology/names';
import { B, IR, NET, R, routers, SV } from './fixtures';
import { dev, dv, HOMEKIT_TXT, HOSTS, host, MATTER_TXT, svc, txt, withHex } from './srp_fixtures';

/** The model of a result; fails the test when there is none. */
function modelOf(
  result: TopologyResult,
  names: Record<string, string> = {},
  board: string | null = null,
): Model {
  const m = buildModel(result, names, board);
  if (m === null) throw new Error('no model');
  return m;
}

function device(m: Model, id: string) {
  const d = m.byId.get(id);
  if (!d) throw new Error(`no device ${id}`);
  return d;
}

const ids = (list: { id: string }[]) => list.map((d) => d.id);
const names = (list: SrpHost[]) => list.map((h) => h.name);
const result = (rs: unknown[], extra: Partial<TopologyResult> = {}): TopologyResult => ({
  network: NET,
  routers: rs as TopologyRouter[],
  ...extra,
});

describe('names', () => {
  describe('srpIndex', () => {
    describe('On a host list', () => {
      it("decodes every host once: later lookups do not read a host's services again", () => {
        let reads = 0;
        const services = [
          svc('c6-thread-test', '_esphomelib._tcp', 6053, 1, txt('friendly_name=Desk')),
        ];
        const counted = {
          name: 'c6-thread-test',
          addresses: ['fd87:9b49:8264:1:c158:979b:6560:a15f'],
          get services() {
            reads++;
            return services;
          },
        } as SrpHost;
        const index = srpIndex([counted]);
        const decoded = reads;
        const d = dv('r1');
        for (let i = 0; i < 3; i++) {
          srpEntriesFor(d, index);
          srpHostsFor(d, index);
          nameInfo(d, {}, index, null);
        }
        const afterIndexLookups = reads;
        const m = modelOf(
          result([{ router_id: 25, rloc16: 0x6400, addresses: d.addrs }], {
            srp_hosts: [counted],
          }),
        );
        const built = reads;
        const r = device(m, 'r25');
        nameOf(m, r);
        unnamed(m, r);
        matches(m, r, 'desk');
        rows(m, 'all', 'desk');
        mapLabels(m);
        expect([decoded > 0, afterIndexLookups - decoded, reads - built]).toEqual([true, 0, 0]);
        expect(nameInfo(d, {}, index, null).text).toBe('Desk');
      });
    });
    describe('On an index', () => {
      it('returns it as it is', () => {
        const index = srpIndex(HOSTS);
        expect(srpIndex(index)).toBe(index);
      });
    });
    describe('On undefined', () => {
      it('is an empty index', () => {
        expect(srpIndex(undefined)).toEqual({ isSrpIndex: true, list: [] });
      });
    });
  });

  describe('srpEntriesFor', () => {
    describe('On a host that shares an address with the device (in another letter case)', () => {
      it('matches', () => {
        const d = dev('r1', 0x6400, '4eeb2e6a619150e3', ['FD87:9B49:8264:1:C158:979B:6560:A15F']);
        expect(srpEntriesFor(d, HOSTS).map((e) => e.host.name)).toEqual(['c6-thread-test']);
      });
    });
    describe('On a host named after the ext address, in either case', () => {
      it('matches', () => {
        expect(srpEntriesFor(dv('r2'), HOSTS).map((e) => e.host.name)).toEqual([
          'FEF6E5E01729FF7F',
        ]);
        const upper = dev('r9', 0x2400, 'D61A7C03F4E2B918', []);
        expect(srpHostsFor(upper, [{ name: 'd61a7c03f4e2b918' }])).toEqual([
          { name: 'd61a7c03f4e2b918' },
        ]);
      });
    });
    describe('On an xa of a _meshcop._udp or _trel._udp service equal to the ext address', () => {
      it('matches; an xa in another service type does not', () => {
        expect(srpEntriesFor(dv('r3'), [host('homeassistant')]).map((e) => e.host.name)).toEqual([
          'homeassistant',
        ]);
        const xa = txt(withHex('xa=', 'aa00000000005c00'));
        const trel: SrpHost = { name: 'trel', services: [svc('t', '_trel._udp', 1, 1, xa)] };
        const http: SrpHost = { name: 'http', services: [svc('h', '_http._tcp', 1, 1, xa)] };
        expect(names(srpHostsFor(dv('r5'), [trel, http]))).toEqual(['trel']);
      });
    });
    describe('On several matches', () => {
      it("returns all, the one with a lease (this board's record) first, the rest in order", () => {
        expect(names(srpHostsFor(dv('r3'), HOSTS))).toEqual([
          'homeassistant-otbr',
          'homeassistant',
        ]);
        const a = 'fd00::1';
        const list: SrpHost[] = [
          { name: 'one', addresses: [a] },
          { name: 'two', addresses: [a] },
          { name: 'leased', addresses: [a], lease_s: 100 },
        ];
        expect(names(srpHostsFor(dev('r1', 0x400, 'aa', [a]), list))).toEqual([
          'leased',
          'one',
          'two',
        ]);
      });
    });
    describe('On no match, and on no hosts', () => {
      it('is []', () => {
        expect(srpEntriesFor(dv('r5'), HOSTS)).toEqual([]);
        expect(srpEntriesFor(dv('r1'), [])).toEqual([]);
      });
    });
  });

  describe('srpHostsFor', () => {
    describe('On a device with two matched hosts', () => {
      it('is the hosts of srpEntriesFor, in its order', () => {
        expect(srpHostsFor(dv('r3'), HOSTS)).toEqual(
          srpEntriesFor(dv('r3'), HOSTS).map((e) => e.host),
        );
        expect(srpHostsFor(dv('r3'), HOSTS)).toEqual([
          host('homeassistant-otbr'),
          host('homeassistant'),
        ]);
      });
    });
    describe('On no match', () => {
      it('is []', () => {
        expect(srpHostsFor(dv('r5'), HOSTS)).toEqual([]);
      });
    });
  });

  describe('lanAdvertised', () => {
    describe('On no lease and only _meshcop._udp and _trel._udp services', () => {
      it('is true', () => {
        expect(lanAdvertised(host('homeassistant'))).toBe(true);
        expect(
          lanAdvertised({
            name: 'br',
            services: [
              { instance: 'a', type: '_meshcop._udp' },
              { instance: 'a', type: '_trel._udp' },
            ],
          }),
        ).toBe(true);
      });
    });
    describe('On a lease, another service type, or no services', () => {
      it('is false', () => {
        const meshcop = { instance: 'a', type: '_meshcop._udp' };
        expect(
          [
            { name: 'x', lease_s: 10, services: [meshcop] },
            { name: 'x', services: [meshcop, { instance: 'a', type: '_http._tcp' }] },
            { name: 'x', services: [] },
            { name: 'x' },
          ].map(lanAdvertised),
        ).toEqual([false, false, false, false]);
      });
    });
  });

  describe('nameInfo', () => {
    describe('On a nickname for the ext address', () => {
      it('is it, not generic, also for this board and over every record', () => {
        const nick = { '4eeb2e6a619150e3': 'Desk', bb00000000006800: 'Attic' };
        expect(nameInfo(dv('r1'), nick, HOSTS, null)).toEqual({ text: 'Desk', generic: false });
        expect(nameInfo(dv('r6'), nick, HOSTS, 'otbr-attic')).toEqual({
          text: 'Attic',
          generic: false,
        });
      });
    });
    describe('On a nickname stored under "__proto__" or looked up for a device whose ext is "constructor"', () => {
      it('is used only as an own property', () => {
        const own = JSON.parse('{"__proto__": "Evil"}') as Record<string, string>;
        const proto = dev('r5', 0x5c00, '__proto__', []);
        const ctor = dev('r5', 0x5c00, 'constructor', []);
        expect([
          nameInfo(proto, own, [], null).text,
          nameInfo(proto, {}, [], null).text,
          nameInfo(ctor, {}, [], null).text,
        ]).toEqual(['Evil', 'Unknown 0x5c00', 'Unknown 0x5c00']);
      });
    });
    describe('On this board without a nickname', () => {
      it('is the board name, else "This border router"; never generic; also when the board is a child', () => {
        const child = dev('c26625', 0x6801, 'bb00000000006801', ['fd87:9b49:8264:1::6800'], {
          kind: 'br',
          parentId: 'r26',
          thisBoard: true,
        });
        expect([
          nameInfo(dv('r6'), {}, HOSTS, null),
          nameInfo(dv('r6'), {}, HOSTS, 'otbr-attic'),
          nameInfo(child, {}, HOSTS, null),
        ]).toEqual([
          { text: 'This border router', generic: false },
          { text: 'otbr-attic', generic: false },
          { text: 'This border router', generic: false },
        ]);
      });
    });
    describe('On an ESPHome friendly_name on any service of any matched host', () => {
      it('is it, before a HomeKit name whatever the host order', () => {
        const a = 'fd00::1';
        const esphome: SrpHost = {
          name: 'esp',
          addresses: [a],
          services: [
            svc('esp', '_http._tcp', 80, 1, ''),
            svc('esp', '_esphomelib._tcp', 6053, 1, txt('friendly_name=Desk Lamp')),
          ],
        };
        const eve: SrpHost = {
          name: 'eve',
          addresses: [a],
          services: [svc('Eve', '_hap._udp', 1, 1, HOMEKIT_TXT)],
        };
        const d = dev('r1', 0x400, 'aa', [a]);
        expect([
          nameInfo(dv('r1'), {}, HOSTS, null),
          nameInfo(d, {}, [eve, esphome], null),
          nameInfo(d, {}, [esphome, eve], null),
        ]).toEqual([
          { text: 'C6 Thread Test', generic: false },
          { text: 'Desk Lamp', generic: false },
          { text: 'Desk Lamp', generic: false },
        ]);
      });
    });
    describe('On a _hap._udp instance, then a _meshcop._udp instance', () => {
      it("names the device in that order, the meshcop name before the router's own SRP host name", () => {
        const a = 'fd00::1';
        const both: SrpHost = {
          name: 'both',
          addresses: [a],
          services: [
            svc('Mesh BR', '_meshcop._udp', 1, 1, ''),
            svc('Matter', '_matter._tcp', 1, 1, MATTER_TXT),
            svc('Kettle', '_hap._udp', 1, 1, HOMEKIT_TXT),
          ],
        };
        expect([
          nameInfo(dv('r4'), {}, HOSTS, null).text,
          nameInfo(dev('r1', 0x400, 'aa', [a]), {}, [both], null).text,
          nameInfo(dv('r3'), {}, HOSTS, null).text,
        ]).toEqual(['Eve Energy 1A2B', 'Kettle', 'Home Assistant OpenThread Border Router #0EE6']);
      });
    });
    describe('On only a host name that is not the ext address', () => {
      it('is the host name ("printer")', () => {
        expect(nameInfo(dv('r7'), {}, HOSTS, null)).toEqual({ text: 'printer', generic: false });
      });
    });
    describe('On device info with a vendor and a model', () => {
      it('is "<vendor> <model>", after every record name and before the Matter fallback', () => {
        const info = { state: 'answered', vendor_name: 'Acme', vendor_model: 'Lamp' };
        expect([
          nameInfo({ ...dv('r5'), info }, {}, HOSTS, null),
          nameInfo({ ...dv('r7'), info }, {}, HOSTS, null),
          nameInfo({ ...dv('r2'), info }, {}, HOSTS, null),
        ]).toEqual([
          { text: 'Acme Lamp', generic: false },
          { text: 'printer', generic: false },
          { text: 'Acme Lamp', generic: false },
        ]);
      });
    });
    describe('On only a host named after the ext address with Matter records', () => {
      it('is "Matter device 0x3000", generic', () => {
        expect(nameInfo(dv('r2'), {}, HOSTS, null)).toEqual({
          text: 'Matter device 0x3000',
          generic: true,
        });
      });
    });
    describe('On such a host without Matter records, and on no match', () => {
      it('is "Unknown 0x3000" and "Unknown 0x5c00", generic', () => {
        const bare: SrpHost = { name: 'FEF6E5E01729FF7F', services: [] };
        const http: SrpHost = {
          name: 'FEF6E5E01729FF7F',
          services: [svc('x', '_http._tcp', 80, 1, '')],
        };
        expect([
          nameInfo(dv('r2'), {}, [bare], null),
          nameInfo(dv('r2'), {}, [http], null),
          nameInfo(dv('r5'), {}, HOSTS, null),
        ]).toEqual([
          { text: 'Unknown 0x3000', generic: true },
          { text: 'Unknown 0x3000', generic: true },
          { text: 'Unknown 0x5c00', generic: true },
        ]);
      });
    });
  });

  describe('boardName', () => {
    describe('On hostname_live, and on hostname alone', () => {
      it('is that, trimmed', () => {
        expect([
          boardName({ hostname_live: ' otbr-live ', hostname: 'otbr' }),
          boardName({ hostname: ' otbr-attic ' }),
        ]).toEqual(['otbr-live', 'otbr-attic']);
      });
    });
    describe('On blank, missing or non-string values, and on a body that is no object', () => {
      it('is null', () => {
        expect(
          [{ hostname_live: '  ' }, { hostname: '' }, {}, { hostname: 5 }, null, 'otbr', 42].map(
            boardName,
          ),
        ).toEqual([null, null, null, null, null, null, null]);
      });
    });
  });

  describe('buildModel', () => {
    const readable = (): TopologyResult => {
      const r = routers();
      delete (r[0] as Partial<TopologyRouter>).links;
      ((r[2] as TopologyRouter).children as unknown[]).push(null);
      return {
        network: 5 as unknown as TopologyResult['network'],
        routers: r,
        srp_hosts: 'nope' as unknown as SrpHost[],
      };
    };
    const damaged = (): TopologyResult[] => {
      const twice = routers();
      twice.push({ ...(twice[0] as TopologyRouter), rloc16: 0x2800 });
      const childTwice = routers();
      childTwice[3]?.children?.push({ rloc16: 0xa001 });
      return [
        result([null, ...routers()]),
        result([{ rloc16: 0x400 }, ...routers()]),
        result([{ rloc16: 0x400, router_id: '1' }]),
        result(twice),
        result(childTwice),
      ];
    };
    describe('On fixture R', () => {
      it('holds 13 devices, 5 links, an index, and both lookups', () => {
        const m = modelOf(R);
        expect([
          m.devices.length,
          m.links.length,
          m.index.isSrpIndex,
          m.index.list.length,
          m.byId.size,
          m.byId.get('r34')?.rloc16,
          m.byRloc.size,
          m.byRloc.get(0x8800)?.id,
          m.result,
        ]).toEqual([13, 5, true, 2, 13, 0x8800, 13, 'r34', R]);
      });
    });
    describe('On a result that can still be read (a router without links, a child that is null, srp_hosts a string, a network that is a number)', () => {
      it('gives a model of what it holds: that router without links, no such child, an empty index', () => {
        const m = modelOf(readable());
        expect([m.byId.has('r9'), m.devices.length, m.links.length, m.index.list]).toEqual([
          true,
          13,
          5,
          [],
        ]);
      });
    });
    describe('On a routers entry that is no object, a router without a numeric router_id, and two routers with one id', () => {
      it('is null', () => {
        expect(damaged().map((r) => buildModel(r, {}, null))).toEqual([
          null,
          null,
          null,
          null,
          null,
        ]);
      });
    });
    describe('On srp_hosts that is an object with isSrpIndex true', () => {
      it('builds a model whose lookups do not throw', () => {
        const fake = { ...R, srp_hosts: { isSrpIndex: true } as unknown as SrpHost[] };
        const m = modelOf(fake);
        expect(() => {
          for (const d of m.devices) {
            nameOf(m, d);
            matches(m, d, 'kitchen');
            serviceItems(m, d);
          }
          rows(m, 'all', 'kitchen');
          mapLabels(m);
        }).not.toThrow();
        expect(m.index.list).toEqual([]);
      });
    });
    describe('On any of the above', () => {
      it('does not throw', () => {
        for (const r of [readable(), ...damaged()]) {
          expect(() => {
            const m = buildModel(r, {}, null);
            if (m) {
              mapLabels(m);
              tilesView(m);
              rows(m, 'all', 'x');
              for (const d of m.devices) {
                matches(m, d, 'x');
                serviceItems(m, d);
              }
            }
          }).not.toThrow();
        }
      });
    });
  });

  describe('nameOf, unnamed', () => {
    describe('On a device with a generic name, and on the same device with a nickname', () => {
      it('nameOf is "Unknown 0x5c01" then the nickname; unnamed is true then false', () => {
        const r = routers();
        const child = r[1]?.children?.[1];
        if (child) child.ext_address = 'aa00000000005c01';
        const plain = modelOf(result(r));
        const nick = modelOf(result(r), { aa00000000005c01: 'Hall sensor' });
        const p = device(plain, 'c23553');
        const n = device(nick, 'c23553');
        expect([nameOf(plain, p), unnamed(plain, p), nameOf(nick, n), unnamed(nick, n)]).toEqual([
          'Unknown 0x5c01',
          true,
          'Hall sensor',
          false,
        ]);
      });
    });
    describe('On this board', () => {
      it('unnamed is false', () => {
        const m = modelOf(R);
        expect(unnamed(m, device(m, 'r34'))).toBe(false);
      });
    });
  });

  describe('mapLabels', () => {
    describe('On R', () => {
      it('names every device id, the board "This border router"', () => {
        const m = modelOf(R);
        const labels = mapLabels(m);
        expect([Object.keys(labels), labels.r34, labels.c40961, labels.c34818, labels.r9]).toEqual([
          ids(m.devices),
          BOARD_LABEL,
          'kitchen-plug',
          '<b>"x"</b>',
          'Unknown 0x2400',
        ]);
      });
    });
    describe('On a board name "otbr-attic"', () => {
      it('names the board by it', () => {
        expect(mapLabels(modelOf(R, {}, 'otbr-attic')).r34).toBe('otbr-attic');
      });
    });
    describe('On a board with a nickname', () => {
      it('names the board by the nickname', () => {
        expect(mapLabels(modelOf(R, { bb00000000008800: 'Attic BR' }, 'otbr-attic')).r34).toBe(
          'Attic BR',
        );
      });
    });
  });

  describe('rlocOf', () => {
    const noRloc = () => modelOf(result([{ router_id: 29, responded: true, links: [] }]));
    describe('On a device with an rloc16', () => {
      it('is its rloc16', () => {
        const m = modelOf(R);
        expect(rlocOf(device(m, 'c40961'))).toBe(0xa001);
      });
    });
    describe('On a router without rloc16', () => {
      it('is router_id << 10', () => {
        expect(rlocOf(device(noRloc(), 'r29'))).toBe(0x7400);
      });
      it('nameOf gives "Unknown 0x7400"', () => {
        const m = noRloc();
        expect(nameOf(m, device(m, 'r29'))).toBe('Unknown 0x7400');
      });
      it('matches finds it by "7400"', () => {
        const m = noRloc();
        expect(matches(m, device(m, 'r29'), '0x7400')).toBe(true);
      });
      it('byRloc holds it under that rloc16', () => {
        expect(noRloc().byRloc.get(0x7400)?.id).toBe('r29');
      });
    });
  });

  describe('rows', () => {
    describe('On "all"', () => {
      it('is the board, its children, then the other routers by id with their children', () => {
        expect(ids(rows(modelOf(R), 'all', ''))).toEqual([
          'r34',
          'c34817',
          'c34818',
          'c34819',
          'r9',
          'c9217',
          'r23',
          'c23553',
          'c23554',
          'r40',
          'c40961',
          'r53',
          'r55',
        ]);
      });
    });
    describe('On "routers", "end", "sleepy"', () => {
      it('is the six routers, the seven end devices, the five sleepy ones, in that order', () => {
        const m = modelOf(R);
        expect([
          ids(rows(m, 'routers', '')),
          ids(rows(m, 'end', '')),
          ids(rows(m, 'sleepy', '')),
        ]).toEqual([
          ['r34', 'r9', 'r23', 'r40', 'r53', 'r55'],
          ['c34817', 'c34818', 'c34819', 'c9217', 'c23553', 'c23554', 'c40961'],
          ['c34818', 'c34819', 'c9217', 'c23554', 'c40961'],
        ]);
      });
    });
    describe('On a board that is a child (fixture B)', () => {
      it('keeps it under its parent in rloc16 order, with no board row first', () => {
        expect(ids(rows(modelOf(B), 'all', ''))).toEqual([
          'r9',
          'c9217',
          'r23',
          'c23553',
          'c23554',
          'r34',
          'c34817',
          'c34818',
          'c34819',
          'r40',
          'c40961',
          'c40962',
          'r53',
          'r55',
        ]);
      });
    });
  });

  describe('matches', () => {
    describe('On a part of the name, "0x5C01", "5c01", the ext address, an address, a nickname', () => {
      it('is true, whatever the letter case', () => {
        const m = modelOf(R, { d61a7c03f4e2b918: 'Hallway' });
        const hit = (id: string, q: string) => matches(m, device(m, id), q);
        expect([
          hit('c40961', 'KITCHEN'),
          hit('c23553', '0x5C01'),
          hit('c23553', '5c01'),
          hit('r9', 'D61A7C03F4E2B918'),
          hit('r9', 'FDDE:AD00:BEEF::FF:FE00:2400'),
          hit('r9', 'hALLw'),
        ]).toEqual([true, true, true, true, true, true]);
      });
    });
    describe('On surrounding spaces, and on an empty query', () => {
      it('trims them, and matches everything', () => {
        const m = modelOf(R);
        expect([
          matches(m, device(m, 'c40961'), '  kitchen  '),
          m.devices.every((d) => matches(m, d, '')),
          m.devices.every((d) => matches(m, d, '   ')),
        ]).toEqual([true, true, true]);
      });
    });
    describe('On "<b>" and a host named with markup', () => {
      it('matches as plain text', () => {
        const m = modelOf(R);
        expect(ids(rows(m, 'all', '<b>'))).toEqual(['c34818']);
        expect(matches(m, device(m, 'c34818'), '"x"</b>')).toBe(true);
      });
    });
    describe('On the ESPHome friendly name of a device that has a nickname, and on the name of a second matched host', () => {
      it('is true', () => {
        const sv = modelOf(SV, { '4eeb2e6a619150e3': 'Desk' });
        const a = 'fd00::1';
        const two = modelOf(
          result([{ router_id: 1, rloc16: 0x400, addresses: [a] }], {
            srp_hosts: [
              { name: 'alpha', addresses: [a] },
              { name: 'bravo', addresses: [a] },
            ],
          }),
        );
        const r1 = device(two, 'r1');
        expect([
          nameOf(sv, device(sv, 'r25')),
          matches(sv, device(sv, 'r25'), 'c6 thread'),
          nameOf(two, r1),
          matches(two, r1, 'bravo'),
        ]).toEqual(['Desk', true, 'alpha', true]);
      });
    });
    describe('On the vendor name, the model and the stack string of the device info', () => {
      it('is true', () => {
        const m = modelOf(IR);
        const board = device(m, 'r26');
        expect([
          matches(m, board, '<b>x'),
          matches(m, board, '<i>Y'),
          matches(m, device(m, 'r12'), 'sl-openthread/2.4.2.0'),
        ]).toEqual([true, true, true]);
      });
    });
    describe('On "rd" and "rd:" for vendor "RD:Acme"', () => {
      it('is false; "acme" is true', () => {
        const ir = structuredClone(IR);
        const r12 = ir.routers[1];
        if (r12) r12.info = { state: 'answered', vendor_name: 'RD:Acme', vendor_model: 'Lamp' };
        const m = modelOf(ir);
        const d = device(m, 'r12');
        expect([matches(m, d, 'rd'), matches(m, d, 'rd:'), matches(m, d, 'acme')]).toEqual([
          false,
          false,
          true,
        ]);
      });
    });
    describe('On no match', () => {
      it('is false', () => {
        const m = modelOf(R);
        expect(m.devices.some((d) => matches(m, d, 'zzz'))).toBe(false);
      });
    });
  });

  describe('summaryOf', () => {
    describe('On a device whose matched host has a kind and TXT data', () => {
      it("is that host's summary", () => {
        const m = modelOf(SV);
        const s = summaryOf(m, device(m, 'r25'));
        expect([s?.kind, s?.kind === 'ESPHome' ? s.name : null]).toEqual([
          'ESPHome',
          'C6 Thread Test',
        ]);
      });
    });
    describe('On hosts from older firmware (no TXT)', () => {
      it('is null', () => {
        const old = HOSTS.map((h) => ({
          ...h,
          services: (h.services ?? []).map((s) => ({ instance: s.instance, type: s.type })),
        }));
        const m = modelOf({ ...SV, srp_hosts: old });
        expect(m.devices.map((d) => summaryOf(m, d))).toEqual([null, null, null, null]);
      });
    });
  });

  describe('serviceItems', () => {
    describe('On a device with two matched hosts', () => {
      const a = 'fd00::1';
      const lan: SrpHost = {
        name: 'lan',
        addresses: [a],
        services: [
          null as unknown as SrpService,
          { instance: 'S1', type: '_http._tcp', txt: '' },
          { instance: 'S2', type: '_ipp._tcp' },
        ],
      };
      const mine: SrpHost = {
        name: 'mine',
        addresses: [a],
        lease_s: 100,
        services: [
          { instance: 'S2', type: '_ipp._tcp', txt: txt('rp=x') },
          { instance: 'S3', type: '_hap._udp' },
        ],
      };
      const m = modelOf(
        result([{ router_id: 1, rloc16: 0x400, addresses: [a] }], { srp_hosts: [lan, mine] }),
      );
      const items = serviceItems(m, device(m, 'r1'));
      it("lists the services of both, this board's records first, each instance and type once", () => {
        expect(items.map((i) => [i.service.instance, i.service.type, i.host.name])).toEqual([
          ['S2', '_ipp._tcp', 'mine'],
          ['S3', '_hap._udp', 'mine'],
          ['S1', '_http._tcp', 'lan'],
        ]);
      });
      it('marks raw only where the TXT is a string', () => {
        expect(items.map((i) => i.raw)).toEqual([true, false, true]);
      });
    });
  });

  describe('routerName', () => {
    const unknown7400 = () =>
      modelOf(result([{ router_id: 29, rloc16: 0x7400, responded: true, links: [] }]));
    describe('On this board', () => {
      it('is "this board"', () => {
        const m = modelOf(SV);
        expect([routerName(m, 0x6800, false), routerName(m, 0x1000, true)]).toEqual([
          'this board',
          'this board',
        ]);
      });
    });
    describe('On a router with a real name', () => {
      it('is its display name', () => {
        const m = modelOf(SV);
        expect(routerName(m, 0x1000, false)).toBe('Home Assistant OpenThread Border Router #0EE6');
      });
    });
    describe('On a router with a generic name, and on an rloc16 no device has', () => {
      it('is "router 0x7400"', () => {
        expect([
          routerName(unknown7400(), 0x7400, false),
          routerName(modelOf(R), 0x7400, false),
        ]).toEqual(['router 0x7400', 'router 0x7400']);
      });
    });
  });

  describe('serverName', () => {
    describe('On a server with this_board', () => {
      it('is "this board"', () => {
        expect(serverName(modelOf(SV), { rloc16: 0x1000, this_board: true })).toBe('this board');
      });
    });
    describe('On a server whose rloc16 is a named device, and on one no device has', () => {
      it('is routerName of that rloc16', () => {
        const m = modelOf(SV);
        expect([
          serverName(m, { rloc16: 0x1000, this_board: false }),
          serverName(m, { rloc16: 0x7400 }),
        ]).toEqual([routerName(m, 0x1000, false), 'router 0x7400']);
      });
    });
  });

  describe('srpServers', () => {
    describe('On a list with a null entry and one without rloc16', () => {
      it('keeps only the objects with a numeric rloc16', () => {
        const list = [null, { state: 'answered' }, { rloc16: 0x1000, hosts: 2 }];
        expect(srpServers(modelOf({ ...SV, srp_servers: list as never }))).toEqual([
          { rloc16: 0x1000, hosts: 2 },
        ]);
      });
    });
    describe('On a string, and on no srp_servers', () => {
      it('is []', () => {
        expect(srpServers(modelOf({ ...SV, srp_servers: 'x' as never }))).toEqual([]);
        const { srp_servers: _s, ...none } = SV;
        expect(srpServers(modelOf(none))).toEqual([]);
      });
    });
  });

  describe('joinList', () => {
    describe('On one, two and three items', () => {
      it('is "a", "a and b", "a, b and c"', () => {
        expect([joinList(['a']), joinList(['a', 'b']), joinList(['a', 'b', 'c'])]).toEqual([
          'a',
          'a and b',
          'a, b and c',
        ]);
      });
    });
  });

  describe('tilesView', () => {
    describe('On fixture R', () => {
      it('is the four tiles of B 2.4: Network, Devices, Leader (name and monospace rloc16), Routable prefixes (one monospace line per prefix tagged "global" or "ULA")', () => {
        expect(tilesView(modelOf(R))).toEqual([
          {
            label: 'Network',
            value: 'MyThread',
            sub: [{ text: 'Channel 15 · partition 0x4a1f2c07', mono: false, tag: '' }],
          },
          {
            label: 'Devices',
            value: '13',
            sub: [{ text: '6 routers · 7 end devices, 5 of them sleepy', mono: false, tag: '' }],
          },
          {
            label: 'Leader',
            value: 'Unknown 0x2400',
            sub: [{ text: '0x2400', mono: true, tag: '' }],
          },
          {
            label: 'Routable prefixes',
            value: '',
            sub: [
              { text: '2001:db8:4a2:1::/64', mono: true, tag: 'global' },
              { text: 'fd7a:91c3:22e0:1::/64', mono: true, tag: 'ULA' },
            ],
          },
        ]);
      });
    });
    describe('On no network name, no channel, a partition that is no number, no leader', () => {
      it('shows "–", "Channel – · partition –", and a "Leader" tile with "–" and no sub line', () => {
        const tiles = tilesView(
          modelOf({
            network: { partition_id: 'x' as unknown as number },
            routers: [{ router_id: 1, rloc16: 0x400 }],
          }),
        );
        expect([tiles[0], tiles[2]]).toEqual([
          {
            label: 'Network',
            value: '–',
            sub: [{ text: 'Channel – · partition –', mono: false, tag: '' }],
          },
          { label: 'Leader', value: '–', sub: [] },
        ]);
      });
    });
    describe('On no OMR prefix', () => {
      it('the fourth tile\'s value is "None"', () => {
        const tiles = tilesView(modelOf({ ...R, network: { ...NET, omr_prefixes: [] } }));
        expect(tiles[3]).toEqual({ label: 'Routable prefixes', value: 'None', sub: [] });
      });
    });
    describe('On an OMR prefix that is neither global nor ULA', () => {
      it('has no tag', () => {
        const tiles = tilesView(
          modelOf({ ...R, network: { ...NET, omr_prefixes: ['fe80::/64'] } }),
        );
        expect(tiles[3]?.sub).toEqual([{ text: 'fe80::/64', mono: true, tag: '' }]);
      });
    });
  });
});
