import type { DeviceNames, DeviceTime } from '../../../src/api/types';

export const NAMES: DeviceNames = {
  hostname: 'kitchen',
  hostname_default: 'esp-otbr-a1b2c3',
  hostname_live: 'kitchen',
  ha_name_follows_hostname: true,
  ha_name: '',
  ha_name_effective: 'kitchen',
  http_advert: false,
  http_advert_available: true,
  dhcp_name: '',
  dhcp_name_default: 'esp-otbr',
  mode: 'single',
};

export const TIME: DeviceTime = {
  enabled: true,
  mode: 'auto',
  server: '',
  state: 'synced',
  now: 1800000000,
  synced_age_s: 240,
  source: 'dhcp',
  servers: [
    { address: '10.0.10.1', answered: true },
    { address: '10.0.10.2', answered: false },
  ],
  dhcp_servers: ['10.0.10.1', '10.0.10.2'],
  dhcp_iface: 'mgmt',
};
