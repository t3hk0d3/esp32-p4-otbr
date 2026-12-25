// Checks of IPv6 text before it is sent to the board, which parses these fields with little care.

const GROUP = /^[0-9a-fA-F]{1,4}$/;
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

/** The groups of one side of "::" (or of the whole address); null when one is no group. An IPv4 tail counts as 2. */
function groupCount(part: string, mayEndInIpv4: boolean): number | null {
  if (part === '') return 0;
  const groups = part.split(':');
  let count = 0;
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i] as string;
    const v4 = mayEndInIpv4 && i === groups.length - 1 ? IPV4.exec(g) : null;
    if (v4) {
      if (v4.slice(1).some((octet) => Number(octet) > 255)) return null;
      count += 2;
    } else if (GROUP.test(g)) count += 1;
    else return null;
  }
  return count;
}

/** A single IPv6 address: hex groups, at most one "::", an optional IPv4 tail; no zone and no prefix length. */
export function isIpv6Address(text: string): boolean {
  const t = text.trim();
  if (t === '' || !t.includes(':')) return false;
  const sides = t.split('::');
  if (sides.length > 2) return false;
  if (sides.length === 1) return groupCount(t, true) === 8;
  const head = groupCount(sides[0] as string, false);
  const tail = groupCount(sides[1] as string, true);
  return head !== null && tail !== null && head + tail <= 7;
}

const PREFIX = /^[0-9a-fA-F]{1,4}(:[0-9a-fA-F]{1,4}){0,3}::$/;
const PREFIX_TEXT =
  'On-mesh prefix: up to four groups of a /64 prefix ending in "::", e.g. fd12:3456:789a::.';

/** Why `text` is no on-mesh /64 prefix as the board takes it (it adds "/64" itself); null when it is one. */
export function prefixProblem(text: string): string | null {
  return PREFIX.test(text.trim()) ? null : PREFIX_TEXT;
}

/* ---- the board's own address rules (netcfg's config.c), as strict as the firmware ---- */

const GROUPS = 8;

/** The groups of one side of "::" (or of the whole address); null when one is no group. */
function groupValues(part: string): number[] | null {
  if (part === '') return [];
  const groups = part.split(':');
  return groups.every((g) => GROUP.test(g)) ? groups.map((g) => Number.parseInt(g, 16)) : null;
}

/**
 * The eight 16-bit groups of an address as the board takes it: hex groups and at most one "::" for one or more zero
 * groups. No zone, prefix length, brackets, IPv4 tail or spaces.
 */
export function parseIpv6(text: string): number[] | null {
  const sides = text.split('::');
  if (sides.length > 2) return null;
  const head = groupValues(sides[0] as string);
  const tail = groupValues(sides[1] ?? '');
  if (!head || !tail) return null;
  const zeros = GROUPS - head.length - tail.length;
  if (sides.length === 1 ? zeros !== 0 : zeros < 1) return null;
  return [...head, ...new Array<number>(zeros).fill(0), ...tail];
}

/** The RFC 5952 form: lower case, the longest run of two or more zero groups as "::", the first on a tie. */
export function formatIpv6(groups: readonly number[]): string {
  if (groups.length !== GROUPS) throw new Error('An IPv6 address has eight groups.');
  let start = 0;
  let length = 1; // one zero group alone stays
  for (let i = 0, zeros = 0; i < GROUPS; i++) {
    zeros = groups[i] === 0 ? zeros + 1 : 0;
    if (zeros > length) {
      length = zeros;
      start = i + 1 - zeros;
    }
  }
  const text = (part: readonly number[]) => part.map((g) => g.toString(16)).join(':');
  if (length < 2) return text(groups);
  return `${text(groups.slice(0, start))}::${text(groups.slice(start + length))}`;
}

/** An address field as typed, ready for the checks: without the spaces around it and a trailing "/64". */
export function cleanIpv6Input(text: string): string {
  return text.trim().replace(/\/64$/, '').trimEnd();
}

const EXAMPLE = 'fd00:20::5';

/** Why the cleaned text is no static address the board takes; null when it is one. */
export function staticIpv6Problem(cleaned: string): string | null {
  if (cleaned === '') return `IPv6 address: enter an address, for example ${EXAMPLE}.`;
  const length = /\/(\d+)$/.exec(cleaned)?.[1];
  if (length !== undefined && length !== '64')
    return 'IPv6 address: only /64 is supported; leave the prefix length out.';
  const groups = parseIpv6(cleaned);
  if (!groups) return `IPv6 address: enter one address in plain form, for example ${EXAMPLE}.`;
  const first = groups[0] as number;
  const global = (first & 0xe000) === 0x2000; // 2000::/3
  const uniqueLocal = (first & 0xfe00) === 0xfc00; // fc00::/7
  if ((global || uniqueLocal) && groups.slice(4).every((g) => g === 0))
    return `IPv6 address: this is a network prefix; add the board's own part, for example ${EXAMPLE}.`;
  if (!global && !uniqueLocal)
    return `IPv6 address: use a global or unique-local address of the board, for example 2001:db8:20::5 or ${EXAMPLE}.`;
  return null;
}
