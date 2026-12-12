// Scan results of the old page's tests (tools/tests/test_topology_page.py, FIXTURE), described in B 6.1.
// R: this board 0x8800 is a router; 0xd400 is another border router and the REED 0x5c01 didn't report its addresses.
// B: the same mesh with this board as the child 0xa002. M: the real mesh of 2026-11-03 (made-up identifiers).
// SH: the mesh of the 2026-11-03 screenshots. TR: R with the transport of this board's links.
// SV: four routers with the SRP hosts of srp_fixtures.ts and two SRP servers (test file, SV_FIXTURE).
// IR: SV with device info on every router and four children of router 25 (test file, INFO_RESULT).

import type {
  SrpHost,
  SrpServer,
  TopologyChild,
  TopologyNetwork,
  TopologyResult,
  TopologyRouter,
} from '../../../src/api/types';
import { HOSTS, STACK_ESP, STACK_POSIX, STACK_SL } from './srp_fixtures';

const mode = (rx: boolean, fullThreadDevice = false, fullNetworkData = false) => ({
  rx_on_when_idle: rx,
  full_thread_device: fullThreadDevice,
  full_network_data: fullNetworkData,
});

const detail = {
  timeout_s: 240,
  age_s: 12,
  connected_s: 86400,
  rssi_avg: -61,
  rssi_last: -63,
  link_margin_db: 39,
  frame_error_pct: 0.4,
  message_error_pct: 0.0,
  version: 4,
  csl: false,
};

export const NET: TopologyNetwork = {
  name: 'MyThread',
  channel: 15,
  partition_id: 1243556871,
  leader_router_id: 9,
  mesh_local_prefix: 'fdde:ad00:beef::/64',
  this_rloc16: 0x8800,
  omr_prefixes: ['2001:db8:4a2:1::/64', 'fd7a:91c3:22e0:1::/64'],
};

export const SRP: SrpHost[] = [
  {
    name: 'kitchen-plug',
    addresses: ['2001:db8:4a2:1:2be4:6c19:a0f7:3381'],
    services: [{ instance: 'kitchen-plug', type: '_matter._tcp' }],
  },
  { name: '<b>"x"</b>', addresses: ['fd7a:91c3:22e0:1::77'], services: [] },
];

/** The routers of R, fresh on every call so a fixture can change its copy. */
export function routers(): TopologyRouter[] {
  return [
    {
      rloc16: 0x2400,
      router_id: 9,
      ext_address: 'd61a7c03f4e2b918',
      version: 5,
      leader: true,
      this_device: false,
      border_router: false,
      links: [
        { router_id: 34, lq_in: 3 },
        { router_id: 23, lq_in: 2 },
        { router_id: 40, lq_in: 1 },
      ],
      addresses: [
        'fdde:ad00:beef::ff:fe00:2400',
        'fdde:ad00:beef::ff:fe00:fc00',
        'fe80::d41a:7c03:f4e2:b918',
      ],
      responded: true,
      children_detail: true,
      children: [
        {
          rloc16: 0x2401,
          ext_address: '1c88f02ab4d6e5a3',
          mode: mode(false),
          lq_in: 3,
          ...detail,
          addresses: ['fdde:ad00:beef::1c88:f02a:b4d6'],
        },
      ],
    },
    {
      rloc16: 0x5c00,
      router_id: 23,
      ext_address: 'aa00000000005c00',
      version: 5,
      leader: false,
      this_device: false,
      border_router: false,
      links: [
        { router_id: 9, lq_in: 2 },
        { router_id: 34, lq_in: 3 },
        { router_id: 99, lq_in: 1 },
      ],
      addresses: ['fdde:ad00:beef::ff:fe00:5c00'],
      responded: true,
      children_detail: false,
      children: [
        { rloc16: 0x5c02, mode: mode(false), lq_in: 2, addresses: [] },
        {
          rloc16: 0x5c01,
          mode: mode(true, true),
          lq_in: 3,
          addresses: [],
          addresses_reported: false,
        },
      ],
    },
    {
      rloc16: 0x8800,
      router_id: 34,
      ext_address: 'bb00000000008800',
      version: 5,
      leader: false,
      this_device: true,
      border_router: true,
      links: [
        { router_id: 9, lq_in: 3 },
        { router_id: 40, lq_in: 2 },
      ],
      addresses: ['fdde:ad00:beef::ff:fe00:8800', '2001:db8:4a2:1::1'],
      responded: true,
      children_detail: true,
      children: [
        {
          rloc16: 0x8801,
          ext_address: 'c100000000008801',
          mode: mode(true),
          lq_in: 3,
          ...detail,
          addresses: ['2001:db8:4a2:1::8801'],
        },
        {
          rloc16: 0x8802,
          ext_address: 'c100000000008802',
          mode: mode(false),
          lq_in: 2,
          ...detail,
          addresses: ['fd7a:91c3:22e0:1::77'],
        },
        {
          rloc16: 0x8803,
          ext_address: 'c100000000008803',
          mode: mode(false),
          lq_in: 1,
          ...detail,
          addresses: ['fdde:ad00:beef::8803:1', 'fe80::1'],
        },
      ],
    },
    {
      rloc16: 0xa000,
      router_id: 40,
      ext_address: 'dd0000000000a000',
      version: 5,
      leader: false,
      this_device: false,
      border_router: false,
      links: [
        { router_id: 9, lq_in: 3 },
        { router_id: 34, lq_in: 2 },
      ],
      addresses: ['fdde:ad00:beef::ff:fe00:a000'],
      responded: true,
      children_detail: true,
      children: [
        {
          rloc16: 0xa001,
          ext_address: 'e1000000000a0001',
          mode: mode(false),
          lq_in: 3,
          ...detail,
          addresses: ['2001:db8:4a2:1:2be4:6c19:a0f7:3381'],
        },
      ],
    },
    {
      rloc16: 0xd400,
      router_id: 53,
      ext_address: 'ee0000000000d400',
      leader: false,
      this_device: false,
      border_router: true,
      links: [],
      addresses: ['fdde:ad00:beef::ff:fe00:d400'],
      responded: true,
      children_detail: true,
      children: [],
    },
    { rloc16: 0xdc00, router_id: 55, responded: false },
  ];
}

/** Router `index` of a router list; the fixtures below know their lists. */
function at(list: TopologyRouter[], index: number): TopologyRouter {
  const r = list[index];
  if (!r) throw new Error(`no router ${index}`);
  return r;
}

export const R: TopologyResult = {
  partial: true,
  network: NET,
  routers: routers(),
  srp_hosts: SRP,
};

export const B: TopologyResult = (() => {
  const r = routers();
  at(r, 2).this_device = false;
  at(r, 2).border_router = false;
  at(r, 3).children?.push({
    rloc16: 0xa002,
    ext_address: 'e1000000000a0002',
    mode: mode(true),
    lq_in: 3,
    ...detail,
    addresses: ['2001:db8:4a2:1::a002'],
  });
  return { partial: false, network: { ...NET, this_rloc16: 0xa002 }, routers: r, srp_hosts: SRP };
})();

export const M: TopologyResult = {
  partial: false,
  srp_hosts: [],
  network: { ...NET, leader_router_id: 57, this_rloc16: 0x3400 },
  routers: [
    {
      rloc16: 0x1000,
      router_id: 4,
      ext_address: 'a100000000001000',
      version: 5,
      leader: false,
      this_device: false,
      border_router: true,
      links: [
        { router_id: 13, lq_in: 3 },
        { router_id: 57, lq_in: 1 },
        { router_id: 12, lq_in: 1 },
      ],
      addresses: ['fdde:ad00:beef::ff:fe00:1000'],
      responded: true,
      children_detail: true,
      children: [],
    },
    {
      rloc16: 0x3000,
      router_id: 12,
      ext_address: 'a100000000003000',
      version: 5,
      leader: false,
      this_device: false,
      border_router: false,
      links: [{ router_id: 4, lq_in: 1 }],
      addresses: ['fdde:ad00:beef::ff:fe00:3000'],
      responded: true,
      children_detail: true,
      children: [],
    },
    {
      rloc16: 0x3400,
      router_id: 13,
      ext_address: 'a100000000003400',
      version: 5,
      leader: false,
      this_device: true,
      border_router: true,
      links: [
        { router_id: 4, lq_in: 3 },
        { router_id: 57, lq_in: 3 },
      ],
      addresses: ['fdde:ad00:beef::ff:fe00:3400'],
      responded: true,
      children_detail: true,
      children: [
        {
          rloc16: 0x3401,
          ext_address: 'a100000000003401',
          mode: mode(true, true, true),
          lq_in: 3,
          ...detail,
          addresses: [],
          addresses_reported: false,
        },
      ],
    },
    {
      rloc16: 0xe400,
      router_id: 57,
      ext_address: 'a10000000000e400',
      version: 5,
      leader: true,
      this_device: false,
      border_router: false,
      links: [
        { router_id: 13, lq_in: 3 },
        { router_id: 4, lq_in: 2 },
      ],
      addresses: ['fdde:ad00:beef::ff:fe00:e400'],
      responded: true,
      children_detail: true,
      children: [],
    },
  ],
};

const kid = (rloc16: number): TopologyChild => ({
  rloc16,
  ext_address: `f${rloc16.toString(16).padStart(15, '0')}`,
  mode: mode(false),
  lq_in: 3,
  ...detail,
  addresses: [],
});

const srouter = (
  rloc16: number,
  routerId: number,
  links: [number, number][],
  kids: number[],
  extra: Partial<TopologyRouter> = {},
): TopologyRouter => ({
  rloc16,
  router_id: routerId,
  ext_address: rloc16.toString(16).padStart(16, '0'),
  version: 5,
  leader: false,
  this_device: false,
  border_router: false,
  addresses: [],
  responded: true,
  children_detail: true,
  links: links.map(([id, lq]) => ({ router_id: id, lq_in: lq })),
  children: kids.map(kid),
  ...extra,
});

export const SH: TopologyResult = {
  partial: false,
  srp_hosts: [],
  network: { ...NET, leader_router_id: 9, this_rloc16: 0x8800 },
  routers: [
    srouter(
      0x2400,
      9,
      [
        [34, 3],
        [23, 2],
        [40, 3],
      ],
      [0x2401],
      { leader: true },
    ),
    srouter(
      0x5c00,
      23,
      [
        [9, 2],
        [34, 3],
      ],
      [0x5c01, 0x5c02],
    ),
    srouter(
      0x8800,
      34,
      [
        [9, 3],
        [23, 3],
        [40, 2],
      ],
      [0x8801, 0x8802, 0x8803],
      { this_device: true, border_router: true },
    ),
    srouter(
      0xa000,
      40,
      [
        [9, 3],
        [34, 2],
      ],
      [0xa001, 0xa002],
    ),
  ],
};

export const TR: TopologyResult = (() => {
  const r = routers();
  at(r, 2).links = [
    { router_id: 9, lq_in: 3, transport: { ieee802154: 230, trel: 55 } },
    { router_id: 40, lq_in: 2, transport: { ieee802154: null, trel: 255 } },
  ];
  return { ...R, partial: false, routers: r };
})();

// The old fixture's servers also carry `address` and `port`; SrpServer has no such fields, so they are left out.
const SERVERS: SrpServer[] = [
  { rloc16: 0x6800, this_board: true, state: 'answered', hosts: 4 },
  { rloc16: 0x1000, this_board: false, state: 'answered', hosts: 2 },
];

const sr = (id: number, rloc16: number, ext: string, addrs: string[], extra = {}) =>
  srouter(rloc16, id, [[26, 3]], [], { ext_address: ext, addresses: addrs, ...extra });

export const SV: TopologyResult = {
  partial: false,
  srp_hosts: HOSTS,
  srp_servers: SERVERS,
  network: {
    ...NET,
    mesh_local_prefix: 'fdde:ad00:beef::/64',
    omr_prefixes: ['fd87:9b49:8264:1::/64'],
    leader_router_id: 4,
    this_rloc16: 0x6800,
  },
  routers: [
    sr(4, 0x1000, '7e287c8b8b140ee6', ['fd87:9b49:8264:1:aaaa::1000'], {
      leader: true,
      border_router: true,
    }),
    sr(12, 0x3000, 'fef6e5e01729ff7f', []),
    sr(25, 0x6400, '4eeb2e6a619150e3', ['fd87:9b49:8264:1:c158:979b:6560:a15f']),
    srouter(
      0x6800,
      26,
      [
        [4, 3],
        [12, 3],
        [25, 3],
      ],
      [],
      {
        ext_address: 'bb00000000006800',
        addresses: ['fd87:9b49:8264:1::6800'],
        this_device: true,
        border_router: true,
      },
    ),
  ],
};

const infoChild = (rloc16: number, ext: string, rx: boolean, state: string): TopologyChild => ({
  rloc16,
  ext_address: ext,
  mode: { rx_on_when_idle: rx },
  lq_in: 3,
  addresses: [],
  info: { state },
});

export const IR: TopologyResult = (() => {
  const r = structuredClone(SV.routers);
  at(r, 0).info = {
    state: 'answered',
    eui64: '8c73dafffe952cfb',
    vendor_name: 'Home Assistant',
    vendor_model: 'OpenThread Border Router',
    thread_stack_version: STACK_POSIX,
    vendor_app_url: 'https://example.com/ha',
  };
  at(r, 1).info = { state: 'answered', thread_stack_version: STACK_SL };
  at(r, 2).info = {
    state: 'answered',
    vendor_name: 'RD:',
    thread_stack_version: STACK_ESP,
    vendor_app_url: 'javascript:alert(1)',
  };
  at(r, 3).info = { state: 'answered', vendor_name: '<b>x</b>', vendor_model: '<i>y</i>' };
  at(r, 2).children = [
    infoChild(0x6401, 'acebe6fffe0bffa4', false, 'no_answer'),
    infoChild(0x6402, 'acebe6fffe0bffa5', true, 'no_answer'),
    infoChild(0x6403, 'acebe6fffe0bffa6', true, 'cut_short'),
    infoChild(0x6404, 'acebe6fffe0bffa7', true, 'not_asked'),
  ];
  return { ...SV, routers: r };
})();
