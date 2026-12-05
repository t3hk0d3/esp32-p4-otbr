import type { ChannelInfo, DeviceChannels, DeviceStatus } from '../../../src/api/types';
import { STATUS } from '../overview/fixtures';

const ZERO = {
  frames_in: 0,
  frames_out: 0,
  bytes_in: 0,
  bytes_out: 0,
  drops: 0,
  resets: 0,
  rx_errors: 0,
  uart_errors: 0,
};
const BASE = { channel_state: 'ready', channel_reason: null, mode_state: null, mode_reason: null };
const PROXY_DEFAULT = {
  direction: 'listen',
  adapter: 'tcp',
  port: 6638,
  host: '',
  framing: 'hdlc',
  state: null,
  peer: null,
  last_error: null,
};

export const C6: ChannelInfo = {
  ...BASE,
  id: 'builtin-c6',
  kind: 'builtin',
  label: 'ESP32-C6 (built-in)',
  mode: 'otbr',
  stored_mode: 'otbr',
  state: 'running',
  error: null,
  line: { baud: 460800, flow_control: false },
  usb: null,
  caps: { firmware_update: true, hw_reset: true, flow_control: false },
  rcp_proxy: { ...PROXY_DEFAULT },
  firmware: {
    type: 'spinel',
    version: '1.4.0',
    chip: 'esp32c6',
    baud: null,
    source: 'passive',
    at: 1762430000,
  },
  counters: {
    frames_in: 10,
    frames_out: 9,
    bytes_in: 1000,
    bytes_out: 900,
    drops: 1,
    resets: 2,
    rx_errors: 3,
    uart_errors: 0,
  },
};

export const OLLY: ChannelInfo = {
  ...BASE,
  id: 'usb-10c4-ea60-abc123',
  kind: 'usb',
  label: 'OllyZig CC2652P',
  mode: 'rcp-proxy',
  stored_mode: 'rcp-proxy',
  state: 'running',
  error: null,
  line: { baud: 115200, flow_control: true },
  usb: { vid: '10c4', pid: 'ea60', serial: 'abc123', driver: 'cp210x' },
  caps: { firmware_update: false, hw_reset: false, flow_control: true },
  rcp_proxy: {
    direction: 'connect',
    adapter: 'udp',
    port: 9999,
    host: 'host.local',
    framing: 'raw',
    state: 'connected',
    peer: '192.168.1.20:9999',
    last_error: null,
  },
  firmware: {
    type: 'spinel',
    version: '1.4.0-Koenkk',
    chip: null,
    baud: 115200,
    source: 'probe',
    at: null,
  },
  counters: ZERO,
};

export const SLZB: ChannelInfo = {
  ...BASE,
  id: 'usb-10c4-ea60-a4c13861',
  kind: 'usb',
  label: 'SLZB-06',
  mode: 'unavailable',
  stored_mode: 'rcp-proxy',
  state: 'idle',
  error: null,
  channel_state: 'absent',
  line: { baud: 115200, flow_control: true },
  usb: { vid: '10c4', pid: 'ea60', serial: 'a4c13861', driver: null },
  caps: { firmware_update: false, hw_reset: false, flow_control: true },
  rcp_proxy: { ...PROXY_DEFAULT },
  firmware: {
    type: 'znp',
    version: '20240710',
    chip: 'CC2652P',
    baud: 115200,
    source: 'probe',
    at: 1762000000,
  },
  counters: ZERO,
};

export const EZSP: ChannelInfo = {
  ...BASE,
  id: 'usb-10c4-ea60-0001',
  kind: 'usb',
  label: 'Sonoff ZBDongle-E',
  mode: 'off',
  stored_mode: 'otbr',
  state: 'idle',
  error: 'stored mode otbr needs spinel; detected ezsp',
  line: { baud: 115200, flow_control: true },
  usb: { vid: '10c4', pid: 'ea60', serial: '0001', driver: 'cp210x' },
  caps: { firmware_update: false, hw_reset: false, flow_control: true },
  rcp_proxy: { ...PROXY_DEFAULT, port: 6639 },
  firmware: {
    type: 'ezsp',
    version: '7.4.4',
    chip: null,
    baud: null,
    source: 'probe',
    at: 1762430000,
  },
  counters: ZERO,
};

/** A snapshot of an older board: no available_modes list. */
export function snap(channels: ChannelInfo[], extra: Partial<DeviceChannels> = {}): DeviceChannels {
  return { usbip: false, channels, modes: [], ...extra } as DeviceChannels;
}

export const SNAP = snap([C6, OLLY, SLZB, EZSP]);
export const SNAP_ZIG = snap([C6, OLLY, SLZB, EZSP], {
  available_modes: ['off', 'otbr', 'rcp-proxy', 'ziggurat'],
});
export const SNAP_NOZIG = snap([C6, OLLY, SLZB, EZSP], {
  available_modes: ['off', 'otbr', 'rcp-proxy'],
});

export const RUNNING: DeviceStatus = {
  ...STATUS,
  mode: 'BR_RUNNING',
  otbr_channel: 'builtin-c6',
  fault_reason: null,
};
export const NO_RADIO: DeviceStatus = {
  ...STATUS,
  mode: 'NO_RADIO',
  otbr_channel: null,
  fault_reason: null,
};

export const OLLY_OPEN: ChannelInfo = {
  ...OLLY,
  open: true,
  channel_state: 'running',
  channel_reason: null,
};
export const SONOFF_STANDBY: ChannelInfo = {
  ...EZSP,
  id: 'usb-10c4-ea60-0002',
  label: 'Sonoff standby',
  mode: 'off',
  stored_mode: 'otbr',
  state: 'idle',
  error: null,
  firmware: { ...(OLLY.firmware as object) } as ChannelInfo['firmware'],
  open: false,
  channel_state: 'standby',
  channel_reason: 'usb-10c4-ea60-abc123 is open',
};
export const SNAP_STANDBY = snap([C6, OLLY_OPEN, SONOFF_STANDBY], {
  available_modes: ['off', 'otbr', 'rcp-proxy', 'ziggurat'],
  usb_open_max: 1,
});
export const OLLY_THREAD: ChannelInfo = {
  ...OLLY_OPEN,
  mode: 'otbr',
  stored_mode: 'otbr',
  rcp_proxy: { ...(OLLY.rcp_proxy as object), state: null } as ChannelInfo['rcp_proxy'],
};

export const OLLY_IDLE: ChannelInfo = {
  ...OLLY_OPEN,
  mode: 'off',
  stored_mode: 'off',
  state: 'idle',
};
export const SLZB_THREAD: ChannelInfo = {
  ...SLZB,
  stored_mode: 'otbr',
  open: false,
  channel_state: 'absent',
};
const C6_OFF: ChannelInfo = { ...C6, mode: 'off', stored_mode: 'off' };
export const SNAP_HOLDER = snap([C6_OFF, OLLY_IDLE, SLZB_THREAD], {
  available_modes: ['off', 'otbr', 'rcp-proxy', 'ziggurat'],
  usb_open_max: 1,
});
export const SNAP_ZIG_HOLDER = snap(
  [C6_OFF, OLLY_IDLE, { ...SLZB_THREAD, stored_mode: 'ziggurat' }],
  {
    available_modes: ['off', 'otbr', 'rcp-proxy', 'ziggurat'],
    usb_open_max: 1,
  },
);

export const USB_KIT = { speed: 'full', default: 'full', active: 'full', hub: false } as const;
