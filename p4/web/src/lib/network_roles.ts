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

/** An IPv6 literal in the browser's canonical form (compressed, lower case); anything else is returned as is. */
function canonical(host: string): string {
  if (!host.includes(':')) return host;
  try {
    return new URL(`http://[${host}]/`).hostname.slice(1, -1);
  } catch {
    return host;
  }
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
  return { host: canonical((host.split('%')[0] ?? '').toLowerCase()), port };
}

/**
 * The interface the page was opened on. With exactly one interface, that one for any page host: a NAT, port-forward
 * or tunnel address still reaches the board through its only network. With two: the one whose IPv4 or IPv6 address
 * the page host is, else, for a name (otbr.local), the only interface with Admin. Null when that is not known.
 */
export function pageVlan(net: DeviceNetwork | null, pageHost: string): NetworkInterface | null {
  const list = Array.isArray(net?.interfaces) ? net.interfaces : [];
  if (list.length === 1) return list[0] ?? null;
  const { host } = splitHost(pageHost);
  const isLiteral = /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':');
  if (isLiteral)
    return (
      list.find(
        (i) =>
          i?.ipv4 === host ||
          (Array.isArray(i?.ipv6) &&
            i.ipv6.some((a) => canonical(String(a).split('%')[0] ?? '') === host)),
      ) ?? null
    );
  const admin = withRole(net, 'admin');
  return admin.length === 1 ? (admin[0] ?? null) : null;
}

/**
 * The network a client reaches what the role serves on: the page's when that carries it, else one that does and has an
 * IPv4 address. Null when no network with an address carries it.
 */
export function networkForRole(
  net: DeviceNetwork | null,
  role: Role,
  pageHost: string,
): NetworkInterface | null {
  const carriers = withRole(net, role);
  const page = pageVlan(net, pageHost);
  if (page && carriers.includes(page)) return page;
  return carriers.find((i) => i !== page && typeof i.ipv4 === 'string' && i.ipv4 !== '') ?? null;
}

/**
 * Where a client reaches what the role serves: the page host as given when the page's network carries it, else the
 * IPv4 address of a network that does, with the page's port. Null when no network with an address carries it.
 *
 * With one network the page's network is always known (`pageVlan`), so the page host is given whatever it is. With
 * two, the same IPv4 fallback applies when the page's network is not known (`pageVlan` is null): a name with two
 * Admin networks, or a literal that is on no interface (a NAT or forwarded address, a global IPv6 address the board
 * does not list). The result is then the role network's address, which the page host's own network may not reach.
 */
export function addressForRole(
  net: DeviceNetwork | null,
  role: Role,
  pageHost: string,
): string | null {
  const network = networkForRole(net, role, pageHost);
  if (!network) return null;
  if (network === pageVlan(net, pageHost)) return pageHost;
  return `${network.ipv4}${splitHost(pageHost).port}`;
}

/** How the Home Assistant texts name the Thread management network. */
export type ThreadMgmtWording = 'single' | 'backbone' | 'other' | 'none';

/**
 * The network Home Assistant reaches the board on (the first with Thread management) and which wording fits it:
 * `single` for one network; `backbone` for two networks when it is the Thread backbone network without Admin (today's
 * split: the management address refuses Thread changes, so the backbone's must be used, also the guess while split
 * mode lists fewer than two networks); `other` for any other carrier, which is named by its tag; `none` when two
 * networks are listed and neither carries it. One rule for the Network page and the Overview.
 */
export function threadMgmtCarrier(net: DeviceNetwork | null): {
  iface: NetworkInterface | null;
  wording: ThreadMgmtWording;
} {
  const count = Array.isArray(net?.interfaces) ? net.interfaces.length : 0;
  const iface = withRole(net, 'thread-mgmt')[0] ?? null;
  if (net?.mode !== 'split' && count <= 1) return { iface, wording: 'single' };
  if (!iface && count >= 2) return { iface, wording: 'none' };
  const roles = iface ? rolesOf(iface) : [];
  const backbone = !roles.includes('admin') && (!iface || roles.includes('thread-backbone'));
  return { iface, wording: backbone ? 'backbone' : 'other' };
}
