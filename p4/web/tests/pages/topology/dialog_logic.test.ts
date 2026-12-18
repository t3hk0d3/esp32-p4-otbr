import { describe, expect, it } from 'vitest';
import type { RouterBans, SrpHost, TopologyResult, TopologyRouter } from '../../../src/api/types';
import {
  addressView,
  banChoice,
  banRouterId,
  canRename,
  chips,
  detailNote,
  type Fact,
  facts,
  isLiveScan,
  LIVE_SCAN_MAX_AGE_MS,
  NO_TXT,
  NO_VALUE,
  type Part,
  PING_COUNT,
  PING_NO_ANSWER,
  PING_SIZE,
  PING_TIMEOUT_MS,
  pairingNote,
  pingSummary,
  radioText,
  rawButton,
  rawTables,
  routerColumn,
  versionText,
} from '../../../src/pages/topology/dialog_logic';
import type { Device } from '../../../src/pages/topology/model';
import { buildModel, type Model } from '../../../src/pages/topology/names';
import { IR, R, routers, SV, TR } from './fixtures';
import { BOLD_TXT, HOSTS, host, STACK_POSIX, svc } from './srp_fixtures';

/** The model of `result`, built as the page builds it. */
function modelOf(result: TopologyResult): Model {
  const m = buildModel(result, {}, null);
  if (!m) throw new Error('no model');
  return m;
}

/** The model of `result` and its device `id`. */
function open(result: TopologyResult, id: string): { m: Model; d: Device } {
  const m = modelOf(result);
  const d = m.byId.get(id);
  if (!d) throw new Error(`no device ${id}`);
  return { m, d };
}

function factsOf(result: TopologyResult, id: string): Fact[] {
  const { m, d } = open(result, id);
  return facts(m, d);
}

function labels(result: TopologyResult, id: string): string[] {
  return factsOf(result, id).map((f) => f.label);
}

const lineText = (line: Part[]) => line.map((p) => p.text).join('');

/** The lines of fact `label` as text; undefined when the device has no such fact. */
function fact(result: TopologyResult, id: string, label: string): string[] | undefined {
  return factsOf(result, id)
    .find((f) => f.label === label)
    ?.lines.map(lineText);
}

/** The parts of fact `label`, all lines in one list. */
function factParts(result: TopologyResult, id: string, label: string): Part[] {
  const f = factsOf(result, id).find((x) => x.label === label);
  if (!f) throw new Error(`no fact ${label}`);
  return f.lines.flat();
}

/** R with `edit` applied to a fresh copy of its routers. */
function withRouters(edit: (list: TopologyRouter[]) => void): TopologyResult {
  const list = routers();
  edit(list);
  return { ...R, routers: list };
}

function routerAt(list: TopologyRouter[], index: number): TopologyRouter {
  const r = list[index];
  if (!r) throw new Error(`no router ${index}`);
  return r;
}

/** SV with one more router (router id `id`) that has the address `addr`. */
function plus(addr: string, id: number, result: TopologyResult = SV): TopologyResult {
  const extra: TopologyRouter = {
    rloc16: id << 10,
    router_id: id,
    ext_address: `cc0000000000${(id << 10).toString(16).padStart(4, '0')}`,
    addresses: [addr],
    responded: true,
    links: [],
    children: [],
  };
  return { ...result, routers: [...result.routers, extra] };
}

/** SV with other SRP hosts. */
const hostsOf = (hosts: SrpHost[]): TopologyResult => ({ ...SV, srp_hosts: hosts });

/** HOSTS with the host `name` replaced by `edit` of it. */
function editHost(name: string, edit: (h: SrpHost) => SrpHost): SrpHost[] {
  return HOSTS.map((h) => (h.name === name ? edit(h) : h));
}

const R25_ADDR = 'fd87:9b49:8264:1:c158:979b:6560:a15f';
const INFO_LABELS = ['Device info', 'Hardware', 'Stack', 'Software', 'EUI-64', 'App URL'];
const HA_BR = 'Home Assistant OpenThread Border Router #0EE6';

describe('dialog_logic', () => {
  describe('constants', () => {
    describe('On the ping request and the raw records', () => {
      it('are 4 pings of 32 bytes in 10 s, and the texts of B 2.5', () => {
        expect([PING_COUNT, PING_SIZE, PING_TIMEOUT_MS]).toEqual([4, 32, 10000]);
        expect(PING_NO_ANSWER).toBe(
          'No answer from the board. Another ping may be running; try again in a few seconds.',
        );
        expect([NO_TXT, NO_VALUE]).toEqual(['No TXT entries', 'no value']);
      });
    });
  });

  describe('chips', () => {
    describe('On a router, another border router, this board, a leader', () => {
      it('is ["Router"], ["Border router"], ["Border router", "This board"], ["Router", "Leader"]', () => {
        const m = modelOf(R);
        const of = (id: string) => chips(m, m.byId.get(id) as Device, false);
        expect(of('r23')).toEqual(['Router']);
        expect(of('r53')).toEqual(['Border router']);
        expect(of('r34')).toEqual(['Border router', 'This board']);
        expect(of('r9')).toEqual(['Router', 'Leader']);
      });
    });

    describe('On a listed device', () => {
      it('ends with "Banned"', () => {
        const m = modelOf(R);
        const d = m.byId.get('r23') as Device;
        expect(chips(m, d, true)).toEqual(['Router', 'Banned']);
        const leader = m.byId.get('r9') as Device;
        expect(chips(m, leader, true)).toEqual(['Router', 'Leader', 'Banned']);
      });
    });

    describe('On an ESPHome, a Matter, a HomeKit device and a border router with records', () => {
      it('adds "ESPHome", "Matter", "HomeKit", "Border router" (once)', () => {
        const of = (result: TopologyResult, id: string) => {
          const { m, d } = open(result, id);
          return chips(m, d, false);
        };
        expect(of(SV, 'r25')).toEqual(['Router', 'ESPHome']);
        expect(of(SV, 'r12')).toEqual(['Router', 'Matter']);
        expect(of(plus('fd87:9b49:8264:1::4c01', 19), 'r19')).toEqual(['Router', 'HomeKit']);
        expect(of(SV, 'r4')).toEqual(['Border router', 'Leader']);
      });
    });
  });

  describe('facts', () => {
    describe('On any device', () => {
      it('starts with "RLOC16" (0xNNNN, monospace) and "Ext. address" (the address, or "–" for a stub)', () => {
        const [rloc, ext] = factsOf(R, 'r34');
        expect(rloc).toEqual({ label: 'RLOC16', lines: [[{ text: '0x8800', mono: true }]] });
        expect(ext).toEqual({
          label: 'Ext. address',
          lines: [[{ text: 'bb00000000008800', mono: true }]],
        });
        const stub = factsOf(R, 'r55');
        expect(stub.slice(0, 2).map((f) => lineText(f.lines[0] as Part[]))).toEqual([
          '0xdc00',
          '–',
        ]);
        const noRloc = withRouters((list) => {
          delete (routerAt(list, 1) as Partial<TopologyRouter>).rloc16;
        });
        expect(fact(noRloc, 'r23', 'RLOC16')).toEqual(['0x5c00']);
        const emptyExt = withRouters((list) => {
          routerAt(list, 1).ext_address = '';
        });
        expect(fact(emptyExt, 'r23', 'Ext. address')).toEqual(['–']);
      });

      it('has "SRP host" always: "<host>.default.service.arpa", or "– (advertised on the LAN as <host>)", or "Not registered"', () => {
        expect(fact(SV, 'r25', 'SRP host')).toEqual(['c6-thread-test.default.service.arpa']);
        expect(factParts(SV, 'r25', 'SRP host')[0]?.mono).toBe(true);
        const lanOnly = hostsOf(HOSTS.filter((h) => h.name !== 'homeassistant-otbr'));
        expect(fact(lanOnly, 'r4', 'SRP host')).toEqual([
          '– (advertised on the LAN as homeassistant)',
        ]);
        expect(fact(R, 'r9', 'SRP host')).toEqual(['Not registered']);
      });
    });

    describe('On the ESPHome device', () => {
      it('has "Device" "ESPHome 2026.7.4 on esp32-c6-devkitc-1 (ESP32)", "Project" "esp32otbr.srp-probe 0.1" and "Node name" "c6-thread-test"', () => {
        expect(fact(SV, 'r25', 'Device')).toEqual([
          'ESPHome 2026.7.4 on esp32-c6-devkitc-1 (ESP32)',
        ]);
        expect(fact(SV, 'r25', 'Project')).toEqual(['esp32otbr.srp-probe 0.1']);
        expect(factParts(SV, 'r25', 'Node name')).toEqual([{ text: 'c6-thread-test', mono: true }]);
      });

      it('has "Registered with" "This board · lease ends in 1 h 56 min"', () => {
        expect(fact(SV, 'r25', 'Registered with')).toEqual([
          'This board · lease ends in 1 h 56 min',
        ]);
      });

      it('has "Services" with the lines "ESPHome API _esphomelib._tcp port 6053" and "Web server _http._tcp port 80", the second with the link "Open" to http://[fd87:9b49:8264:1:c158:979b:6560:a15f]:80/', () => {
        const lines = fact(SV, 'r25', 'Services') as string[];
        expect(lines).toHaveLength(2);
        expect(lines[0]?.startsWith('ESPHome API _esphomelib._tcp port 6053')).toBe(true);
        expect(lines[1]).toBe('Web server _http._tcp port 80 Open');
        const links = factParts(SV, 'r25', 'Services').filter((p) => p.href !== undefined);
        expect(links).toEqual([{ text: 'Open', href: `http://[${R25_ADDR}]:80/` }]);
        expect(factParts(SV, 'r25', 'Services').find((p) => p.text === '_http._tcp')?.mono).toBe(
          true,
        );
      });
    });

    describe('On a web server port of 0, -1 and 70000', () => {
      it('has no "Open" link', () => {
        for (const port of [0, -1, 70000]) {
          const odd = hostsOf(
            editHost('c6-thread-test', (h) => ({
              ...h,
              services: (h.services ?? []).map((s) =>
                s.type === '_http._tcp' ? { ...s, port } : s,
              ),
            })),
          );
          expect(factParts(odd, 'r25', 'Services').some((p) => p.href !== undefined)).toBe(false);
        }
      });
    });

    describe('On the same device in a result without OMR prefixes', () => {
      it('has no "Open" link', () => {
        const noOmr = { ...SV, network: { ...SV.network, omr_prefixes: [] } };
        expect(factParts(noOmr, 'r25', 'Services').some((p) => p.href !== undefined)).toBe(false);
        expect(fact(noOmr, 'r25', 'Services')?.[1]).toBe('Web server _http._tcp port 80');
      });
    });

    describe('On an ESPHome API with api_encryption, and on a type with two instances and two ports', () => {
      it('adds "encrypted", and "ports a, b · 2 instances"', () => {
        expect(fact(SV, 'r25', 'Services')?.[0]).toBe(
          'ESPHome API _esphomelib._tcp port 6053 · encrypted',
        );
        const twoPorts = hostsOf(
          editHost('FEF6E5E01729FF7F', (h) => ({
            ...h,
            services: [
              svc('CAC23A5DA6E7644C-000000000F4B0B5F', '_matter._tcp', 5540, 4096, ''),
              svc('3E5D425037C4F971-0000000000000003', '_matter._tcp', 5541, 4096, ''),
            ],
          })),
        );
        expect(fact(twoPorts, 'r12', 'Services')).toEqual([
          'Matter _matter._tcp ports 5540, 5541 · 2 instances',
        ]);
      });
    });

    describe('On the Matter device', () => {
      it('has "Device" "Matter, paired with 2 controllers", "Fabrics" with one line per fabric and node id, and "Retry timing" "800 ms idle, 2 s active, active for 4 s after traffic"', () => {
        expect(fact(SV, 'r12', 'Device')).toEqual(['Matter, paired with 2 controllers']);
        expect(fact(SV, 'r12', 'Fabrics')).toEqual([
          'CAC23A5DA6E7644C node 000000000F4B0B5F',
          '3E5D425037C4F971 node 0000000000000003',
        ]);
        const ids = factParts(SV, 'r12', 'Fabrics').filter((p) => p.mono);
        expect(ids.map((p) => p.text)).toEqual([
          'CAC23A5DA6E7644C',
          '000000000F4B0B5F',
          '3E5D425037C4F971',
          '0000000000000003',
        ]);
        expect(fact(SV, 'r12', 'Retry timing')).toEqual([
          '800 ms idle, 2 s active, active for 4 s after traffic',
        ]);
      });
    });

    describe('On a record proxied by another server', () => {
      it('has "Registered with": a part that opens the server ("Home Assistant OpenThread Border Router #0EE6"), then "(0x1000) · record valid 49 min"', () => {
        expect(factParts(SV, 'r12', 'Registered with')).toEqual([
          { text: HA_BR, device: 'r4' },
          { text: ' (0x1000) · record valid 49 min' },
        ]);
      });
    });

    describe('On a record from a server that is no device of the scan, and on one without lease_s and source', () => {
      it('has "Router 0x7400 · record valid …", and no "Registered with"', () => {
        const far = hostsOf(editHost('FEF6E5E01729FF7F', (h) => ({ ...h, source: 0x7400 })));
        expect(factParts(far, 'r12', 'Registered with')).toEqual([
          { text: 'Router 0x7400 · record valid 49 min' },
        ]);
        const old = hostsOf(editHost('FEF6E5E01729FF7F', ({ source: _s, ttl_s: _t, ...h }) => h));
        expect(labels(old, 'r12')).not.toContain('Registered with');
      });
    });

    describe('On a border router matching its meshcop host first and its own SRP host second', () => {
      it('takes "SRP host" and "Registered with" from the SRP host', () => {
        const own = (({ lease_s: _l, ...h }) => ({ ...h, source: 4096, ttl_s: 60 }))(
          host('homeassistant-otbr'),
        );
        const result = hostsOf([...HOSTS.filter((h) => h.name !== 'homeassistant-otbr'), own]);
        expect(fact(result, 'r4', 'SRP host')).toEqual(['homeassistant-otbr.default.service.arpa']);
        expect(fact(result, 'r4', 'Registered with')).toEqual([
          `${HA_BR} (0x1000) · record valid 1 min`,
        ]);
      });
    });

    describe('On a border router with only its meshcop host', () => {
      it('has "– (advertised on the LAN as homeassistant)" and no "Registered with"', () => {
        const lanOnly = hostsOf(HOSTS.filter((h) => h.name !== 'homeassistant-otbr'));
        expect(fact(lanOnly, 'r4', 'SRP host')).toEqual([
          '– (advertised on the LAN as homeassistant)',
        ]);
        expect(labels(lanOnly, 'r4')).not.toContain('Registered with');
      });
    });

    describe('On a device whose rloc16 is in srp_servers', () => {
      it('has "SRP server" "Yes, 2 devices registered · answered"; "didn\'t answer" and "answer cut short" for the other states; an unknown state as it is', () => {
        expect(fact(SV, 'r4', 'SRP server')).toEqual(['Yes, 2 devices registered · answered']);
        const state = (s: string, hosts: number) => ({
          ...SV,
          srp_servers: [
            { rloc16: 0x6800, this_board: true, state: 'answered', hosts: 4 },
            { rloc16: 0x1000, this_board: false, state: s, hosts },
          ],
        });
        expect(fact(state('no_answer', 0), 'r4', 'SRP server')).toEqual([
          "Yes, 0 devices registered · didn't answer",
        ]);
        expect(fact(state('cut_short', 1), 'r4', 'SRP server')).toEqual([
          'Yes, 1 device registered · answer cut short',
        ]);
        expect(fact(state('constructor', 2), 'r4', 'SRP server')).toEqual([
          'Yes, 2 devices registered · constructor',
        ]);
        expect(labels(SV, 'r25')).not.toContain('SRP server');
      });
    });

    describe('On a device with a _trel._udp service', () => {
      it('has "TREL" "Advertised on its LAN"', () => {
        const trel = hostsOf([
          ...HOSTS,
          {
            name: 'trel-host',
            addresses: [R25_ADDR],
            services: [svc('trel', '_trel._udp', 1000, 26624, '')],
          },
        ]);
        expect(fact(trel, 'r25', 'TREL')).toEqual(['Advertised on its LAN']);
        expect(labels(SV, 'r25')).not.toContain('TREL');
      });
    });

    describe('On an unknown service type', () => {
      it('labels the line with the first instance name, else the type', () => {
        const printer = plus('fd87:9b49:8264:1::7001', 28);
        expect(fact(printer, 'r28', 'Services')).toEqual(['Printer _ipp._tcp port 631']);
        const odd = plus(
          'fd87:9b49:8264:1::7777',
          29,
          hostsOf([
            ...HOSTS,
            {
              name: 'odd',
              addresses: ['fd87:9b49:8264:1::7777'],
              services: [svc('', 'toString', 1, 26624, '')],
            },
          ]),
        );
        expect(fact(odd, 'r29', 'Services')).toEqual(['toString toString port 1']);
      });
    });

    describe('On device info "answered" with everything', () => {
      it('has "Hardware", "Stack", "Software", "EUI-64" and "App URL"', () => {
        const r = structuredClone(IR.routers);
        const info = routerAt(r, 0).info as Record<string, string>;
        info.vendor_sw_version = '1.2.3';
        const result = { ...IR, routers: r };
        expect(fact(result, 'r4', 'Hardware')).toEqual(['Home Assistant OpenThread Border Router']);
        expect(fact(result, 'r4', 'Stack')).toEqual([STACK_POSIX]);
        expect(fact(result, 'r4', 'Software')).toEqual(['1.2.3']);
        expect(factParts(result, 'r4', 'EUI-64')).toEqual([
          { text: '8c73dafffe952cfb', mono: true },
        ]);
        expect(fact(result, 'r4', 'App URL')).toEqual(['https://example.com/ha']);
      });
    });

    describe('On an https app URL, and on a javascript: one', () => {
      it('makes it a link part, and a plain text part', () => {
        expect(factParts(IR, 'r4', 'App URL')).toEqual([
          { text: 'https://example.com/ha', href: 'https://example.com/ha' },
        ]);
        expect(factParts(IR, 'r25', 'App URL')).toEqual([{ text: 'javascript:alert(1)' }]);
      });
    });

    describe('On device info "no_answer" for a sleepy device, and for an awake one', () => {
      it('has "Device info" "no answer (sleepy device)", and "no answer"', () => {
        expect(fact(IR, 'c25601', 'Device info')).toEqual(['no answer (sleepy device)']);
        expect(fact(IR, 'c25602', 'Device info')).toEqual(['no answer']);
      });
    });

    describe('On device info "cut_short"', () => {
      it('has "Device info" "not asked (scan time limit)"', () => {
        expect(fact(IR, 'c25603', 'Device info')).toEqual(['not asked (scan time limit)']);
      });
    });

    describe('On device info "not_asked", an unknown state, and no info', () => {
      it('has none of the six info facts', () => {
        const r = structuredClone(IR.routers);
        routerAt(r, 0).info = { state: 'weird', vendor_name: 'X', vendor_model: 'Y' };
        const odd = { ...IR, routers: r };
        for (const [result, id] of [
          [IR, 'c25604'],
          [odd, 'r4'],
          [SV, 'r12'],
        ] as const) {
          expect(labels(result, id).filter((l) => INFO_LABELS.includes(l))).toEqual([]);
        }
      });
    });

    describe('On a router, a child without mode, an awake child, a sleepy child with and without a timeout', () => {
      it('has "Radio" "Full Thread device, always on", "–", "Always on, child of a router", "Off between polls, child timeout 240 s", "Off between polls"', () => {
        const noMode = withRouters((list) => {
          routerAt(list, 0).children?.push({ rloc16: 0x2402, lq_in: 2 });
        });
        expect(fact(R, 'r9', 'Radio')).toEqual(['Full Thread device, always on']);
        expect(fact(noMode, 'c9218', 'Radio')).toEqual(['–']);
        expect(fact(R, 'c34817', 'Radio')).toEqual(['Always on, child of a router']);
        expect(fact(R, 'c9217', 'Radio')).toEqual(['Off between polls, child timeout 240 s']);
        expect(fact(R, 'c23554', 'Radio')).toEqual(['Off between polls']);
        const { d } = open(R, 'c9217');
        expect(radioText(d)).toBe('Off between polls, child timeout 240 s');
      });
    });

    describe('On versions 2, 3, 4, 5, 7 and none', () => {
      it('has "Thread version" "1.1", "1.2", "1.3", "1.4", "7", "–"', () => {
        const shown = [2, 3, 4, 5, 7, undefined].map((v) => {
          const result = withRouters((list) => {
            routerAt(list, 0).version = v;
          });
          return fact(result, 'r9', 'Thread version')?.[0];
        });
        expect(shown).toEqual(['1.1', '1.2', '1.3', '1.4', '7', '–']);
        expect(versionText(null)).toBe('–');
      });
    });

    describe('On a child with detail', () => {
      it('has "Parent" (a part that opens it), "LQI 3" in its tone, "RSSI avg -61 dBm, last -63 dBm", "Link margin 39 dB", "Frame errors 0.4%", "Message errors 0.0%", "Attached for 1 d 0 h"', () => {
        expect(factParts(R, 'c9217', 'Parent')).toEqual([{ text: 'Unknown 0x2400', device: 'r9' }]);
        expect(factParts(R, 'c9217', 'LQI')).toEqual([{ text: '3', tone: 'ok' }]);
        expect(fact(R, 'c9217', 'RSSI')).toEqual(['avg -61 dBm, last -63 dBm']);
        expect(fact(R, 'c9217', 'Link margin')).toEqual(['39 dB']);
        expect(fact(R, 'c9217', 'Frame errors')).toEqual(['0.4%']);
        expect(fact(R, 'c9217', 'Message errors')).toEqual(['0.0%']);
        expect(fact(R, 'c9217', 'Attached for')).toEqual(['1 d 0 h']);
        expect(labels(R, 'c9217').slice(-7)).toEqual([
          'Parent',
          'LQI',
          'RSSI',
          'Link margin',
          'Frame errors',
          'Message errors',
          'Attached for',
        ]);
      });
    });

    describe('On missing figures of a child with detail', () => {
      it('shows "–" for each', () => {
        const bare = withRouters((list) => {
          routerAt(list, 0).children = [{ rloc16: 0x2401, timeout_s: 240 }];
        });
        expect(factParts(bare, 'c9217', 'LQI')).toEqual([{ text: '–' }]);
        expect(fact(bare, 'c9217', 'RSSI')).toEqual(['avg –, last –']);
        for (const label of ['Link margin', 'Frame errors', 'Message errors', 'Attached for']) {
          expect(fact(bare, 'c9217', label)).toEqual(['–']);
        }
      });
    });

    describe('On a result from older firmware', () => {
      it('has no "Device" and no "Registered with"; "SRP host kitchen-plug.default.service.arpa" and the service type still show', () => {
        expect(labels(R, 'c40961')).not.toContain('Device');
        expect(labels(R, 'c40961')).not.toContain('Registered with');
        expect(fact(R, 'c40961', 'SRP host')).toEqual(['kitchen-plug.default.service.arpa']);
        expect(fact(R, 'c40961', 'Services')).toEqual(['Matter _matter._tcp']);
      });
    });

    describe('On markup in vendor strings, host names and TXT values', () => {
      it('keeps it as text in the parts', () => {
        expect(factParts(IR, 'r26', 'Hardware')).toEqual([{ text: '<b>x</b> <i>y</i>' }]);
        expect(factParts(R, 'c34818', 'SRP host')).toEqual([
          { text: '<b>"x"</b>.default.service.arpa', mono: true },
        ]);
        const bold = hostsOf(
          editHost('c6-thread-test', (h) => ({
            ...h,
            services: [svc('<i>n</i>', '_esphomelib._tcp', 6053, 26624, BOLD_TXT)],
          })),
        );
        expect(factParts(bold, 'r25', 'Node name')).toEqual([{ text: '<i>n</i>', mono: true }]);
        const parts = factsOf(bold, 'r25').flatMap((f) => f.lines.flat());
        expect(parts.every((p) => typeof p.text === 'string')).toBe(true);
        expect(parts.some((p) => p.href !== undefined)).toBe(false);
      });
    });
  });

  describe('detailNote', () => {
    describe('On a child without detail under a router with child detail', () => {
      it('is "Details unavailable: its parent didn\'t report it"', () => {
        const result = withRouters((list) => {
          routerAt(list, 0).children?.push({ rloc16: 0x2402, lq_in: 2 });
        });
        const { m, d } = open(result, 'c9218');
        expect(detailNote(m, d)).toBe("Details unavailable: its parent didn't report it");
      });
    });

    describe('On a child under a router without child detail', () => {
      it('is "Details unavailable: its parent didn\'t answer"', () => {
        const { m, d } = open(R, 'c23554');
        expect(detailNote(m, d)).toBe("Details unavailable: its parent didn't answer");
        expect(labels(R, 'c23554')).not.toContain('RSSI');
      });
    });

    describe('On a child with detail, and on a router', () => {
      it('is null', () => {
        const m = modelOf(R);
        expect(detailNote(m, m.byId.get('c9217') as Device)).toBeNull();
        expect(detailNote(m, m.byId.get('r9') as Device)).toBeNull();
      });
    });
  });

  describe('routerColumn', () => {
    describe('On the leader of R', () => {
      it('has the neighbours "Unknown 0x5c00 LQI 2", "This border router LQI 3", "Unknown 0xa000 LQI 1 in / 3 out", each name a part that opens it, each line in its quality\'s tone', () => {
        const { m, d } = open(R, 'r9');
        const col = routerColumn(m, d);
        const lines = col?.neighbours ?? [];
        expect(lines.map(lineText)).toEqual([
          'Unknown 0x5c00 LQI 2',
          'This border router LQI 3',
          'Unknown 0xa000 LQI 1 in / 3 out',
        ]);
        expect(lines.map((l) => l[0]?.device)).toEqual(['r23', 'r34', 'r40']);
        expect(lines.map((l) => l.find((p) => p.text.includes('LQI'))?.tone)).toEqual([
          'warn',
          'ok',
          'fault',
        ]);
      });

      it('lists its children with "Sleepy" or "Always on"', () => {
        const { m, d } = open(R, 'r34');
        const kids = routerColumn(m, d)?.children ?? [];
        expect(kids.map(lineText)).toEqual([
          'Unknown 0x8801 Always on',
          '<b>"x"</b> Sleepy',
          'Unknown 0x8803 Sleepy',
        ]);
        expect(kids.map((l) => l[0]?.device)).toEqual(['c34817', 'c34818', 'c34819']);
      });
    });

    describe('On a link to a stub', () => {
      it('is "LQI 3 in / – out" on the answering side and "LQI – in / 3 out" on the stub\'s', () => {
        const result = withRouters((list) => {
          routerAt(list, 4).links = [{ router_id: 55, lq_in: 3 }];
        });
        const m = modelOf(result);
        const col = (id: string) =>
          (routerColumn(m, m.byId.get(id) as Device)?.neighbours ?? []).map(lineText);
        expect(col('r53')).toEqual(['Unknown 0xdc00 LQI 3 in / – out']);
        expect(col('r55')).toEqual(['Unknown 0xd400 LQI – in / 3 out']);
      });
    });

    describe('On the leader of TR', () => {
      it('adds "15.4 90% · TREL 22%, sends over 15.4" and the muted remark "link quality includes TREL frames" to the board\'s line; the board\'s dialog shows the same on the leader\'s line', () => {
        const m = modelOf(TR);
        const col = (id: string) => routerColumn(m, m.byId.get(id) as Device)?.neighbours ?? [];
        const board = col('r9')[1] as Part[];
        expect(lineText(board)).toBe(
          'This border router LQI 3 15.4 90% · TREL 22%, sends over 15.4 link quality includes TREL frames',
        );
        expect(board.filter((p) => p.tone === 'fault').map((p) => p.text)).toEqual(['22%']);
        expect(board[board.length - 1]).toEqual({
          text: ' link quality includes TREL frames',
          tone: 'muted',
        });
        const leader = col('r34')[0] as Part[];
        expect(lineText(leader)).toBe(
          'Unknown 0x2400 LQI 3 15.4 90% · TREL 22%, sends over 15.4 link quality includes TREL frames',
        );
        expect(col('r9').map(lineText)[0]).toBe('Unknown 0x5c00 LQI 2');
      });
    });

    describe('On a router without links or children', () => {
      it('has ["None"] for that list', () => {
        const { m, d } = open(R, 'r53');
        const col = routerColumn(m, d);
        expect(col?.neighbours.map(lineText)).toEqual(['None']);
        expect(col?.children.map(lineText)).toEqual(['None']);
      });
    });

    describe('On links without a numeric lq_in', () => {
      it('has no line with "undefined" or "NaN"', () => {
        const result = withRouters((list) => {
          routerAt(list, 0).links = [
            { router_id: 23 } as never,
            { router_id: 34, lq_in: '3' } as never,
          ];
          routerAt(list, 4).links = [{ router_id: 55 } as never];
        });
        const m = modelOf(result);
        const texts = m.devices
          .map((d) => routerColumn(m, d))
          .flatMap((c) => (c ? [...c.neighbours, ...c.children] : []))
          .map(lineText);
        expect(texts.length).toBeGreaterThan(0);
        expect(texts.filter((t) => /undefined|NaN/.test(t))).toEqual([]);
        expect(texts).toContain('Unknown 0xdc00 LQI 0 in / – out');
      });
    });

    describe('On an end device', () => {
      it('is null', () => {
        const { m, d } = open(R, 'c9217');
        expect(routerColumn(m, d)).toBeNull();
      });
    });
  });

  describe('rawTables', () => {
    describe('On the ESPHome device', () => {
      it('has two tables; the first has ten rows starting "friendly_name" / "C6 Thread Test" and the caption "c6-thread-test._esphomelib._tcp · port 6053 · from this board"; the second has no rows', () => {
        const { m, d } = open(SV, 'r25');
        const tables = rawTables(m, d);
        expect(tables).toHaveLength(2);
        const [api, web] = tables;
        expect(api?.rows).toHaveLength(10);
        expect(api?.rows[0]).toEqual({
          key: 'friendly_name',
          value: 'C6 Thread Test',
          noValue: false,
        });
        expect(lineText(api?.caption ?? [])).toBe(
          'c6-thread-test._esphomelib._tcp · port 6053 · from this board',
        );
        expect(api?.caption[0]).toEqual({ text: 'c6-thread-test._esphomelib._tcp', mono: true });
        expect(web?.rows).toEqual([]);
      });
    });

    describe('On a proxied record', () => {
      it(`says "from ${HA_BR}"`, () => {
        const { m, d } = open(SV, 'r12');
        expect(lineText(rawTables(m, d)[0]?.caption ?? [])).toBe(
          `CAC23A5DA6E7644C-000000000F4B0B5F._matter._tcp · port 5540 · from ${HA_BR}`,
        );
      });
    });

    describe('On a truncated TXT', () => {
      it('adds "cut short"', () => {
        const cut = hostsOf(
          editHost('FEF6E5E01729FF7F', (h) => ({
            ...h,
            services: (h.services ?? []).map((s) => ({ ...s, txt_truncated: true })),
          })),
        );
        const { m, d } = open(cut, 'r12');
        expect(lineText(rawTables(m, d)[0]?.caption ?? [])).toBe(
          `CAC23A5DA6E7644C-000000000F4B0B5F._matter._tcp · port 5540 · from ${HA_BR} · cut short`,
        );
      });
    });

    describe('On the odd entries', () => {
      it('has the rows "friendly_name" / "<b>Hi</b>", "at" / no value, "bin" / "00ff", "empty" / ""', () => {
        const bold = hostsOf(
          editHost('c6-thread-test', (h) => ({
            ...h,
            services: [svc('c6-thread-test', '_esphomelib._tcp', 6053, 26624, BOLD_TXT)],
          })),
        );
        const { m, d } = open(bold, 'r25');
        expect(rawTables(m, d)[0]?.rows).toEqual([
          { key: 'friendly_name', value: '<b>Hi</b>', noValue: false },
          { key: 'at', value: 'no value', noValue: true },
          { key: 'bin', value: '00ff', noValue: false },
          { key: 'empty', value: '', noValue: false },
        ]);
      });
    });

    describe('On the meshcop record', () => {
      it('shows xp, xa and sb in hex', () => {
        const { m, d } = open(SV, 'r4');
        const rows = rawTables(m, d)
          .flatMap((t) => t.rows)
          .filter((r) => ['xp', 'xa', 'sb'].includes(r.key))
          .map((r) => [r.key, r.value]);
        expect(rows).toEqual([
          ['xp', '5965b57e30c0def4'],
          ['xa', '7e287c8b8b140ee6'],
          ['sb', '000009b1'],
        ]);
      });
    });

    describe('On a device without TXT data', () => {
      it('is []', () => {
        const m = modelOf(R);
        expect(rawTables(m, m.byId.get('r9') as Device)).toEqual([]);
        expect(rawTables(m, m.byId.get('c40961') as Device)).toEqual([]);
      });
    });
  });

  describe('rawButton', () => {
    describe('On closed with 2 tables, and on open', () => {
      it('is "Show raw records (2)", and "Hide raw records"', () => {
        expect(rawButton(false, 2)).toBe('Show raw records (2)');
        expect(rawButton(true, 2)).toBe('Hide raw records');
      });
    });
  });

  describe('pairingNote', () => {
    describe('On a Matter device without a commissionable record', () => {
      it('is the note of B 2.5 item 7', () => {
        const { m, d } = open(SV, 'r12');
        expect(pairingNote(m, d)).toBe(
          'Vendor, product and device type are not in these records: Matter publishes them only while the device is in pairing mode.',
        );
      });
    });

    describe('On an ESPHome device, and on a commissionable Matter device', () => {
      it('is null', () => {
        const esp = open(SV, 'r25');
        expect(pairingNote(esp.m, esp.d)).toBeNull();
        const comm = open(plus('fd87:9b49:8264:1::5001', 20), 'r20');
        expect(pairingNote(comm.m, comm.d)).toBeNull();
      });
    });
  });

  describe('addressView', () => {
    describe('On a device with a routable address', () => {
      it('lists it with its tag and has no note', () => {
        const { m, d } = open(R, 'r34');
        const v = addressView(m, d, false);
        expect(v.lines).toEqual([{ tag: 'Global', addr: '2001:db8:4a2:1::1', internal: false }]);
        expect(v.note).toBeNull();
      });
    });

    describe('On a device without one', () => {
      it('has the warn note "No routable address yet. Hosts on your home network can\'t reach this device."', () => {
        const { m, d } = open(R, 'r9');
        expect(addressView(m, d, false).note).toEqual({
          text: "No routable address yet. Hosts on your home network can't reach this device.",
          tone: 'warn',
        });
      });
    });

    describe('On a device that did not report its addresses', () => {
      it('has the muted note "This device didn\'t report its addresses."', () => {
        const { m, d } = open(R, 'c23553');
        expect(addressView(m, d, false).note).toEqual({
          text: "This device didn't report its addresses.",
          tone: 'muted',
        });
      });
    });

    describe('On internal addresses and showInternal false', () => {
      it('lists none of them and has the toggle "Show internal addresses (mesh-local, RLOC, link-local)"', () => {
        const { m, d } = open(R, 'r9');
        const v = addressView(m, d, false);
        expect(v.lines).toEqual([]);
        expect(v.toggle).toBe('Show internal addresses (mesh-local, RLOC, link-local)');
      });
    });

    describe('On showInternal true', () => {
      it('lists them tagged "Mesh-local", "RLOC", "Link-local" or "Other", and the toggle "Hide internal addresses"; never an ALOC or a multicast address', () => {
        const result = withRouters((list) => {
          routerAt(list, 0).addresses = [
            'fdde:ad00:beef::ff:fe00:2400',
            'fdde:ad00:beef::ff:fe00:fc00',
            'fdde:ad00:beef:0:1234:5678:9abc:def0',
            'ff02::1',
            'fe80::d41a:7c03:f4e2:b918',
            '2001:db9::1',
          ];
        });
        const { m, d } = open(result, 'r9');
        const v = addressView(m, d, true);
        expect(v.lines).toEqual([
          { tag: 'RLOC', addr: 'fdde:ad00:beef::ff:fe00:2400', internal: true },
          { tag: 'Mesh-local', addr: 'fdde:ad00:beef:0:1234:5678:9abc:def0', internal: true },
          { tag: 'Link-local', addr: 'fe80::d41a:7c03:f4e2:b918', internal: true },
          { tag: 'Other', addr: '2001:db9::1', internal: true },
        ]);
        expect(v.toggle).toBe('Hide internal addresses');
      });
    });

    describe('On no internal address', () => {
      it('has no toggle', () => {
        const { m, d } = open(R, 'c34817');
        expect(addressView(m, d, false).toggle).toBeNull();
      });
    });
  });

  describe('canRename', () => {
    describe('On a device with an ext address', () => {
      it('is true', () => {
        expect(canRename(open(R, 'r34').d)).toBe(true);
      });
    });

    describe('On a stub, and on a child without one', () => {
      it('is false', () => {
        expect(canRename(open(R, 'r55').d)).toBe(false);
        expect(canRename(open(R, 'c23554').d)).toBe(false);
      });
    });
  });

  describe('pingSummary', () => {
    describe('On 3 of 4 replies with statistics', () => {
      it('is "3 of 4 replies", "Loss 25%", "min/avg/max 5/7/9 ms"', () => {
        const stats = {
          sent: 4,
          received: 3,
          loss_percent: 25,
          rtt_min: 5,
          rtt_avg: 7,
          rtt_max: 9,
        };
        expect(pingSummary({ statistics: stats }, false)).toEqual([
          '3 of 4 replies',
          'Loss 25%',
          'min/avg/max 5/7/9 ms',
        ]);
      });
    });

    describe('On a sleepy device with no reply', () => {
      it('has the loss line and "Sleepy devices answer when they next wake up." last, and no min/avg/max line', () => {
        expect(
          pingSummary({ statistics: { sent: 4, received: 0, loss_percent: 100 } }, true),
        ).toEqual(['0 of 4 replies', 'Loss 100%', 'Sleepy devices answer when they next wake up.']);
      });
    });

    describe('On statistics with rtt_min only', () => {
      it('shows "–" for the missing figures', () => {
        expect(
          pingSummary(
            { statistics: { sent: 4, received: 1, loss_percent: 75, rtt_min: 5 } },
            false,
          ),
        ).toEqual(['1 of 4 replies', 'Loss 75%', 'min/avg/max 5/–/– ms']);
      });
    });

    describe('On a result without statistics', () => {
      it('counts the replies for both numbers', () => {
        const reply = { from: 'fd00::1', seq: 1, size: 32, rtt: 5, hlim: 64 };
        expect(pingSummary({ replies: [reply, { ...reply, seq: 2 }] }, false)).toEqual([
          '2 of 2 replies',
        ]);
      });
    });
  });
});

describe('banChoice', () => {
  const listed = (ext: string): RouterBans => ({
    active: true,
    capacity: 16,
    bans: [{ ext_address: ext, refused: 0 }],
  });
  const EMPTY: RouterBans = { active: true, capacity: 16, bans: [] };
  const device = (id: string) => open(R, id).d;

  describe('On a router that is not this board and not listed', () => {
    it('is "ban"', () => {
      expect(banChoice(device('r9'), EMPTY, false)).toBe('ban');
    });
  });

  describe('On an awake end device that is not listed', () => {
    it('is "ban"', () => {
      expect(banChoice(device('c34817'), EMPTY, false)).toBe('ban');
    });
  });

  describe('On a listed device', () => {
    it('is "remove"', () => {
      expect(banChoice(device('r9'), listed('d61a7c03f4e2b918'), false)).toBe('remove');
    });

    it('is "remove" when the list spells the address in upper case', () => {
      expect(banChoice(device('r9'), listed('D61A7C03F4E2B918'), false)).toBe('remove');
    });
  });

  describe('On this board', () => {
    it('is null', () => {
      expect(banChoice(device('r34'), EMPTY, false)).toBeNull();
    });
  });

  describe('On a sleepy end device', () => {
    it('is null', () => {
      expect(banChoice(device('c9217'), EMPTY, false)).toBeNull();
    });
  });

  describe('On a device without an extended address', () => {
    it('is null', () => {
      expect(banChoice(device('c23554'), EMPTY, false)).toBeNull();
      expect(banChoice(device('r55'), EMPTY, false)).toBeNull();
    });
  });

  describe('On a board without the route', () => {
    it('is null, even for a device on a list', () => {
      expect(banChoice(device('r9'), listed('d61a7c03f4e2b918'), true)).toBeNull();
      expect(banChoice(device('r9'), EMPTY, true)).toBeNull();
    });
  });

  describe('On a list that was not read', () => {
    it('is null', () => {
      expect(banChoice(device('r9'), null, false)).toBeNull();
    });
  });
});

describe('banRouterId', () => {
  describe('On a router of a live result', () => {
    it('is its router ID', () => {
      expect(banRouterId(open(R, 'r9').d, true)).toBe(9);
    });
  });

  describe('On a router of a saved result', () => {
    it('is undefined', () => {
      expect(banRouterId(open(R, 'r9').d, false)).toBeUndefined();
    });
  });

  describe('On an end device', () => {
    it('is undefined, live or not', () => {
      expect(banRouterId(open(R, 'c34817').d, true)).toBeUndefined();
      expect(banRouterId(open(R, 'c34817').d, false)).toBeUndefined();
    });
  });
});

describe('isLiveScan', () => {
  const NOW = 1_000_000_000;
  const fresh = { live: true, visit: 3 };

  describe('On a scan of this visit that ended a moment ago', () => {
    it('is live', () => {
      expect(isLiveScan(fresh, 3, NOW - 1000, NOW)).toBe(true);
    });
    it('is live at exactly the age limit', () => {
      expect(isLiveScan(fresh, 3, NOW - LIVE_SCAN_MAX_AGE_MS, NOW)).toBe(true);
    });
  });

  describe('On a scan older than the age limit', () => {
    it('is not live', () => {
      expect(isLiveScan(fresh, 3, NOW - LIVE_SCAN_MAX_AGE_MS - 1, NOW)).toBe(false);
    });
  });

  describe('On a scan of an earlier visit', () => {
    it('is not live', () => {
      expect(isLiveScan(fresh, 4, NOW - 1000, NOW)).toBe(false);
    });
  });

  describe('On a saved result', () => {
    it('is not live', () => {
      expect(isLiveScan({ live: false, visit: 3 }, 3, NOW - 1000, NOW)).toBe(false);
    });
  });

  describe('On no result', () => {
    it('is not live', () => {
      expect(isLiveScan(null, 3, NOW, NOW)).toBe(false);
    });
  });

  describe('On an end time in the future (the clock moved back)', () => {
    it('is not live', () => {
      expect(isLiveScan(fresh, 3, NOW + 1000, NOW)).toBe(false);
    });
  });

  it('names the limit as 5 minutes', () => {
    expect(LIVE_SCAN_MAX_AGE_MS).toBe(300_000);
  });
});
