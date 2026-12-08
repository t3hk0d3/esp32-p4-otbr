import type { DeviceStatus, DeviceZigbee } from '../../../src/api/types';

/** A coordinator that runs on the built-in radio with ZHA connected (docs/api.md's example). */
export const RUNNING: DeviceZigbee = {
  channel: 'builtin-c6',
  firmware: 'spinel 1.2 efr32',
  state: 'running',
  reason: '',
  client: { address: '192.168.1.20', since: 1790000000 },
  last_client: null,
  radio: {
    channel: 15,
    pan_id: 10484,
    short_address: 0,
    extended_address: 'd885acfffef9cb4c',
    tx_power_dbm: 8,
  },
  counters: {
    rx: 48913,
    rx_dropped: 1,
    tx: 9,
    tx_no_ack: 2,
    tx_cca: 3,
    tx_failed: 4,
    energy_scans: 5,
    rcp_resets: 6,
    frames_in: 7,
    frames_out: 8,
  },
  heap: { current: 188416, peak: 236544 },
  started: 1789999000,
};

export const zb = (change: Partial<DeviceZigbee>): DeviceZigbee => ({ ...RUNNING, ...change });

/** A board whose built-in radio runs Zigbee while a USB radio runs Thread on channel 20. */
export const STATUS: DeviceStatus = {
  mode: 'BR_RUNNING',
  app: { version: '0.7.0', slot: 0 },
  zigbee_channel: 'builtin-c6',
  otbr_channel: 'usb-1a86-7523',
  fault_reason: null,
  thread: {
    role: 'leader',
    network_name: 'ha-thread-bbc1',
    channel: 20,
    pan_id: '0xbbc1',
    ext_pan_id: '5965b57e30c0def4',
  },
};
