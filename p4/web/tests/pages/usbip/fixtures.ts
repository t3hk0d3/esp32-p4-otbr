import type { DeviceUsbip, UsbipDevice } from '../../../src/api/types';

export const NOW_S = 1800000000;

export const OFF: DeviceUsbip = {
  enabled: false,
  active: false,
  pending_reboot: false,
  state: 'off',
  reason: null,
  port: 3240,
  interface: 'mgmt',
  device: null,
  client: null,
  counters: {
    sessions: 0,
    refused: 0,
    submits: 0,
    completed: 0,
    errors: 0,
    unlinks: 0,
    bytes_in: 0,
    bytes_out: 0,
    sessions_ended_overload: 0,
  },
  memory: { inflight_bytes: 0, inflight_peak: 0, waiting_bytes: 0, waiting_peak: 0 },
  last_error: null,
};

export const CP2102: UsbipDevice = {
  busid: '1-1',
  vid: '10c4',
  pid: 'ea60',
  bcd_device: '0100',
  class: '00',
  speed: 'full',
  manufacturer: 'Silicon Labs',
  product: 'CP2102N USB to UART Bridge Controller',
  serial: 'abc123',
  interfaces: 1,
  endpoints: 2,
};

export const HUB: UsbipDevice = {
  ...CP2102,
  vid: '05e3',
  pid: '0608',
  product: 'USB 2.0 Hub',
  manufacturer: 'Genesys Logic',
  serial: '',
  speed: 'high',
};

export const COUNTERS = {
  sessions: 3,
  refused: 1,
  submits: 12000,
  completed: 11950,
  errors: 2,
  unlinks: 48,
  bytes_in: 1048576,
  bytes_out: 65536,
  sessions_ended_overload: 0,
};
export const MEMORY = {
  inflight_bytes: 4096,
  inflight_peak: 16384,
  waiting_bytes: 0,
  waiting_peak: 2048,
};

export const ON: DeviceUsbip = { ...OFF, enabled: true, active: true };
export const NO_DEVICE: DeviceUsbip = { ...ON, state: 'no_device' };
export const EXPORTABLE: DeviceUsbip = {
  ...ON,
  state: 'exportable',
  device: CP2102,
  counters: COUNTERS,
  memory: MEMORY,
};
export const ATTACHED: DeviceUsbip = {
  ...EXPORTABLE,
  state: 'attached',
  client: { addr: '192.168.10.20:51322', since: NOW_S - 2 * 3600 - 14 * 60 },
};
export const UNSUPPORTED: DeviceUsbip = {
  ...ON,
  state: 'unsupported',
  device: HUB,
  reason: 'Hubs are not supported. Plug the device straight into the board.',
};
export const BLOCKED: DeviceUsbip = {
  ...OFF,
  enabled: true,
  state: 'blocked',
  reason: 'usb-10c4-ea60-abc123 runs otbr',
};
export const PENDING_ON: DeviceUsbip = { ...OFF, enabled: true, pending_reboot: true };
export const START_FAILED: DeviceUsbip = {
  ...OFF,
  enabled: true,
  reason: 'USB/IP failed to start: ESP_ERR_NO_MEM',
  last_error: 'USB/IP failed to start: ESP_ERR_NO_MEM',
};
export const PENDING_OFF: DeviceUsbip = { ...ATTACHED, enabled: false, pending_reboot: true };
export const EVIL = '<img src=x onerror=alert(1)>';
