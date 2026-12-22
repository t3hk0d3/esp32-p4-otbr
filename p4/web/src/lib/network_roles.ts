// What each network carries: the role helper every page that names a network reads. Wire names and order are the
// firmware's (docs/superpowers/specs/2026-12-18-vlan-roles-design.md, section 5).

import type { DeviceNetwork, NetworkInterface, Role } from '../api/types';

/** The six roles in matrix order. */
export const ROLES: readonly Role[] = [
  'admin',
  'thread-mgmt',
  'thread-backbone',
  'rcp-proxy',
  'usb-ip',
  'zigbee',
];

/** What an older firmware's interface carried, by its name. */
const BY_NAME: Record<string, Role[]> = {
  eth: [...ROLES],
  mgmt: ['admin', 'rcp-proxy', 'usb-ip', 'zigbee'],
  thread_bb: ['thread-mgmt', 'thread-backbone', 'rcp-proxy'],
};

/** The roles of an interface; one without `roles` is read by its name. */
export function rolesOf(i: NetworkInterface): Role[] {
  if (Array.isArray(i.roles)) return i.roles;
  return [...(BY_NAME[i.name] ?? [])];
}

/** The tag in words: "Untagged" or "VLAN 20". */
export function vlanLabel(vlan: number): string {
  return vlan === 0 ? 'Untagged' : `VLAN ${vlan}`;
}

/** The interfaces that carry the role, in list order. */
export function withRole(net: DeviceNetwork | null, role: Role): NetworkInterface[] {
  const list = Array.isArray(net?.interfaces) ? net.interfaces : [];
  return list.filter((i) => i && rolesOf(i).includes(role));
}

/** A page host split into its host (no brackets, no zone) and its ":port" (or ''). */
function splitHost(pageHost: string): { host: string; port: string } {
  const bracket = /^\[([^\]]*)\](:\d+)?$/.exec(pageHost);
  let host = pageHost;
  let port = '';
  if (bracket) {
    host = bracket[1] ?? '';
    port = bracket[2] ?? '';
  } else {
    const colon = /^([^:]*):(\d+)$/.exec(pageHost);
    if (colon) {
      host = colon[1] ?? '';
      port = `:${colon[2]}`;
    }
  }
  // A zone (fe80::1%25en1 in a URL, fe80::1%en1 as the browser may give it) is not part of the address.
  return { host: (host.split('%')[0] ?? '').toLowerCase(), port };
}

/**
 * The interface the page was opened on: the one whose IPv4 or IPv6 address the page host is, else, for a name
 * (otbr.local), the only interface with Admin. Null when that is not known.
 */
export function pageVlan(net: DeviceNetwork | null, pageHost: string): NetworkInterface | null {
  const list = Array.isArray(net?.interfaces) ? net.interfaces : [];
  const { host } = splitHost(pageHost);
  const isLiteral = /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':');
  if (isLiteral)
    return (
      list.find(
        (i) =>
          i?.ipv4 === host ||
          (Array.isArray(i?.ipv6) && i.ipv6.some((a) => String(a).toLowerCase() === host)),
      ) ?? null
    );
  const admin = withRole(net, 'admin');
  return admin.length === 1 ? (admin[0] ?? null) : null;
}

/**
 * Where a client reaches what the role serves: the page host as given when the page's network carries it, else the
 * IPv4 address of a network that does, with the page's port. Null when no network with an address carries it.
 */
export function addressForRole(
  net: DeviceNetwork | null,
  role: Role,
  pageHost: string,
): string | null {
  const carriers = withRole(net, role);
  const page = pageVlan(net, pageHost);
  if (page && carriers.includes(page)) return pageHost;
  const other = carriers.find((i) => i !== page && typeof i.ipv4 === 'string' && i.ipv4 !== '');
  return other ? `${other.ipv4}${splitHost(pageHost).port}` : null;
}
