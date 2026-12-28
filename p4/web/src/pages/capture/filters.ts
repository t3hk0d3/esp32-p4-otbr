// The quick filters of the packet capture and the display filter they make together with the typed one.

export type QuickFilter =
  'hide_acks' | 'hide_beacons' | 'thread_control' | 'coap' | 'dns' | 'not_decrypted';

/** `hide` leaves the frames out; the `show` filters that are on together show the frames of any of them. */
export const QUICK_FILTERS: readonly {
  id: QuickFilter;
  label: string;
  effect: 'hide' | 'show';
  expression: string;
}[] = [
  { id: 'hide_acks', label: 'Hide acks', effect: 'hide', expression: 'wpan.frame_type == 2' },
  {
    id: 'hide_beacons',
    label: 'Hide beacons',
    effect: 'hide',
    expression: 'wpan.frame_type == 0 || wpan.cmd == 7',
  },
  {
    id: 'thread_control',
    label: 'Thread control',
    effect: 'show',
    expression: 'mle || (coap && udp.port == 61631)',
  },
  { id: 'coap', label: 'CoAP', effect: 'show', expression: 'coap' },
  { id: 'dns', label: 'DNS', effect: 'show', expression: 'dns || mdns' },
  {
    id: 'not_decrypted',
    label: 'Not decrypted',
    effect: 'show',
    // Secured acks (frame type 2) always report a decrypt error: they carry a check value and nothing to decrypt.
    expression:
      '(wpan.decrypt_error && wpan.frame_type != 2) || (mle && !mle.cmd) || zbee_sec.encrypted_payload',
  },
];

/** What the filter help offers: filters that all work as they are. */
export const FILTER_EXAMPLES: readonly { expression: string; meaning: string }[] = [
  { expression: 'mle', meaning: 'Thread link and routing messages' },
  { expression: 'icmpv6', meaning: 'Pings and other IPv6 control messages' },
  { expression: 'zbee_nwk', meaning: 'Zigbee network frames' },
  { expression: 'zbee_zcl', meaning: 'Zigbee commands and reports, such as on and off' },
  { expression: 'wpan.src16 == 0x0400', meaning: 'Sent by the device with this short address' },
  { expression: 'wpan.dst16 == 0xffff', meaning: 'Sent to all devices' },
  { expression: 'wpan-tap.rss < -70', meaning: 'Received weakly: below -70 dBm' },
  { expression: 'coap or dns', meaning: 'Either of the two' },
  { expression: 'udp and not coap', meaning: 'The first, but not the second' },
];

export const DEFAULT_QUICK: ReadonlySet<QuickFilter> = new Set(['hide_acks', 'hide_beacons']);

/**
 * The whole display filter: past the `hiddenFrames` at the start of the analyzer's file, matching the typed filter,
 * of one of the kinds that are on, and of none that are hidden. The typed filter must be valid on its own.
 */
export function composeFilter(
  typed: string,
  quick: ReadonlySet<QuickFilter>,
  hiddenFrames: number,
): string {
  const on = QUICK_FILTERS.filter((f) => quick.has(f.id));
  const show = on.filter((f) => f.effect === 'show').map((f) => `(${f.expression})`);
  return [
    ...(hiddenFrames > 0 ? [`frame.number > ${hiddenFrames}`] : []),
    ...(typed.trim() ? [`(${typed.trim()})`] : []),
    ...on.filter((f) => f.effect === 'hide').map((f) => `!(${f.expression})`),
    ...(show.length ? [`(${show.join(' || ')})`] : []),
  ].join(' && ');
}
