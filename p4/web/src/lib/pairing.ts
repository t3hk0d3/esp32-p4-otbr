import type { TokenScope } from '../api/types';
import { byteLength } from './utf8';

// What an API token is for, and what the token dialog gives out for it (docs/superpowers/specs/2026-12-03-auth-design.md,
// Security page). Home Assistant's clients send `user:password@` of an address as Basic auth; the board ignores the user.

export type TokenPurpose = 'thread' | 'zha' | 'monitoring' | 'script';

/** AUTH_TOKENS_MAX and AUTH_TOKEN_NAME_MAX of the board (auth.h). */
export const TOKENS_MAX = 8;
const NAME_MAX_BYTES = 32;

const SCOPES: Record<TokenPurpose, { scope: TokenScope; name: string }> = {
  thread: { scope: 'thread', name: 'Home Assistant' },
  zha: { scope: 'zigbee', name: 'ZHA' },
  monitoring: { scope: 'read', name: 'Monitoring' },
  script: { scope: 'admin', name: 'Script' },
};

/** The access a purpose needs and the name the dialog suggests. */
export function tokenPurpose(id: TokenPurpose): { scope: TokenScope; name: string } {
  return SCOPES[id];
}

/** The purposes in the dialog's order. */
export const PURPOSES: readonly { id: TokenPurpose; label: string; hint: string }[] = [
  { id: 'thread', label: 'Home Assistant, Thread', hint: 'Gives a URL to paste' },
  { id: 'zha', label: 'Home Assistant, Zigbee (ZHA)', hint: 'Gives a path to paste' },
  { id: 'monitoring', label: 'Monitoring', hint: 'Read only: status and metrics' },
  {
    id: 'script',
    label: 'Script with full control',
    hint: 'Can update, restart and change everything',
  },
];

/** `url` with `user:token@` before its host. A token is base64url text: nothing in it needs escaping. */
export function withToken(url: string, user: string, token: string): string {
  return url.replace('://', () => `://${user}:${token}@`);
}

/** Why the board would refuse this token name; '' when it would not. */
export function nameProblem(name: string): string {
  if (name.trim() === '') return 'Enter a name.';
  // biome-ignore lint/suspicious/noControlCharactersInRegex: these are what the board refuses
  if (/[\u0000-\u001f\u007f]/.test(name)) return 'The name must not have control characters.';
  if (byteLength(name.trim()) > NAME_MAX_BYTES)
    return 'Too long: use at most 32 characters. A letter such as ä counts as 2.';
  return '';
}

export type PairingResult = { title: string; label: string; value: string; steps: string };

/** What the dialog shows once for a new token; `address` is Home Assistant's, which the other purposes do not need. */
export function pairingResult(
  purpose: TokenPurpose,
  token: string,
  address: string | null,
): PairingResult {
  if (purpose === 'thread' && address)
    return {
      title: 'Connect Home Assistant',
      label: 'URL',
      value: withToken(address, 'ha', token),
      steps:
        'In Home Assistant: Settings, Devices & services, Add integration, OpenThread Border Router. Already added? Choose Reconfigure.',
    };
  if (purpose === 'zha' && address)
    return {
      title: 'Connect Home Assistant',
      label: 'Path',
      value: withToken(address, 'zha', token),
      steps:
        'In Home Assistant: Settings, Devices & services, Add integration, Zigbee Home Automation. Choose Ziggurat as the radio type and enter this path. Already added? Enter it in place of the old path.',
    };
  return {
    title: 'Token created',
    label: 'Token',
    value: token,
    steps: 'Send it with every request, in the header "Authorization: Bearer <token>".',
  };
}
