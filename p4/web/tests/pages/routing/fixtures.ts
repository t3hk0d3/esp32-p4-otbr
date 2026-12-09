import type { DeviceRouting } from '../../../src/api/types';

/** BGP in use with one established iBGP peer, a custom OMR prefix and the ULA announced too. */
export const BGP_STATE: DeviceRouting = {
  method: 'bgp',
  omr: { mode: 'custom', prefix: '2001:db8:42:100::/64' },
  announce_ula: true,
  bgp: {
    local_asn: 4200000001,
    router_id: null,
    hold_time: 90,
    peers: [{ address: '2001:db8:42::1', asn: 4200000001 }],
  },
  status: {
    omr_prefix: '2001:db8:42:100::/64',
    own_omr_prefix: '2001:db8:42:100::/64',
    ula_prefix: 'fd11:22:33:1::/64',
    announced: ['2001:db8:42:100::/64', 'fd11:22:33:1::/64'],
    bgp: {
      router_id: '192.168.20.15',
      blocked: null,
      peers: [
        {
          address: '2001:db8:42::1',
          state: 'established',
          uptime_s: 8123,
          last_error: null,
          received_dropped: 3,
        },
      ],
    },
    ripng: null,
  },
};

/** The defaults: DHCPv6 PD, automatic OMR prefix, nothing announced. */
export const PD_STATE: DeviceRouting = {
  method: 'pd',
  omr: { mode: 'auto', prefix: null },
  announce_ula: false,
  bgp: { local_asn: 4200000001, router_id: null, hold_time: 90, peers: [] },
  status: {
    omr_prefix: 'fd11:22:33:1::/64',
    own_omr_prefix: 'fd11:22:33:1::/64',
    ula_prefix: 'fd11:22:33:1::/64',
    announced: [],
    bgp: null,
    ripng: null,
  },
};

export const rt = (base: DeviceRouting, change: Partial<DeviceRouting>): DeviceRouting => ({
  ...base,
  ...change,
});

export const withStatus = (
  base: DeviceRouting,
  change: Partial<NonNullable<DeviceRouting['status']>>,
): DeviceRouting => ({
  ...base,
  status: { ...(base.status as NonNullable<DeviceRouting['status']>), ...change },
});
