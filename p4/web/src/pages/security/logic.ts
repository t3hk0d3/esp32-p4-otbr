// What the Security page says: passwords, tokens and refusals, in plain words ("login", never "authentication").

import type { ApiResult } from '../../api/client';
import type { ApiToken, DeviceZigbee, TokenScope } from '../../api/types';
import { errorMessage } from '../../lib/errors';
import { durationText } from '../../lib/format';
import { byteLength } from '../../lib/utf8';

/** AUTH_PASSWORD_MIN and AUTH_PASSWORD_MAX of the board (auth.h): bytes. */
const PASSWORD_MIN_BYTES = 8;
const PASSWORD_MAX_BYTES = 64;
/** AUTH_TOKEN_PREFIX of the board: what every API token starts with. */
const TOKEN_PREFIX = 'otbr_';

export const PASSWORDS_DIFFER = 'The two passwords are not the same.';

/** Why the board would refuse this new password; '' when it would not. */
export function passwordProblem(password: string): string {
  const bytes = byteLength(password);
  if (bytes < PASSWORD_MIN_BYTES) return 'Too short: use at least 8 characters.';
  if (bytes > PASSWORD_MAX_BYTES)
    return 'Too long: use at most 64 characters. A letter such as ä counts as 2, an emoji as 4 or more.';
  if (password.startsWith(TOKEN_PREFIX))
    return `A password cannot start with ${TOKEN_PREFIX}: that is how API tokens start.`;
  return '';
}

/** A token's access in words; full control stands out. */
export function scopeView(scope: TokenScope): { text: string; tone: 'plain' | 'warn' } {
  if (scope === 'admin') return { text: 'Full control', tone: 'warn' };
  const words = { thread: 'Thread', zigbee: 'Zigbee', read: 'Read only' };
  return { text: words[scope], tone: 'plain' };
}

/** "Created 23 Dec 2026"; `now` and `created` are Unix seconds. */
export function createdText(created: number | null, now: number): string {
  if (created === null) return 'Creation date not known';
  const day = (s: number) =>
    new Date(s * 1000).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  return day(created) === day(now) ? 'Created today' : `Created ${day(created)}`;
}

/**
 * Whether the board's clock is surely not set, from what the UI has read anyway. Without a clock the board gives no last
 * use at all, not even for a token in use, and 0 as the start of Zigbee. False also when nothing tells.
 */
export function clockNotSet(tokens: ApiToken[], zigbee: DeviceZigbee | null): boolean {
  if (tokens.some((t) => t.last_used !== null)) return false;
  return tokens.some((t) => t.connected) || zigbee?.started === 0;
}

/**
 * When the token was last used. The board forgets it on a restart, and the clocks of board and browser may differ.
 * `noClock`: the board's clock is not set (clockNotSet).
 */
export function lastUseText(token: ApiToken, now: number, noClock = false): string {
  if (token.connected) return 'connected now';
  if (token.last_used === null) return noClock ? 'last use not known' : 'not used since restart';
  const ago = Math.floor(now - token.last_used);
  return ago < 1 ? 'used just now' : `used ${durationText(ago)} ago`;
}

/** Before the login is turned on: the tokens whose access goes on, full control first. */
export function keptTokens(tokens: ApiToken[]): ApiToken[] {
  return [...tokens].sort((a, b) => Number(b.scope === 'admin') - Number(a.scope === 'admin'));
}

/** What stands before and after the list of keptTokens(). The names are not in it: anyone may have chosen them. */
export function keptTokensText(count: number): { before: string; after: string } {
  const one = count === 1;
  return {
    before: `${one ? '1 token keeps' : `${count} tokens keep`} working after you turn on the login:`,
    after: `Anyone on your network could have created ${one ? 'it: delete it below if you do not know it.' : 'them: delete below those you do not know.'}`,
  };
}

export function sessionsText(sessions: number): string {
  if (sessions === 0) return 'No browser logged in.';
  return `${sessions} browser${sessions === 1 ? '' : 's'} logged in.`;
}

const STOPS: Record<TokenScope, string> = {
  thread: "Home Assistant's Thread integration loses its connection until it gets a new token.",
  zigbee: 'ZHA loses its connection until it gets a new token.',
  read: 'Monitoring that uses it gets no more data until it gets a new token.',
  admin: 'Scripts that use it are refused until they get a new token.',
};

/** What stops working without the token. */
export function deleteText(token: ApiToken, loginOn: boolean): string {
  if (loginOn) return STOPS[token.scope];
  return `While the login is off, an open connection that uses it is interrupted once, and nothing else changes. Once the login is on: ${STOPS[token.scope]}`;
}

/** The board deleted the token, but had trouble with its storage: `detail` says which, and what a restart does. */
export function deletedText(name: string, detail: string | null): string {
  return detail
    ? `${name} is deleted. The board says: ${detail}.`
    : `${name} is deleted, but the board had a problem with its storage. Check this list after the next restart.`;
}

/** Why the board refused a change of the login or a token. */
export function changeErrorText(r: Extract<ApiResult<unknown>, { ok: false }>): string {
  switch (r.error) {
    case 'wrong_password':
      return 'This is not the current password.';
    case 'already_on':
      return 'The login is on already.';
    case 'auth_off':
      return 'The login is off, so there is no password to change.';
    case 'storage_failed':
      return 'The board could not store the change. Try again, or restart the board.';
    default:
      return errorMessage(r);
  }
}
