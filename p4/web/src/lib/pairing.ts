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
  if (/[\u0000-\u001f\u007f-\u009f]/.test(name))
    return 'The name must not have control characters.';
  if (byteLength(name.trim()) > NAME_MAX_BYTES)
    return 'Too long: use at most 32 characters. A letter such as ä counts as 2.';
  return '';
}

/** One way through Home Assistant's dialogs, for a user in the situation its title names; `caution` is about its last step. */
export type PairingGuide = { title: string; warning?: string; steps: string[]; caution?: string };

export type PairingResult = {
  title: string;
  label: string;
  value: string;
  steps: string;
  guides?: PairingGuide[];
};

export const ZHA_DO_NOT_ADD =
  'Do not add ZHA again: Home Assistant then resets the adapter it used before, which is this board.';

/**
 * ZHA of Home Assistant 2026.12. It has no Reconfigure, and adding it a second time is its way to move to a new adapter:
 * that resets the adapter at the old path, here the same board. Its "Migrate automatically" restores a stored backup over
 * the network that runs on the board. An old one sets the frame counters back, and devices then ignore the coordinator:
 * only "Keep adapter network settings" writes nothing.
 */
const ZHA_GUIDES: PairingGuide[] = [
  {
    title: 'ZHA is not set up yet',
    steps: [
      'Choose Add integration, then Zigbee Home Automation.',
      'At the serial port, choose Enter manually and paste the path.',
      'When it asks for the Adapter type, choose Ziggurat.',
      'Leave the port settings as they are and submit.',
    ],
  },
  {
    title: 'ZHA already uses this board',
    warning: ZHA_DO_NOT_ADD,
    steps: [
      'Open Zigbee Home Automation, choose Configure and submit.',
      'Choose "Change the current adapter\'s settings".',
      'Go on with steps 2 to 4 above.',
      'If it asks how to migrate, choose "Migrate manually", then "Keep adapter network settings".',
    ],
    caution:
      'Do not choose "Erase network settings and create a new network": you would have to pair every Zigbee device again.',
  },
];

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
        'In Home Assistant: Settings, Devices & services, Add integration, OpenThread Border Router. Already added? Choose Reconfigure. Before Home Assistant 2026.11 there is no Reconfigure: delete the entry and add it again.',
    };
  if (purpose === 'zha' && address)
    return {
      title: 'Connect Home Assistant',
      label: 'Path',
      value: withToken(address, 'zha', token),
      steps: 'In Home Assistant, open Settings, Devices & services.',
      guides: ZHA_GUIDES,
    };
  return {
    title: 'Token created',
    label: 'Token',
    value: token,
    steps: 'Send it with every request, in the header "Authorization: Bearer <token>".',
  };
}
