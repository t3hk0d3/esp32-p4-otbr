import { batch, effect, signal } from '@preact/signals';
import { render } from 'preact';
import { getAuthState, postLogin, postLogout, putAuth } from '../api/auth';
import { type ApiResult, onLostWrite, onUnauthorized } from '../api/client';
import type { AuthChange, AuthState } from '../api/types';
import { errorMessage } from '../lib/errors';
import { reachable, refreshStatus, status } from './board';
import { pageDropped } from './leave';
import { locked } from './lock';
import { createPoller } from './poller';

// The login of the web UI. The board says whether one is needed (GET /auth/state); while it is, the UI is locked: the
// login screen covers the page, which stays mounted with its edits. The password is only passed on, never kept.
// Two cases are different. A page that was mounted before the board gave any status has nothing but errors: it is
// dropped with what was typed, and mounted anew after the login. Log out drops the page with everything it read and what
// was typed, in all tabs of this browser.

const LOGGED_IN: AuthState = { enabled: true, authenticated: true, scope: 'admin' };
const LOGGED_OUT: AuthState = { enabled: true, authenticated: false, scope: null };
const LOGIN_OFF: AuthState = { enabled: false, authenticated: false, scope: null };

/** The board's last answer; null before the first one and on older firmware, which has no login. */
export const auth = signal<AuthState | null>(null);
/**
 * How often the board is asked again, for what no refusal tells: the login was turned off elsewhere, or no password is
 * right any more. Without an answer it is asked sooner: after 4 s, then with a back-off up to this.
 */
const ASK_AGAIN_MS = 30000;
const NO_ANSWER_MS = 2000;

/**
 * The page is not mounted: the first answer is still to come, or it said that a login is needed. Without this a page
 * would read the board once, get only 401s, and still show those errors after the login.
 */
export const pageHeld = signal(false);

/** In localStorage, the time of this browser's last logout: other tabs get an event, a page from the cache compares. */
const LOGOUT_KEY = 'otbr.logout';

/** In sessionStorage: the board could not store this tab's last logout. The login screen says it after the reload. */
const NOT_STORED_KEY = 'otbr.logout_not_stored';

/** Whether the last logout from this tab holds only until the board restarts. */
export function logoutNotStored(): boolean {
  try {
    return sessionStorage.getItem(NOT_STORED_KEY) !== null;
  } catch {
    return false;
  }
}

function markNotStored(on: boolean): void {
  try {
    if (on) sessionStorage.setItem(NOT_STORED_KEY, '1');
    else sessionStorage.removeItem(NOT_STORED_KEY);
  } catch {
    // Then the login screen does not say it.
  }
}

/** Grows with each login, logout and change of the login: an answer to a question asked before one is dropped. */
let epoch = 0;
let asking: Promise<boolean> | null = null;
/** Changes of the login at work: which cookie a question took along is not known, so its answer is dropped too. */
let changing = 0;
/** The board has told its state, if only that it has no login (`auth` is null then too). */
let known = false;

function isAuthState(data: unknown): data is AuthState {
  const s = data as Partial<AuthState> | null;
  return typeof s?.enabled === 'boolean' && typeof s.authenticated === 'boolean';
}

function apply(state: AuthState | null): void {
  const wasLocked = locked.peek();
  const lock = state?.enabled === true && !state.authenticated;
  known = true;
  batch(() => {
    auth.value = state;
    locked.value = lock;
    if (!lock) pageHeld.value = false;
    // Mounted because the board did not answer: it has read nothing yet but errors.
    else if (status.peek() === null) pageHeld.value = true;
  });
  // The logout it is about is not the last thing that happened any more.
  if (!lock) markNotStored(false);
  // The status poller goes on while locked; the others wait (createHeldPoller) and read by themselves now.
  if (wasLocked && !lock) void refreshStatus();
}

/** Drops the answer to a question that is still open: the next refreshAuth() asks anew. */
function forgetQuestion(): void {
  epoch += 1;
  asking = null;
}

/** `state` holds from now on, whatever an earlier question still answers. */
function supersede(state: AuthState): void {
  forgetQuestion();
  apply(state);
}

/**
 * Asks the board whether a login is needed, and locks or unlocks the UI. Calls that come while one asks share its
 * answer. Without an answer nothing changes; a 404 is older firmware, which has no login. Resolves true when the board's
 * state is known.
 */
export function refreshAuth(): Promise<boolean> {
  if (asking) return asking;
  const mine = epoch;
  const run = getAuthState().then((r) => {
    // A login or a logout has told it meanwhile, or whoever changed the login asks again.
    if (mine !== epoch) return true;
    asking = null;
    if (changing > 0) return true;
    if (r.ok && isAuthState(r.data)) apply(r.data);
    else if (!r.ok && r.status === 404) apply(null);
    else return false;
    return true;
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

/**
 * Turns the login on or off, or changes the password: each sets or ends this browser's cookie. No question from before
 * the end of it counts, so call refreshAuth() after it.
 */
export async function changeLogin(change: AuthChange): Promise<ApiResult<unknown>> {
  changing += 1;
  const r = await putAuth(change);
  changing -= 1;
  forgetQuestion();
  return r;
}

/** The mark of the last logout; null without one, or when the browser refuses its storage. */
function lastLogout(): string | null {
  try {
    return localStorage.getItem(LOGOUT_KEY);
  } catch {
    return null;
  }
}

/** Loads the page anew, so that neither the document nor the memory holds what it showed. */
function dropPage(): void {
  pageDropped();
  // Emptied first: a browser may fill the fields of a reloaded page with what was typed (Firefox does).
  const root = document.getElementById('app');
  if (root) render(null, root);
  location.reload();
}

/** Logs out and drops the page, here and in the other tabs: '', or why this browser is still logged in. */
export async function logout(): Promise<string> {
  const r = await postLogout();
  // Then it has ended too, until the board restarts.
  const notStored = !r.ok && r.error === 'storage_failed';
  if (r.ok || notStored) supersede(LOGGED_OUT);
  else {
    // The answer can get lost after the board did it. A question from before the logout does not tell.
    forgetQuestion();
    await refreshAuth();
    if (!locked.peek())
      return `You ${r.status === 0 ? 'may still be' : 'are still'} logged in. ${errorMessage(r)}`;
  }
  markNotStored(notStored);
  try {
    localStorage.setItem(LOGOUT_KEY, String(Date.now()));
  } catch {
    // The other tabs find out by their next read, and lock.
  }
  dropPage();
  return '';
}

/** Asks for the login state and locks the UI from now on when the board wants a login. Returns the stop. */
export function startAuth(): () => void {
  pageHeld.value = true;
  known = false;
  onUnauthorized(() => {
    if (!locked.peek()) void refreshAuth();
  });
  onLostWrite(async () => {
    // Without a login on the board the 401 cannot be what was lost: the error is shown without a delay.
    if (known && !auth.peek()?.enabled) return false;
    await refreshAuth();
    return locked.peek();
  });
  // Pauses while the page is hidden, and asks at once when it is shown again.
  const poller = createPoller(refreshAuth, NO_ANSWER_MS, { fastMs: () => ASK_AGAIN_MS });
  poller.start();
  // A lost answer does not keep the page away for good: a board that gives its status needs no login from us, and of
  // one that counts as unreachable the page says so itself.
  const stopRelease = effect(() => {
    if (!locked.value && (status.value !== null || !reachable.value)) pageHeld.value = false;
  });
  const seen = lastLogout();
  const onStorage = (e: StorageEvent) => {
    if (e.key === LOGOUT_KEY) dropPage();
  };
  const onShow = (e: PageTransitionEvent) => {
    // From the back/forward cache, as it was left: it got no event.
    if (e.persisted && lastLogout() !== seen) dropPage();
  };
  addEventListener('storage', onStorage);
  addEventListener('pageshow', onShow);
  // The status is answered although the UI is locked: a login in another tab, or the login was turned off.
  const stopWatch = effect(() => {
    if (status.value !== null && locked.peek()) void refreshAuth();
  });
  return () => {
    poller.stop();
    stopRelease();
    stopWatch();
    removeEventListener('storage', onStorage);
    removeEventListener('pageshow', onShow);
  };
}
