import type { DeviceUpdate } from '../../../src/api/types';

export const RELEASE = {
  tag: 'v0.4.0' as string | null,
  app: '0.4.0',
  rcp: '20261108T115904Z-9f3a21c' as string | null,
  url: 'https://github.com/t3hk0d3/esp32-p4-otbr/releases/tag/v0.4.0',
  installer_url:
    'https://github.com/t3hk0d3/esp32-p4-otbr/releases/download/v0.4.0/c6_installer.bin' as
      | string
      | undefined,
};

/** A done check that found v0.4.0: a newer bundle and other radio firmware. */
export const UPDATE: DeviceUpdate = {
  state: 'done',
  checked_age_s: 10,
  error: null,
  release: RELEASE,
  repo_url: 'https://github.com/t3hk0d3/esp32-p4-otbr',
  board_id: 'ESP32-P4-WIFI6-POE-ETH',
  chip_id: 'ESP32-P4-rev3.0',
  bundle: 'ESP32-P4-WIFI6-POE-ETH_ESP32-P4-rev3.0.ota',
  running: { app: '1.0', rcp: '2.1' },
  app: 'newer',
  rcp_differs: true,
  available: true,
};

export const u = (over: Partial<DeviceUpdate>): DeviceUpdate => ({ ...UPDATE, ...over });

export const fail = (status: number, error: string, detail: string | null = null) => ({
  ok: false as const,
  status,
  error,
  detail,
});
