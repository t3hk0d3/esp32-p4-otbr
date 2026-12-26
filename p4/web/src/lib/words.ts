// Shared words: mode and stack names, one copy for every page (STYLEGUIDE.md, "Shared words").

import type { Ipv6Mode, Role } from '../api/types';

export type ModeId = 'off' | 'otbr' | 'rcp-proxy' | 'ziggurat';
export type StackName = 'thread' | 'zigbee';

/** A radio mode's full name, as the Radios page names it. */
export const MODE_NAMES: Record<ModeId, string> = {
  off: 'Off',
  otbr: 'Thread border router',
  'rcp-proxy': 'RCP proxy',
  ziggurat: 'Zigbee (Ziggurat)',
};

/** A radio mode's short name, for tables, chips and sentences. */
export const MODE_SHORT: Record<ModeId, string> = {
  off: 'Off',
  otbr: 'Thread',
  'rcp-proxy': 'RCP proxy',
  ziggurat: 'Zigbee',
};

export const STACK_NAMES: Record<StackName, string> = { thread: 'Thread', zigbee: 'Zigbee' };

/** A network role's name and what it serves, as the mockup words them. */
export const ROLE_WORDS: Record<Role, { name: string; hint: string }> = {
  admin: { name: 'Admin', hint: 'web UI, device API' },
  'thread-mgmt': { name: 'Thread management', hint: 'REST API, border agent' },
  'thread-backbone': { name: 'Thread backbone', hint: 'routing, TREL, discovery' },
  'rcp-proxy': { name: 'RCP proxy', hint: 'radio access over TCP and UDP' },
  'usb-ip': { name: 'USB/IP', hint: 'USB devices over the network' },
  zigbee: { name: 'Zigbee', hint: 'ZHA connection' },
};

/** A network's IPv6 mode, as the Ethernet page names it. */
export const IP6_MODE_WORDS: Record<Ipv6Mode, string> = {
  slaac: 'Automatic (SLAAC + RDNSS)',
  static: 'Static',
  off: 'Off',
};

/** Why the board refuses a Thread change from this page: the network it is open on lacks Thread management. */
export const NOT_THREAD_MGMT =
  'This network does not carry Thread management: give it that role on the Ethernet page.';

/** No network carries Thread management (two networks): Home Assistant and Thread changes reach the board nowhere. */
export const NO_THREAD_MGMT = 'No network carries Thread management';

/** Beside a plain Home Assistant or ZHA address while the login is on. */
export const ADDRESS_NEEDS_TOKEN = 'The login is on: this address needs a token.';

/** Where a network trial is kept from: the board takes Keep new settings on a network with the Admin role only. */
export const TRIAL_KEPT_FROM = 'a network that carries Admin';
