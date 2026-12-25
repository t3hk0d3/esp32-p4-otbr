import type {
  DeviceNetwork,
  DeviceStatus,
  NetworkConfig,
  Role,
  TrelStatus,
} from '../../../src/api/types';
import type { Draft, VlanDraft } from '../../../src/pages/ethernet/logic';
import { STATUS } from '../overview/fixtures';

const ALL_ROLES: Role[] = [
  'admin',
  'thread-mgmt',
  'thread-backbone',
  'rcp-proxy',
  'usb-ip',
  'zigbee',
];
/** Today's split: the management side and the Thread side. */
export const MGMT_ROLES: Role[] = ['admin', 'rcp-proxy', 'usb-ip', 'zigbee'];
export const BB_ROLES: Role[] = ['thread-mgmt', 'thread-backbone', 'rcp-proxy'];

export const NETWORK_CFG: NetworkConfig = {
  vlans: [{ vlan: 0, ipv4: { dhcp: true }, roles: ALL_ROLES }],
  trel: true,
};

export const NETWORK: DeviceNetwork = {
  mode: 'single',
  active: NETWORK_CFG,
  trial: null,
  interfaces: [
    {
      name: 'eth',
      vlan: 0,
      link: true,
      ipv4: '192.168.1.117',
      ipv6: ['fe80::1', 'fdaa:1::1'],
      roles: ALL_ROLES,
    },
  ],
  vlan_rx_dropped: 0,
  fallback: false,
};

/** Today's split as a list of two VLANs: management VLAN 10, Thread backbone VLAN 20. */
export const SPLIT_ROLES_CFG: NetworkConfig = {
  vlans: [
    { vlan: 10, ipv4: { dhcp: true }, roles: MGMT_ROLES },
    {
      vlan: 20,
      ipv4: { dhcp: false, addr: '192.168.20.2', mask: '255.255.255.0', gw: '192.168.20.1' },
      roles: BB_ROLES,
    },
  ],
  trel: true,
};

/** Issue 83: Admin and Thread management on the first VLAN, only the Thread backbone on the second. */
export const ISSUE83_CFG: NetworkConfig = {
  vlans: [
    {
      vlan: 0,
      ipv4: { dhcp: true },
      roles: ['admin', 'thread-mgmt', 'rcp-proxy', 'usb-ip', 'zigbee'],
    },
    { vlan: 20, ipv4: { dhcp: true }, roles: ['thread-backbone'] },
  ],
  trel: true,
};

/** Issue 83's roles with a static IPv6 address on the first VLAN. */
export const STATIC6_CFG: NetworkConfig = {
  ...ISSUE83_CFG,
  vlans: ISSUE83_CFG.vlans.map((v, i) =>
    i === 0 ? { ...v, ipv6: { mode: 'static', addr: 'fd00:20::5' } } : v,
  ),
};

/** Issue 83's roles with IPv6 off on the first VLAN. */
export const OFF6_CFG: NetworkConfig = {
  ...ISSUE83_CFG,
  vlans: ISSUE83_CFG.vlans.map((v, i) => (i === 0 ? { ...v, ipv6: { mode: 'off' } } : v)),
};

export const NET_SPLIT_TRIAL: DeviceNetwork = {
  ...NETWORK,
  mode: 'split',
  trial: { ...SPLIT_ROLES_CFG, remaining_s: 200 },
  interfaces: [
    { name: 'mgmt', vlan: 10, link: true, ipv4: '192.168.10.5', ipv6: [], roles: MGMT_ROLES },
    { name: 'thread_bb', vlan: 20, link: false, ipv4: null, ipv6: ['fe80::2'], roles: BB_ROLES },
  ],
};

/** Issue 83 running: Admin and Thread management untagged, the Thread backbone alone on VLAN 20. */
export const NET_ISSUE83: DeviceNetwork = {
  ...NETWORK,
  mode: 'split',
  active: ISSUE83_CFG,
  interfaces: [
    {
      name: 'mgmt',
      vlan: 0,
      link: true,
      ipv4: '192.168.1.117',
      ipv6: [],
      roles: ['admin', 'thread-mgmt', 'rcp-proxy', 'usb-ip', 'zigbee'],
    },
    {
      name: 'thread_bb',
      vlan: 20,
      link: true,
      ipv4: '192.168.20.9',
      ipv6: [],
      roles: ['thread-backbone'],
    },
  ],
};

/** Two networks with the Thread backbone on the untagged one. */
export const NET_BACKBONE_UNTAGGED: DeviceNetwork = {
  ...NETWORK,
  mode: 'split',
  active: {
    vlans: [
      { vlan: 0, ipv4: { dhcp: true }, roles: ['thread-mgmt', 'thread-backbone'] },
      { vlan: 30, ipv4: { dhcp: true }, roles: ['admin', 'rcp-proxy', 'usb-ip', 'zigbee'] },
    ],
    trel: true,
  },
  interfaces: [
    {
      name: 'thread_bb',
      vlan: 0,
      link: true,
      ipv4: null,
      ipv6: [],
      roles: ['thread-mgmt', 'thread-backbone'],
    },
    { name: 'mgmt', vlan: 30, link: true, ipv4: null, ipv6: [], roles: MGMT_ROLES },
  ],
};

export const TREL: TrelStatus = {
  enabled: true,
  active: true,
  peers: 2,
  peers_other: 0,
  tx_packets: 18204,
  tx_failures: 0,
  rx_packets: 17951,
  peer_list: [
    {
      ext_address: '1a2b3c4d5e6f7081',
      ext_pan_id: 'adf0d025c4b51f00',
      same_network: true,
      preference: { ieee802154: 255, trel: 255 },
      address: '[fe80::1]:12390',
    },
    {
      ext_address: '9f8e7d6c5b4a3921',
      ext_pan_id: 'adf0d025c4b51f00',
      same_network: true,
      preference: { ieee802154: 230, trel: 55 },
      address: '[fe80::2]:12390',
    },
  ],
};

export const TREL_TWO_NETWORKS: TrelStatus = {
  ...TREL,
  peers: 1,
  peers_other: 1,
  tx_packets: 1,
  rx_packets: 1,
  peer_list: [
    {
      ext_address: '1a2b3c4d5e6f7081',
      ext_pan_id: 'adf0d025c4b51f00',
      same_network: true,
      preference: { ieee802154: null, trel: 255 },
      address: '[fe80::1]:12390',
    },
    {
      ext_address: '7e287c8b8b140ee6',
      ext_pan_id: '5965b57e30c0def4',
      same_network: false,
      preference: null,
      address: '[fe80::2]:48949',
    },
  ],
} as TrelStatus;

export const STATUS_TREL: DeviceStatus = { ...STATUS, trel: TREL };

/** One network of a draft: untagged, DHCP, every role, until `over` says otherwise. */
export function net(over: Partial<VlanDraft> = {}): VlanDraft {
  return {
    key: 1,
    tagged: false,
    vlan: '',
    dhcp: true,
    cidr: '',
    gw: '',
    dns: '',
    ipv6: 'slaac',
    ipv6addr: '',
    roles: ALL_ROLES,
    ...over,
  };
}

/** A draft of the given networks (keys 1, 2, ... unless set); no argument is one untagged DHCP network. */
export function draft(nets: Partial<VlanDraft>[] = [{}], trel = true): Draft {
  return { vlans: nets.map((n, i) => net({ key: i + 1, ...n })), trel };
}

/** Today's split as a draft: management VLAN 10 and Thread backbone VLAN 20, both DHCP. */
export function splitDraft(over: [Partial<VlanDraft>?, Partial<VlanDraft>?] = []): Draft {
  return draft([
    { tagged: true, vlan: '10', roles: MGMT_ROLES, ...over[0] },
    { tagged: true, vlan: '20', roles: BB_ROLES, ...over[1] },
  ]);
}
