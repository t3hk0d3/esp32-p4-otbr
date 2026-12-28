// The filters that a decoded frame offers: made from the filter Wireshark gives for each of its fields.

/** A field as far as the filters need it. */
type Field = { label: string; filter: string; children: Field[] };

/** A device's addresses as Wireshark writes them in a filter. */
export type Address = { short: string | null; long: string | null };
/** The devices at both ends of the radio link, and their network. */
export type RadioAddresses = { pan: string | null; sender: Address; receiver: Address };

/** One thing to filter by. An "Include" replaces the one before with the same `slot`. */
export type FilterLine = { slot: string; name: string; value: string; expression: string };
export type FilterMode = 'include' | 'exclude';

function find(fields: readonly Field[], fits: (field: Field) => boolean): Field | null {
  for (const field of fields) {
    const found = fits(field) ? field : find(field.children, fits);
    if (found) return found;
  }
  return null;
}

/** The first field with this name in its filter, such as "mle.cmd" in "mle.cmd == 4". */
const named = (fields: readonly Field[], name: string) =>
  find(fields, (field) => field.filter.startsWith(`${name} == `));

function valueIn(fields: readonly Field[], name: string): string | null {
  const field = named(fields, name);
  return field?.filter.slice(name.length + 4) ?? null;
}

// --- addresses ---

const address = (fields: readonly Field[], short: string, long: string): Address => ({
  short: valueIn(fields, short),
  long: valueIn(fields, long),
});

/** 0xfff8 to 0xffff are groups of devices, and "no short address". */
export const isBroadcast = ({ short }: Address) => short !== null && Number(short) >= 0xfff8;

/** What a frame to every network has in place of one. */
const ANY_PAN = '0xffff';

export function radioAddresses(fields: readonly Field[]): RadioAddresses {
  const pans = [valueIn(fields, 'wpan.dst_pan'), valueIn(fields, 'wpan.src_pan')];
  return {
    pan: pans.find((pan) => pan !== null && pan !== ANY_PAN) ?? null,
    sender: address(fields, 'wpan.src16', 'wpan.src64'),
    receiver: address(fields, 'wpan.dst16', 'wpan.dst64'),
  };
}

/** Limits a filter to a network: the same short address is another device in another one. */
const inNetwork = (filter: string, pan: string | null) =>
  pan === null ? filter : `${filter} and (wpan.dst_pan == ${pan} or wpan.src_pan == ${pan})`;

/** Finds the frames that tell the address this device's other one belongs to; null when there is nothing to learn. */
export function teachingFilter({ short, long }: Address, pan: string | null): string | null {
  if ((short === null) === (long === null) || isBroadcast({ short, long })) return null;
  const known = short === null ? `wpan.src64 == ${long}` : `wpan.src16 == ${short}`;
  const other = short === null ? 'wpan.src16' : 'wpan.src64';
  return inNetwork(`${known} and ${other}`, pan);
}

const isKnown = ({ short, long }: Address) => short !== null || long !== null;
const textOf = (a: Address) =>
  isBroadcast(a) ? `All devices (${a.short})` : [a.short, a.long].filter(Boolean).join(' · ');
/** Matches either address, in the fields of these names. */
function either({ short, long }: Address, pan: string | null, names: [string, string]): string {
  const byLong = long === null ? null : `${names[1]} == ${long}`;
  if (short === null) return byLong ?? '';
  const byShort = inNetwork(`${names[0]} == ${short}`, pan);
  if (byLong === null) return byShort;
  return pan === null ? `${byShort} or ${byLong}` : `(${byShort}) or ${byLong}`;
}
const asSender = (a: Address, pan: string | null) => either(a, pan, ['wpan.src16', 'wpan.src64']);
const asReceiver = (a: Address, pan: string | null) => either(a, pan, ['wpan.dst16', 'wpan.dst64']);

/** The last 64 bits of an IPv6 address, as 16 hex digits. */
function interfaceId(ip: string): string {
  const [head = '', tail] = ip.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const gap = tail === undefined ? 0 : 8 - left.length - right.length;
  return [...left, ...Array<string>(Math.max(0, gap)).fill('0'), ...right]
    .slice(-4)
    .map((part) => part.padStart(4, '0'))
    .join('');
}
/** Whether an IPv6 address is made from a radio address of this device. */
function isMadeFrom(ip: string, { short, long }: Address): boolean {
  const id = interfaceId(ip);
  if (short !== null && id === `000000fffe00${short.slice(2).padStart(4, '0')}`) return true;
  if (long === null) return false;
  const eui64 = long.replaceAll(':', '');
  // An interface ID has the "universal" bit turned round.
  const first = (Number.parseInt(eui64.slice(0, 2), 16) ^ 2).toString(16).padStart(2, '0');
  return id === first + eui64.slice(2);
}

/** Who a frame that was passed on comes from and goes to, where that is not the device on the radio link. */
function endpoints(fields: readonly Field[], radio: RadioAddresses): FilterLine[] {
  const { pan, sender, receiver } = radio;
  const lines: FilterLine[] = [];
  /** A Zigbee router encrypts what it passes on anew, with its own EUI64. */
  const router = valueIn(fields, 'zbee_sec.src64');
  const relayed = (slot: string, name: string, short: string, long: string, near: Address) => {
    const far = address(fields, short, long);
    const same = far.short !== null ? far.short === near.short : far.long === near.long;
    if (!isKnown(far) || same) return;
    // Wireshark gives the router's for an original sender whose EUI64 it does not know. For the same reason frames
    // are matched by the EUI64 only when there is no short address.
    if (far.long === near.long || far.long === router) far.long = null;
    const only = far.short === null ? far : { ...far, long: null };
    lines.push({ slot, name, value: textOf(far), expression: either(only, pan, [short, long]) });
  };
  for (const [from, to] of [
    ['zbee_nwk.src', 'zbee_nwk.dst'],
    ['6lowpan.mesh.orig', '6lowpan.mesh.dest'],
  ] as const) {
    const short = from.startsWith('6') ? '16' : '';
    relayed('origin', 'Original sender', from + short, `${from}64`, sender);
    relayed('target', 'Final receiver', to + short, `${to}64`, receiver);
  }
  for (const [slot, name, field, near] of [
    ['ipv6 source', 'IPv6 source', 'ipv6.src', sender],
    ['ipv6 destination', 'IPv6 destination', 'ipv6.dst', receiver],
  ] as const) {
    const value = valueIn(fields, field);
    if (value !== null && !isMadeFrom(value, near))
      lines.push({ slot, name, value, expression: `${field} == ${value}` });
  }
  return lines;
}

// --- type and protocol ---

/** "Command: Advertisement (4)" says "Advertisement". */
const meaning = (label: string) =>
  label
    .replace(/^.*?(= )?[^:]*: /, '')
    .replace(/ \((0x)?[\da-f]+\)$/i, '')
    .replace(/^Echo \(ping\) /, 'Ping ');

/** The fields that say what kind of message a frame is, the most telling first, and what goes before their text. */
const TYPES: readonly [RegExp, string][] = [
  [/^mle\.cmd == /, 'MLE '],
  [/^icmpv6\.type == /, ''],
  [/^zbee_zcl[\w.]*\.cmd\.(\w+\.)*id == /, 'Zigbee '],
  [/^zbee_aps\.zdp_cluster == /, 'Zigbee '],
  [/^zbee_aps\.cmd\.id == /, 'Zigbee '],
  [/^zbee_nwk\.cmd\.id == /, 'Zigbee '],
  [/^wpan\.cmd == /, ''],
  // Not for data (1): that is nearly everything.
  [/^wpan\.frame_type == 0x000[^1]/, ''],
];

function typeOf(fields: readonly Field[]): { value: string; expression: string } | null {
  const code = named(fields, 'coap.code');
  if (code) {
    const path = named(fields, 'coap.opt.uri_path_recon');
    return {
      value: ['CoAP', meaning(code.label), path && meaning(path.label)].filter(Boolean).join(' '),
      expression: [code.filter, path?.filter].filter(Boolean).join(' and '),
    };
  }
  const response = named(fields, 'dns.flags.response');
  if (response)
    return {
      value: response.filter.endsWith('True') ? 'DNS response' : 'DNS query',
      expression: response.filter,
    };
  for (const [filter, before] of TYPES) {
    const field = find(fields, (f) => filter.test(f.filter));
    if (field) return { value: before + meaning(field.label), expression: field.filter };
  }
  return null;
}

/** The protocols worth filtering by, the innermost first. */
const PROTOCOLS: readonly [string, string][] = [
  ['mle', 'MLE'],
  ['coap', 'CoAP'],
  ['mdns', 'mDNS'],
  ['dns', 'DNS'],
  ['icmpv6', 'ICMPv6'],
  ['tcp', 'TCP'],
  ['udp', 'UDP'],
  ['ipv6', 'IPv6'],
  ['6lowpan', '6LoWPAN'],
  ['zbee_zcl', 'Zigbee ZCL'],
  ['zbee_zdp', 'Zigbee ZDP'],
  ['zbee_aps', 'Zigbee APS'],
  ['zbee_nwk', 'Zigbee NWK'],
];

// --- lines ---

/** What a frame can be filtered by. `radio` can know more addresses than the frame itself has. */
export function packetFilters(fields: readonly Field[], radio: RadioAddresses): FilterLine[] {
  const { pan, sender, receiver } = radio;
  const from = (a: Address) => asSender(a, pan);
  const to = (a: Address) => asReceiver(a, pan);
  const lines: FilterLine[] = [];
  const add = (slot: string, name: string, value: string, expression: string) =>
    lines.push({ slot, name, value, expression });

  if (isKnown(sender)) add('sender', 'Sender', textOf(sender), from(sender));
  if (isKnown(receiver)) add('receiver', 'Receiver', textOf(receiver), to(receiver));
  lines.push(...endpoints(fields, radio));
  // One kind: no frame is of two protocols that a person would ask for one after the other.
  const type = typeOf(fields);
  if (type) add('what', 'Type', type.value, type.expression);
  const protocol = PROTOCOLS.find(([name]) => fields.some((field) => field.filter === name));
  if (protocol) add('what', 'Protocol', protocol[1], protocol[0]);

  const single = (a: Address) => isKnown(a) && !isBroadcast(a);
  if (single(sender) && single(receiver))
    add(
      'devices',
      'Between these two devices',
      `${sender.short ?? sender.long} and ${receiver.short ?? receiver.long}`,
      `((${from(sender)}) and (${to(receiver)})) or ((${from(receiver)}) and (${to(sender)}))`,
    );
  for (const [who, a] of [
    ['sender', sender],
    ['receiver', receiver],
  ] as const)
    if (single(a)) add('devices', `To or from the ${who}`, textOf(a), `(${from(a)}) or (${to(a)})`);
  return lines;
}

/** The line for one field; null when Wireshark has no filter for it. */
export function valueFilter({ label, filter }: Omit<Field, 'children'>): FilterLine | null {
  if (!filter) return null;
  const [name] = filter.split(' == ', 1);
  return { slot: `field ${name}`, name: 'Selected field', value: label, expression: filter };
}

// --- into the typed filter ---

/** The parts of a filter joined by "and", and whether an "or" outside of brackets joins others. */
function split(text: string): { terms: string[]; hasOr: boolean } {
  const terms = [''];
  let depth = 0;
  let hasOr = false;
  // Texts in quotes, brackets, words and signs, and whatever is between them.
  for (const [part] of text.matchAll(/"(?:\\.|[^"\\])*"?|[([{]|[)\]}]|&&|\|\||\^\^|[\w.:-]+|./gs)) {
    if (/^[([{]$/.test(part)) depth += 1;
    else if (/^[)\]}]$/.test(part)) depth -= 1;
    else if (depth === 0 && /^(and|&&)$/i.test(part)) {
      terms.push('');
      continue;
    } else if (depth === 0 && /^(or|xor|\|\||\^\^)$/i.test(part)) hasOr = true;
    terms[terms.length - 1] += part;
  }
  return { terms: terms.map((term) => term.trim()).filter(Boolean), hasOr };
}

/**
 * Adds a line to a filter. `made` holds the "Include" terms that were added so, with their slots: only those are
 * replaced, never what a person typed.
 */
export function combine(
  text: string,
  { slot, expression }: Pick<FilterLine, 'slot' | 'expression'>,
  mode: FilterMode,
  made: Map<string, string>,
): string {
  const { terms, hasOr } = split(text);
  // In one piece, or the next "Include" could not find it to replace it.
  const parts = split(expression);
  const include = parts.hasOr || parts.terms.length > 1 ? `(${expression})` : expression;
  const exclude = `not (${expression})`;
  const [term, opposite] = mode === 'include' ? [include, exclude] : [exclude, include];
  const kept = (hasOr ? [`(${text.trim()})`] : terms).filter(
    (other) =>
      other !== opposite && other !== term && !(mode === 'include' && made.get(other) === slot),
  );
  if (mode === 'include') made.set(term, slot);
  return [...kept, term].join(' and ');
}
