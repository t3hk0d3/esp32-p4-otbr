import type { ApiToken, DeviceAuth } from '../../../src/api/types';

export const json = (body: unknown, code = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status: code, headers });

/** 24 Dec 2026, 12:00 local time, as Unix seconds. */
export const NOW = new Date(2026, 11, 24, 12).getTime() / 1000;

export const token = (change: Partial<ApiToken> = {}): ApiToken => ({
  id: '1a2b3c4d',
  name: 'Home Assistant',
  scope: 'thread',
  created: new Date(2026, 11, 23, 9).getTime() / 1000,
  last_used: null,
  connected: false,
  ...change,
});

/** What POST /device/auth/tokens answers with, once. */
export const SECRET = 'otbr_AZaz09-_AZaz09-_AZaz09-_AZaz09-_AZaz09-_AZa';
export const CREATED = {
  id: '9e8d7c6b',
  name: 'Home Assistant',
  scope: 'thread',
  created: 1,
  token: SECRET,
};

export const TOKENS: ApiToken[] = [
  token({ last_used: NOW - 10 }),
  token({ id: '2b3c4d5e', name: 'ZHA', scope: 'zigbee', connected: true }),
  token({ id: '3c4d5e6f', name: 'Prometheus', scope: 'read', last_used: NOW - 60 }),
  token({ id: '4d5e6f70', name: 'Update script', scope: 'admin' }),
];

export const OFF: DeviceAuth = {
  enabled: false,
  clock_set: true,
  tokens: [token()],
  sessions: 0,
};
export const ON: DeviceAuth = { enabled: true, clock_set: true, tokens: TOKENS, sessions: 2 };
