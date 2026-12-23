// Answers of a healthy board for the Overview tests: Thread router on the C6, Zigbee off, single Ethernet.
import type {
  DeviceChannels,
  DeviceDiag,
  DeviceNames,
  DeviceNetwork,
  DeviceRouting,
  DeviceStatus,
  DeviceTopology,
  DeviceUpdate,
  DeviceZigbee,
  TopologyChild,
} from '../../../src/api/types';
import { ROLES } from '../../../src/lib/network_roles';
import type { OverviewData } from '../../../src/pages/overview/logic';

export const STATUS: DeviceStatus = {
  mode: 'BR_RUNNING',
  app: { version: '0.7.0', slot: 0 },
  zigbee_channel: null,
  otbr_channel: 'builtin-c6',
  fault_reason: null,
  storage_ok: true,
  eth: { ipv4: '192.168.1.117', ipv6: ['fe80::1'] },
  pd: { state: 'running', prefix: '2001:db8:c7:aa10::/64' },
  sniffer: { active: false, ended_by_fault: false, channel: 0, frames: 0, drops: 0 },
  uptime_s: 29940,
  thread: {
    role: 'router',
    network_name: 'ha-thread-bbc1',
    channel: 15,
    pan_id: '0xbbc1',
    ext_pan_id: '5965b57e30c0def4',
  },
};

export const NETWORK: DeviceNetwork = {
  mode: 'single',
  active: { vlans: [{ vlan: 0, ipv4: { dhcp: true }, roles: [...ROLES] }], trel: true },
  trial: null,
  interfaces: [
    {
      name: 'eth',
      vlan: 0,
      link: true,
      ipv4: '192.168.1.117',
      ipv6: ['fe80::1'],
      roles: [...ROLES],
    },
  ],
};

/** Issue 83: Admin, Thread management and Zigbee on VLAN 10 (DHCP), the backbone, RCP proxy and USB/IP on VLAN 20. */
export const ISSUE83: DeviceNetwork = {
  mode: 'split',
  active: {
    vlans: [
      { vlan: 10, ipv4: { dhcp: true }, roles: ['admin', 'thread-mgmt', 'zigbee'] },
      { vlan: 20, ipv4: { dhcp: false }, roles: ['thread-backbone', 'rcp-proxy', 'usb-ip'] },
    ],
    trel: true,
  },
  trial: null,
  interfaces: [
    {
      name: 'mgmt',
      vlan: 10,
      link: true,
      ipv4: '10.0.10.5',
      roles: ['admin', 'thread-mgmt', 'zigbee'],
    },
    {
      name: 'thread_bb',
      vlan: 20,
      link: true,
      ipv4: '10.0.20.7',
      roles: ['thread-backbone', 'rcp-proxy', 'usb-ip'],
    },
  ],
};

export const NAMES: DeviceNames = {
  hostname: 'esp-otbr-d2cafc',
  hostname_default: 'esp-otbr-d2cafc',
  hostname_live: 'esp-otbr-d2cafc',
  ha_name_follows_hostname: true,
  ha_name: '',
  ha_name_effective: 'esp-otbr-d2cafc',
  http_advert: false,
  http_advert_available: true,
  dhcp_name: '',
  dhcp_name_default: 'esp-otbr',
  mode: 'single',
};

function channel(id: string, kind: 'builtin' | 'usb', mode: string) {
  return {
    id,
    kind,
    label: id === 'builtin-c6' ? 'ESP32-C6 (built-in)' : id,
    mode,
    stored_mode: mode,
    state: 'running',
    error: null,
    channel_state: 'running',
    channel_reason: null,
    mode_state: null,
    mode_reason: null,
  };
}

/** /device/channels: the C6 in the given mode plus the given (id, mode) USB channels. */
export function channels(c6 = 'otbr', ...usb: [string, string][]): DeviceChannels {
  return {
    available_modes: ['off', 'otbr', 'ziggurat', 'rcp-proxy'],
    usbip: false,
    channels: [
      channel('builtin-c6', 'builtin', c6),
      ...usb.map(([id, mode]) => channel(id, 'usb', mode)),
    ],
    modes: [],
  };
}

export const DIAG: DeviceDiag = {
  uptime_s: 29940,
  reset_reason: 'software',
  chip_temperature_c: 37.5,
  cpu: [
    { core: 0, load_pct: { '1s': 1.1, '10s': 1.2, '60s': 1.0 } },
    { core: 1, load_pct: { '1s': 1.5, '10s': 1.4, '60s': 1.3 } },
  ],
  memory: { internal: { free: 418713 }, psram: { free: 31666995 } },
};

/** A done scan with `routers` routers carrying `children` children in all. */
export function topology(routers = 5, children = 11): DeviceTopology {
  const list = Array.from({ length: routers }, (_, i) => ({
    router_id: i,
    children: [] as TopologyChild[],
  }));
  for (let c = 0; c < children; c += 1) list[c % routers]?.children?.push({ rloc16: c + 1 });
  return { state: 'done', age_s: 40, result: { routers: list, network: {} } };
}

export const ROUTING: DeviceRouting = {
  method: 'pd',
  omr: { mode: 'auto', prefix: null },
  announce_ula: false,
};

export const ZIGBEE: DeviceZigbee = {
  channel: 'usb-10c4-ea60-1',
  firmware: 'ziggurat',
  state: 'running',
  reason: '',
  client: { address: '192.168.1.20', since: 1800000000 },
  last_client: null,
  radio: {
    channel: 20,
    pan_id: 4660,
    short_address: 0,
    extended_address: '00124b0001020304',
    tx_power_dbm: 10,
  },
  counters: {} as DeviceZigbee['counters'],
  heap: { current: 0, peak: 0 },
  started: 0,
};

export const UPDATE = {
  state: 'done',
  release: { tag: 'v0.8.0', app: '0.8.0', rcp: null, url: 'x' },
  running: { app: '0.7.0', rcp: null },
  available: true,
} as unknown as DeviceUpdate;

/** Every answer of a healthy board; `patch` replaces whole answers. */
export function data(patch: Partial<OverviewData> = {}): OverviewData {
  return {
    status: STATUS,
    network: NETWORK,
    zigbee: null,
    update: null,
    names: NAMES,
    channels: channels('otbr', ['usb-10c4-ea60-1', 'ziggurat']),
    diag: DIAG,
    topology: topology(),
    routing: ROUTING,
    ...patch,
  };
}

/** The status with some fields replaced. */
export function st(patch: Partial<DeviceStatus>): DeviceStatus {
  return { ...STATUS, ...patch };
}

/** Nothing read yet. */
export const NOTHING: OverviewData = {
  status: null,
  network: null,
  zigbee: null,
  update: null,
  names: null,
  channels: null,
  diag: null,
  topology: null,
  routing: null,
};
