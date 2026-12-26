import { type ApiResult, request } from './client';
import type { AuthChange, AuthState, DeviceAuth, NewToken, TokenScope } from './types';

// The login's endpoints (docs/superpowers/specs/2026-12-03-auth-design.md, API). The session is an HttpOnly cookie the
// browser keeps; no script sees it.

type Done = { status: string };

export const getAuthState = (): Promise<ApiResult<AuthState>> => request('GET', '/auth/state');

/** 401: a wrong password. 409 auth_off: the login is off. 429: `retryAfterS`. */
export const postLogin = (password: string): Promise<ApiResult<Done>> =>
  request('POST', '/auth/login', { body: { password } });

export const postLogout = (): Promise<ApiResult<null>> => request('POST', '/auth/logout');

export const getAuth = (): Promise<ApiResult<DeviceAuth>> => request('GET', '/device/auth');

/**
 * Turning the login on also logs this browser in. A new password ends every session, this browser's too; a wrong
 * current password is 403 wrong_password.
 */
export const putAuth = (change: AuthChange): Promise<ApiResult<Done>> =>
  request('PUT', '/device/auth', { body: change });

export const createToken = (name: string, scope: TokenScope): Promise<ApiResult<NewToken>> =>
  request('POST', '/device/auth/tokens', { body: { name, scope } });

export const deleteToken = (id: string): Promise<ApiResult<null>> =>
  request('DELETE', `/device/auth/tokens/${encodeURIComponent(id)}`);
