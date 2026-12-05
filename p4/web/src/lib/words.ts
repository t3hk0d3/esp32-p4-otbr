// Shared words: mode and stack names, one copy for every page (STYLEGUIDE.md, "Shared words").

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
