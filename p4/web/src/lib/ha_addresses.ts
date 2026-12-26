import type { DeviceNames, DeviceNetwork, DeviceStatus } from '../api/types';
import { addressForRole, threadMgmtCarrier, withRole } from './network_roles';
import { NO_THREAD_MGMT } from './words';

// The addresses to enter in Home Assistant: one for its OpenThread Border Router integration, one for ZHA.

export type HaView = { url: string | null; shownAs: string | null; note: string | null };

/** What the board said last; null for what was not read. */
export type HaSource = {
  status: DeviceStatus | null;
  network: DeviceNetwork | null;
  names: DeviceNames | null;
};

/**
 * The Home Assistant URL and name. Home Assistant must use the address of the network with Thread management: where
 * that is not the one the web UI is on, the other interface refuses Thread changes. Without a network answer there is
 * no address rather than a stale or wrong one; the mDNS name stands in.
 */
export function haView(d: HaSource): HaView {
  const net = d.network;
  const { iface: carrier, wording } = threadMgmtCarrier(net);
  const addr = carrier?.ipv4 || null;
  const host = d.names?.hostname_live || null;
  const dhcp = net?.active?.vlans?.find((v) => v?.vlan === carrier?.vlan)?.ipv4?.dhcp === true;
  const notes: string[] = [];
  if (d.status && d.status.mode !== 'BR_RUNNING')
    notes.push('Home Assistant can use the board once the border router runs.');
  if (wording === 'backbone')
    notes.push(
      'Home Assistant must reach the Thread backbone address; the management address refuses Thread changes.',
    );
  else if (wording === 'none')
    notes.push(
      `${NO_THREAD_MGMT}: Home Assistant and Thread changes are refused on every address. Give a network that role on the Ethernet page.`,
    );
  else if (wording === 'other')
    notes.push(
      'Home Assistant must reach the address of the network with Thread management; the other address refuses Thread changes.',
    );
  else
    notes.push('Home Assistant finds the board by mDNS when both are on the same network segment.');
  if (addr && dhcp)
    notes.push('The address comes from DHCP: give it a reservation so the URL stays valid.');
  return {
    url: addr ? `http://${addr}` : host ? `http://${host}.local` : null,
    shownAs: d.names?.ha_name_effective || null,
    note: notes.join(' '),
  };
}

/** The path Home Assistant's ZHA connects to, on the address this page was opened at. */
export function zhaPath(host: string): string {
  return `ws://${host}/zigbee`;
}

/** The note when no network carries the Zigbee role. */
export const NO_ZIGBEE_NETWORK =
  'No network carries Zigbee. Give one the Zigbee role on the Ethernet page.';

/**
 * Where ZHA connects: the page host when the network the page was opened on carries Zigbee, else the address of one
 * that does. `path` is null (with the note when no network has the role) when there is no address to give; before the
 * network is read the page host stands in.
 */
export function zhaAddress(
  net: DeviceNetwork | null,
  pageHost: string,
): { path: string | null; note: string | null } {
  if (!Array.isArray(net?.interfaces) || net.interfaces.length === 0)
    return { path: zhaPath(pageHost), note: null };
  const address = addressForRole(net, 'zigbee', pageHost);
  if (address) return { path: zhaPath(address), note: null };
  return { path: null, note: withRole(net, 'zigbee').length === 0 ? NO_ZIGBEE_NETWORK : null };
}
