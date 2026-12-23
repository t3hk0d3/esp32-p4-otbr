import type {
  DeviceNetwork,
  DeviceStatus,
  DeviceThread,
  IpAddr,
  NodeInfo,
} from '../../../src/api/types';

export const STATUS: DeviceStatus = {
  mode: 'BR_RUNNING',
  app: { version: '0.7.0', slot: 0 },
  zigbee_channel: null,
  otbr_channel: 'builtin-c6',
  fault_reason: null,
  thread: {
    role: 'router',
    network_name: 'MyHome',
    channel: 15,
    pan_id: '0x1234',
    ext_pan_id: '5965b57e30c0def4',
  },
};

export const PROPS: Record<string, string> = {
  'Network:Name': 'MyHome',
  'Thread:Role': 'router',
  'RCP:Channel': '15',
  'RCP:TxPower': '20 dBm',
  'Network:PANID': '0x1234',
  'Network:XPANID': '5965b57e30c0def4',
  'Network:PartitionID': '1234567',
  'OpenThread:Version': 'openthread-esp32/abc',
  'RCP:EUI64': 'd885acfffef9cb4c',
  'Network:BorderAgentID': '0011223344556677',
  'OpenThread:PSKc': 'ffeeddccbbaa99887766554433221100',
  'IPv6:RoutingLocalAddress': 'fdde:ad00:beef:0:0:ff:fe00:7800',
};

export const ADDRESSES: IpAddr[] = [
  {
    address: 'fdde:ad00:beef:0:0:ff:fe00:fc00',
    prefixLength: 64,
    origin: 'thread',
    preferred: true,
  },
  { address: 'fd11:22::1', prefixLength: 64, origin: 'slaac', preferred: false },
];

/** This board at weight 73 (base 65, adjustment +8). */
export const THREAD: DeviceThread = {
  leader_weight_adjustment: 8,
  leader_weight: 73,
  leader_weight_base: 65,
};

/** A router under leader 0x2c00, whose weight is 65. */
export const NODE: NodeInfo = {
  state: 'router',
  networkName: 'MyHome',
  leaderData: { weighting: 65, leaderRouterId: 11 },
};

export const gui = (result: unknown) => ({ error: 0, result, message: 'OK' });
export const json = (body: unknown, code = 200) =>
  new Response(JSON.stringify(body), { status: code });

/** Split mode: management on VLAN 10, the Thread backbone on VLAN 20 with a static address. */
export const SPLIT: DeviceNetwork = {
  mode: 'split',
  active: {
    vlans: [
      { vlan: 10, ipv4: { dhcp: true }, roles: ['admin', 'rcp-proxy', 'usb-ip', 'zigbee'] },
      { vlan: 20, ipv4: { dhcp: false }, roles: ['thread-mgmt', 'thread-backbone', 'rcp-proxy'] },
    ],
  },
  interfaces: [
    { name: 'mgmt', vlan: 10, link: true, ipv4: '10.0.0.5' },
    { name: 'thread_bb', vlan: 20, link: true, ipv4: '10.0.20.7' },
  ],
};

/** Issue 83: Admin, Thread management and Zigbee on untagged DHCP, the backbone on VLAN 20 (static). */
export const ISSUE83: DeviceNetwork = {
  mode: 'split',
  active: {
    vlans: [
      { vlan: 0, ipv4: { dhcp: true }, roles: ['admin', 'thread-mgmt', 'zigbee'] },
      { vlan: 20, ipv4: { dhcp: false }, roles: ['thread-backbone', 'rcp-proxy', 'usb-ip'] },
    ],
  },
  interfaces: [
    {
      name: 'mgmt',
      vlan: 0,
      link: true,
      ipv4: '10.0.0.5',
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
