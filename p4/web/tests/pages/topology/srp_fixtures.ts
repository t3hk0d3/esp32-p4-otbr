// SRP hosts, TXT records and stack strings of the old page's tests (tools/tests/test_topology_page.py, lines
// 173-268 and BOLD_TXT), described in B 6.1. The TXT records are rebuilt from the keys and values recorded on
// 2026-11-04 on ha-thread-bbc1: the ESPHome test device (this board's SRP server), a Matter device on two fabrics and
// the HA border router's meshcop record. HOMEKIT_TXT, MATTERC_TXT, ICD_TXT, ODD_TXT and BOLD_TXT are synthetic.

import type { SrpHost, SrpService } from '../../../src/api/types';
import type { Device } from '../../../src/pages/topology/model';

/** Base64 of TXT RDATA (length-prefixed strings) built from `key=value` entries (text, or raw bytes). */
export function txt(...entries: (string | number[])[]): string {
  const raw: number[] = [];
  for (const e of entries) {
    const b = typeof e === 'string' ? [...new TextEncoder().encode(e)] : e;
    raw.push(b.length, ...b);
  }
  return btoa(String.fromCharCode(...raw));
}

/** The bytes of `prefix` followed by the bytes of a hex string. */
export function withHex(prefix: string, hex: string): number[] {
  const out = [...new TextEncoder().encode(prefix)];
  for (let i = 0; i < hex.length; i += 2) out.push(Number.parseInt(hex.slice(i, i + 2), 16));
  return out;
}

export const ESPHOME_TXT = txt(
  'friendly_name=C6 Thread Test',
  'version=2026.7.4',
  'platform=ESP32',
  'board=esp32-c6-devkitc-1',
  'network=thread',
  'mac=acebe60bffa4',
  'project_name=esp32otbr.srp-probe',
  'project_version=0.1',
  'config_hash=e89f8cd1',
  'api_encryption=Noise_NNpsk0_25519_ChaChaPoly_SHA256',
);
export const MATTER_TXT = txt('SII=800', 'SAI=2000', 'SAT=4000');
export const MATTER_T_TXT = txt('SII=800', 'SAI=2000', 'SAT=4000', 'T=0');
export const MESHCOP_TXT = txt(
  'rv=1',
  'nn=ha-thread-bbc1',
  withHex('xp=', '5965b57e30c0def4'),
  'tv=1.4.0',
  withHex('xa=', '7e287c8b8b140ee6'),
  withHex('sb=', '000009b1'),
  'vn=Home Assistant',
  'mn=OpenThread Border Router',
);
export const HOMEKIT_TXT = txt(
  'c#=3',
  'ff=0',
  'id=AA:BB:CC:DD:EE:FF',
  'md=Eve Energy 20EBO8301',
  'pv=1.1',
  's#=1',
  'sf=0',
  'ci=7',
);
export const MATTERC_TXT = txt(
  'D=3840',
  'CM=1',
  'VP=4447+40961',
  'DT=266',
  'DN=Smart Plug',
  'SII=5000',
  'SAI=300',
);
export const ICD_TXT = txt('SII=5000', 'SAI=300', 'SAT=4000', 'ICD=1');
export const ODD_TXT = txt('at', '=nokey', 'empty=', 'name=<b>x</b>');
export const BOLD_TXT = txt('friendly_name=<b>Hi</b>', 'at', withHex('bin=', '00ff'), 'empty=');

export const STACK_SL = 'SL-OPENTHREAD/2.4.2.0_GitHub-7074a43e4; EFR32; Oct 30 2024 14:04';
export const STACK_ESP = 'openthread-esp32/fff9895c-b678a4f; esp32c6;  2026-11-03 21:47:25';
export const STACK_POSIX = 'OPENTHREAD/cb18e0f; POSIX; Oct  6 2026 20:28:48';

export function svc(
  instance: string,
  type: string,
  port: number,
  source: number,
  txtData: string,
): SrpService {
  return { instance, type, port, source, txt: txtData, txt_truncated: false };
}

// 0x1000 is the HA border router: its meshcop host (LAN address, from its discovery proxy) and its own SRP host
// registered with this board. 0x3000 is a Matter device registered with the HA server (host name = ext address).
export const HOSTS: SrpHost[] = [
  {
    name: 'homeassistant',
    addresses: ['fdaa:20::69'],
    source: 4096,
    ttl_s: 10,
    services: [
      svc(
        'Home Assistant OpenThread Border Router #0EE6',
        '_meshcop._udp',
        49154,
        4096,
        MESHCOP_TXT,
      ),
    ],
  },
  {
    name: 'c6-thread-test',
    addresses: ['fd87:9b49:8264:1:c158:979b:6560:a15f'],
    source: 26624,
    lease_s: 7012,
    services: [
      svc('c6-thread-test', '_esphomelib._tcp', 6053, 26624, ESPHOME_TXT),
      svc('c6-thread-test', '_http._tcp', 80, 26624, ''),
    ],
  },
  {
    name: 'FEF6E5E01729FF7F',
    addresses: ['fd87:9b49:8264:1:69d5:55aa:6eff:e014'],
    source: 4096,
    ttl_s: 2940,
    services: [
      svc('CAC23A5DA6E7644C-000000000F4B0B5F', '_matter._tcp', 5540, 4096, MATTER_TXT),
      svc('3E5D425037C4F971-0000000000000003', '_matter._tcp', 5540, 4096, MATTER_T_TXT),
    ],
  },
  {
    name: 'homeassistant-otbr',
    addresses: ['fd87:9b49:8264:1:aaaa::1000'],
    source: 26624,
    lease_s: 5000,
    services: [],
  },
  {
    name: 'eve-energy-1a2b',
    addresses: ['fd87:9b49:8264:1::4c01'],
    source: 26624,
    lease_s: 5000,
    services: [svc('Eve Energy 1A2B', '_hap._udp', 5001, 26624, HOMEKIT_TXT)],
  },
  {
    name: '0E1F2A3B4C5D6E7F',
    addresses: ['fd87:9b49:8264:1::5001'],
    source: 26624,
    lease_s: 100,
    services: [svc('5F3A1B2C3D4E5F60', '_matterc._udp', 5540, 26624, MATTERC_TXT)],
  },
  {
    name: 'A1B2C3D4E5F60718',
    addresses: ['fd87:9b49:8264:1::5002'],
    source: 26624,
    lease_s: 100,
    services: [svc('CAC23A5DA6E7644C-0000000000000009', '_matter._tcp', 5540, 26624, ICD_TXT)],
  },
  {
    name: 'printer',
    addresses: ['fd87:9b49:8264:1::7001'],
    source: 26624,
    lease_s: 100,
    services: [svc('Printer', '_ipp._tcp', 631, 26624, txt('rp=ipp/print'))],
  },
  {
    name: 'esp-otbr',
    addresses: ['fd87:9b49:8264:1::6800'],
    source: 26624,
    lease_s: 100,
    services: [],
  },
];

/** A router as `devices()` builds it; `extra` overrides any field. */
export function dev(
  id: string,
  rloc16: number,
  ext: string,
  addrs: string[],
  extra: Partial<Device> = {},
): Device {
  return {
    id,
    kind: 'router',
    rloc16,
    ext,
    routerId: rloc16 >> 10,
    parentId: null,
    thisBoard: false,
    leader: false,
    borderRouter: false,
    otherBr: false,
    sleepy: false,
    responded: true,
    detail: true,
    child: null,
    addrs,
    addrsReported: true,
    version: null,
    mode: null,
    info: null,
    ...extra,
  };
}

export const DEVS: Device[] = [
  dev('r1', 0x6400, '4eeb2e6a619150e3', ['fd87:9b49:8264:1:c158:979b:6560:a15f']),
  dev('r2', 0x3000, 'fef6e5e01729ff7f', ['fdde:ad00:beef::ff:fe00:3000']),
  dev('r3', 0x1000, '7e287c8b8b140ee6', ['fd87:9b49:8264:1:aaaa::1000']),
  dev('r4', 0x4c00, 'c100000000004c00', ['fd87:9b49:8264:1::4c01']),
  dev('r5', 0x5c00, 'aa00000000005c00', []),
  dev('r6', 0x6800, 'bb00000000006800', ['fd87:9b49:8264:1::6800'], { thisBoard: true }),
  dev('r7', 0x7000, 'cc00000000007000', ['fd87:9b49:8264:1::7001']),
];

/** The fixture host named `name`. */
export function host(name: string): SrpHost {
  const h = HOSTS.find((x) => x.name === name);
  if (!h) throw new Error(`no fixture host ${name}`);
  return h;
}

/** The fixture device with id `id`. */
export function dv(id: string): Device {
  const d = DEVS.find((x) => x.id === id);
  if (!d) throw new Error(`no fixture device ${id}`);
  return d;
}
