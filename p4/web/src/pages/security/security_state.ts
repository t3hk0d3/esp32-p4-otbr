import { signal } from '@preact/signals';
import { deleteToken, getAuth } from '../../api/auth';
import { type ApiResult, outcomeUnknown } from '../../api/client';
import type { DeviceAuth } from '../../api/types';
import { errorMessage } from '../../lib/errors';
import { auth, changeLogin, refreshAuth } from '../../state/auth';
import { locked } from '../../state/lock';
import { changeErrorText, deletedText } from './logic';

// The Security page's state and actions. No password and no token text is ever in here.

const UNKNOWN =
  'The connection was lost, so the change may have been made. This page shows what holds as soon as the board answers.';
const PASSWORD_UNKNOWN =
  'The connection was lost, so the password may have changed. The one that logs you in is the one that holds: try the new one first.';

/**
 * What an action's line says. `refused`: the board did not do it, for sure; `wrongPassword`: because of the current
 * password, so the text belongs to its field; `loginOn`: the login is on or off now, whatever the page has read last.
 */
export type Outcome = {
  text: string;
  tone: 'plain' | 'error';
  refused?: true;
  wrongPassword?: true;
  loginOn?: boolean;
};
export const NO_OUTCOME: Outcome = { text: '', tone: 'plain' };

export const securityState = {
  /** The last GET /device/auth answer. */
  data: signal<DeviceAuth | null>(null),
  /** The board has no such route: older firmware, which has no login. */
  missing: signal(false),
  /** Why the last read failed; '' after a good one. */
  stale: signal(''),
};

/** Counts the reads and the changes: an answer to a question asked before the newest one is dropped. */
let reads = 0;

/** Back to the state before the first read. */
export function resetSecurity(): void {
  reads += 1;
  securityState.data.value = null;
  securityState.missing.value = false;
  securityState.stale.value = '';
}

/** Reads /device/auth; true when the board answered. Asks nothing more of a board without the route. */
export async function loadSecurity(): Promise<boolean> {
  const { data, missing, stale } = securityState;
  if (missing.value) return true;
  const mine = ++reads;
  const r = await getAuth();
  if (mine !== reads) return true;
  if (r.ok && Array.isArray(r.data?.tokens)) {
    data.value = r.data;
    stale.value = '';
    // Turned on or off from another browser.
    if (auth.peek()?.enabled !== r.data.enabled) void refreshAuth();
    return true;
  }
  if (!r.ok && r.status === 404) {
    missing.value = true;
    data.value = null;
    stale.value = '';
    return true;
  }
  // The login screen says it, and the page is read again after the login.
  if (!r.ok && r.status === 401) return false;
  stale.value = `The login settings could not be read: ${r.ok ? 'no answer body' : errorMessage(r)}`;
  return false;
}

/** Asks the board for what holds now. A locked UI reads by itself after the login. */
async function reread(): Promise<void> {
  reads += 1;
  await refreshAuth();
  if (!locked.peek()) await loadSecurity();
}

/** The line for the answer to a change, once the page shows the new state; a refusal does not wait for that. */
async function settle(
  r: ApiResult<unknown>,
  done: string,
  unknown: string = UNKNOWN,
): Promise<Outcome> {
  const refused = !r.ok && !outcomeUnknown(r);
  const read = reread();
  if (!refused) await read;
  if (r.ok) return { text: done, tone: 'plain' };
  if (!refused) return { text: unknown, tone: 'error' };
  const outcome: Outcome = { text: changeErrorText(r), tone: 'error', refused: true };
  return r.error === 'wrong_password' ? { ...outcome, wrongPassword: true } : outcome;
}

export async function turnOn(password: string): Promise<Outcome> {
  const r = await changeLogin({ enabled: true, password });
  const outcome = await settle(r, 'The login is on. This browser is logged in.');
  return r.ok ? { ...outcome, loginOn: true } : outcome;
}

export async function turnOff(): Promise<Outcome> {
  const r = await changeLogin({ enabled: false });
  const outcome = await settle(r, 'The login is off.');
  return r.ok ? { ...outcome, loginOn: false } : outcome;
}

/** Ends every session, this browser's too: the login screen comes up. */
export async function changePassword(current: string, next: string): Promise<Outcome> {
  return settle(
    await changeLogin({ password: next, current_password: current }),
    'The password is changed.',
    PASSWORD_UNKNOWN,
  );
}

/**
 * Deletes a token. One the board does not know is as good as deleted. With `storage_failed` it is deleted too; the
 * board's detail says what a restart does: this token works again, or the other tokens are lost.
 */
export async function removeToken(id: string, name: string): Promise<Outcome> {
  const r = await deleteToken(id);
  const gone: ApiResult<unknown> =
    !r.ok && r.status === 404 ? { ok: true, status: 404, data: null } : r;
  const storageFailed = !gone.ok && gone.error === 'storage_failed';
  const { data } = securityState;
  if ((gone.ok || storageFailed) && data.value)
    data.value = { ...data.value, tokens: data.value.tokens.filter((t) => t.id !== id) };
  if (storageFailed) {
    await reread();
    return { text: deletedText(name, gone.detail), tone: 'error' };
  }
  return settle(gone, `${name} is deleted.`);
}
