import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createToken,
  deleteToken,
  getAuth,
  getAuthState,
  postLogin,
  postLogout,
  putAuth,
} from '../../src/api/auth';

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

/** Method, path, body and headers of the one request made. */
function sent() {
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [path, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  return [init.method, path, init.body ? JSON.parse(String(init.body)) : null];
}

describe('auth', () => {
  describe('each call', () => {
    it.each([
      ['getAuthState', () => getAuthState(), ['GET', '/auth/state', null]],
      ['postLogin', () => postLogin('pw'), ['POST', '/auth/login', { password: 'pw' }]],
      ['postLogout', () => postLogout(), ['POST', '/auth/logout', null]],
      ['getAuth', () => getAuth(), ['GET', '/device/auth', null]],
      [
        'putAuth',
        () => putAuth({ password: 'new-password', current_password: 'old' }),
        ['PUT', '/device/auth', { password: 'new-password', current_password: 'old' }],
      ],
      [
        'createToken',
        () => createToken('ZHA', 'zigbee'),
        ['POST', '/device/auth/tokens', { name: 'ZHA', scope: 'zigbee' }],
      ],
      [
        'deleteToken',
        () => deleteToken('1a2b3c4d'),
        ['DELETE', '/device/auth/tokens/1a2b3c4d', null],
      ],
    ] as const)('%s uses the method, path and body of the board', async (_name, call, want) => {
      await call();
      expect(sent()).toEqual(want);
    });
  });
});
