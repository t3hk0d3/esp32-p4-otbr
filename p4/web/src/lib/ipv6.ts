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
