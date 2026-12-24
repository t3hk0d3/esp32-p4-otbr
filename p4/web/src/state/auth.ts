import { batch, effect, signal } from '@preact/signals';
import { getAuthState, postLogin, postLogout } from '../api/auth';
import { onLostWrite, onUnauthorized } from '../api/client';
import type { AuthState } from '../api/types';
import { errorMessage } from '../lib/errors';
import { refreshStatus, status } from './board';
import { locked } from './lock';

// The login of the web UI. The board says whether one is needed (GET /auth/state); while it is, the UI is locked: the
// login screen covers the page, which stays mounted with its edits. The password is only passed on, never kept.

const LOGGED_IN: AuthState = { enabled: true, authenticated: true, scope: 'admin' };
const LOGGED_OUT: AuthState = { enabled: true, authenticated: false, scope: null };
const LOGIN_OFF: AuthState = { enabled: false, authenticated: false, scope: null };

/** The board's last answer; null before the first one and on older firmware, which has no login. */
export const auth = signal<AuthState | null>(null);
/**
 * The page is not mounted yet: the first answer is still to come, or it said that a login is needed. Without this a page
 * would read the board once, get only 401s, and still show those errors after the login.
 */
export const pageHeld = signal(false);

/** Grows with each login and logout: an answer to a question asked before one is dropped. */
let epoch = 0;
let asking: Promise<void> | null = null;

function isAuthState(data: unknown): data is AuthState {
  const s = data as Partial<AuthState> | null;
  return typeof s?.enabled === 'boolean' && typeof s.authenticated === 'boolean';
}

function apply(state: AuthState | null): void {
  const wasLocked = locked.peek();
  const lock = state?.enabled === true && !state.authenticated;
  batch(() => {
    auth.value = state;
    locked.value = lock;
    if (wasLocked && !lock) pageHeld.value = false;
  });
  // The status poller goes on while locked; the others wait (createHeldPoller) and read by themselves now.
  if (wasLocked && !lock) void refreshStatus();
}

/** `state` holds from now on, whatever an earlier question still answers. */
function supersede(state: AuthState): void {
  epoch += 1;
  asking = null;
  apply(state);
}

/**
 * Asks the board whether a login is needed, and locks or unlocks the UI. Calls that come while one asks share its
 * answer. Without an answer nothing changes; a 404 is older firmware, which has no login.
 */
export function refreshAuth(): Promise<void> {
  if (asking) return asking;
  const mine = epoch;
  const run = getAuthState().then((r) => {
    if (mine !== epoch) return;
    asking = null;
    if (r.ok && isAuthState(r.data)) apply(r.data);
    else if (!r.ok && r.status === 404) apply(null);
  });
  asking = run;
  return run;
}

/** Logs in: '' when the UI is unlocked, else why not. */
export async function login(password: string): Promise<string> {
  const r = await postLogin(password);
  if (r.ok) {
    supersede(LOGGED_IN);
    return '';
  }
  if (r.status === 409 && r.error === 'auth_off') {
    // Turned off meanwhile, so there is nothing to log in to.
    supersede(LOGIN_OFF);
    void refreshAuth();
    return '';
  }
  return r.status === 401 ? 'Wrong password.' : errorMessage(r);
}

/** Logs out and locks the UI: '', or why this browser is still logged in. */
export async function logout(): Promise<string> {
  const r = await postLogout();
  if (r.ok) supersede(LOGGED_OUT);
  // Also after a success: with the login turned off meanwhile there is nothing to lock.
  void refreshAuth();
  return r.ok ? '' : `You are still logged in. ${errorMessage(r)}`;
}

/** Asks for the login state and locks the UI from now on when the board wants a login. Returns the stop. */
export function startAuth(): () => void {
  pageHeld.value = true;
  onUnauthorized(() => {
    if (!locked.peek()) void refreshAuth();
  });
  onLostWrite(async () => {
    // Without a login on the board the 401 cannot be what was lost: the error is shown without a delay.
    if (!auth.peek()?.enabled) return false;
    await refreshAuth();
    return locked.peek();
  });
  void refreshAuth().then(() => {
    if (!locked.peek()) pageHeld.value = false;
  });
  // The status is answered although the UI is locked: a login in another tab, or the login was turned off.
  return effect(() => {
    if (status.value !== null && locked.peek()) void refreshAuth();
  });
}
