import type { DeviceNetwork, DeviceStatus, DeviceZigbee } from '../../api/types';
import { bytesText, epochText, extendedText, groupNumber, hex16 } from '../../lib/format';
import { addressForRole, withRole } from '../../lib/network_roles';
import { radioName } from '../../shell/status_logic';

// What the Zigbee coordinator page shows: ported from ZigbeeLogic (static/zigbee.js) with today's texts. The state's
// title and line are the status strip's (shell/status_logic.ts zigbeeState).

export type LabelValue = { label: string; value: string };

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

/** The facts under the state: which radio, since when, how often it was reset. */
export function stateFacts(z: DeviceZigbee): LabelValue[] {
  const since = z.state === 'running' || z.state === 'no_radio' ? epochText(z.started) : '-';
  return [
    { label: 'Radio', value: z.channel ? radioName(z.channel) : '-' },
    { label: 'Running since', value: since },
    { label: 'Radio resets', value: groupNumber(z.counters?.rcp_resets) },
  ];
}

/** The board's reason as its own line, in the states whose line is not already the reason. */
export function reasonLine(z: DeviceZigbee): string | null {
  if (!z.reason || z.state === 'idle' || z.state === 'incompatible') return null;
  return `Reason: ${z.reason}`;
}

/** The Client card: connected (address, since, frames), the last client that left, or none since start. */
export function clientView(z: DeviceZigbee): {
  chip: { text: string; tone: 'ok' | 'plain' };
  rows: LabelValue[];
} {
  if (z.client)
    return {
      chip: { text: 'connected', tone: 'ok' },
      rows: [
        { label: 'Address', value: z.client.address },
        { label: 'Connected since', value: epochText(z.client.since) },
        {
          label: 'Frames in / out',
          value: `${groupNumber(z.counters?.frames_in)} / ${groupNumber(z.counters?.frames_out)}`,
        },
      ],
    };
  const chip = { text: 'not connected', tone: 'plain' } as const;
  if (z.last_client)
    return {
      chip,
      rows: [
        { label: 'Last client', value: z.last_client.address },
        { label: 'Left', value: epochText(z.last_client.left) },
      ],
    };
  return { chip, rows: [{ label: 'Last client', value: 'none since start' }] };
}

/** The Network card, as ZHA set it; dashes while the stack has no radio configuration. */
export function networkRows(z: DeviceZigbee): LabelValue[] {
  const r = z.radio;
  return [
    { label: 'Channel', value: r ? String(r.channel) : '-' },
    { label: 'PAN ID', value: r ? hex16(r.pan_id) : '-' },
    { label: 'Coordinator', value: r ? extendedText(r.extended_address) : '-' },
    { label: 'Short address', value: r ? hex16(r.short_address) : '-' },
    { label: 'TX power', value: r ? `${r.tx_power_dbm} dBm` : '-' },
  ];
}

/** The Radio traffic card: seven counters since start. */
export function trafficRows(z: DeviceZigbee): LabelValue[] {
  const c = z.counters;
  return [
    { label: 'Received', value: groupNumber(c?.rx) },
    { label: 'Dropped', value: groupNumber(c?.rx_dropped) },
    { label: 'Sent', value: groupNumber(c?.tx) },
    { label: 'Not acknowledged', value: groupNumber(c?.tx_no_ack) },
    { label: 'Channel busy', value: groupNumber(c?.tx_cca) },
    { label: 'Failed', value: groupNumber(c?.tx_failed) },
    { label: 'Energy scans', value: groupNumber(c?.energy_scans) },
  ];
}

/** The Memory card: the coordinator's PSRAM heap now, and its peak in the line under it. */
export function memoryView(z: DeviceZigbee): { current: string; line: string } {
  if (!z.heap) return { current: '-', line: '' };
  return {
    current: bytesText(z.heap.current),
    line: `in use by the coordinator, peak ${bytesText(z.heap.peak)}`,
  };
}

/** The 802.15.4 channel Thread and Zigbee both use, or null (the rule of the Overview's same-channel row). */
export function sharedChannel(status: DeviceStatus | null, z: DeviceZigbee | null): number | null {
  const t = status?.thread ?? null;
  const zc = z?.radio?.channel;
  if (!status?.zigbee_channel || !t || t.partial || !t.channel || t.channel !== zc) return null;
  return t.channel;
}
