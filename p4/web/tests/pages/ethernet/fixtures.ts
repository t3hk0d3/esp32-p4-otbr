import type { DeviceNetwork, DeviceStatus, TrelStatus } from '../../../src/api/types';
import type { Draft, IfaceDraft } from '../../../src/pages/ethernet/logic';
import { STATUS } from '../overview/fixtures';

export const NETWORK: DeviceNetwork = {
  mode: 'single',
  active: { mode: 'single', single: { vlan: 0, ipv4: { dhcp: true } } },
  trial: null,
  interfaces: [
    { name: 'eth', vlan: 0, link: true, ipv4: '192.168.1.117', ipv6: ['fe80::1', 'fdaa:1::1'] },
  ],
  vlan_rx_dropped: 0,
  fallback: false,
};

export const SPLIT_CFG = {
  mode: 'split',
  mgmt: { vlan: 10, ipv4: { dhcp: true } },
  thread_bb: {
    vlan: 20,
    ipv4: { dhcp: false, addr: '192.168.20.2', mask: '255.255.255.0', gw: '192.168.20.1' },
  },
};

export const NET_SPLIT_TRIAL: DeviceNetwork = {
  ...NETWORK,
  mode: 'split',
  trial: { ...SPLIT_CFG, remaining_s: 200 },
  interfaces: [
    { name: 'mgmt', vlan: 10, link: true, ipv4: '192.168.10.5', ipv6: [] },
    { name: 'thread_bb', vlan: 20, link: false, ipv4: null, ipv6: ['fe80::2'] },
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

const IFACE: IfaceDraft = { tagged: false, vlan: '', dhcp: true, cidr: '', gw: '', dns: '' };

/** A draft like the old tests': single untagged DHCP, mgmt VLAN 10 and thread_bb VLAN 20, both DHCP. */
export function draft(
  mode: 'single' | 'split' = 'single',
  over: Partial<Record<'single' | 'mgmt' | 'thread_bb', Partial<IfaceDraft>>> = {},
  trel = true,
): Draft {
  return {
    mode,
    trel,
    single: { ...IFACE, ...over.single },
    mgmt: { ...IFACE, tagged: true, vlan: '10', ...over.mgmt },
    thread_bb: { ...IFACE, tagged: true, vlan: '20', ...over.thread_bb },
  };
}
