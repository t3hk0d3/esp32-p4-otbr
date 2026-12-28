import type {
  DeviceNames,
  DeviceNetwork,
  DeviceStatus,
  IpAddr,
  ScannedNetwork,
} from '../../api/types';
import { threadMgmtCarrier, vlanLabel } from '../../lib/network_roles';
import { describeNetwork } from './dataset_logic';

// What the Thread network page shows and sends, apart from the Leader section and the dataset parser. Ported from
// MgmtLogic (mgmt.js), StatusLogic (status.js) and the inline script of the old Network page.

export type LabelValue = { label: string; value: string };

/** The network the board is on, `unknown` when it could not be read, null when it is on none. */
export type CurrentNetwork =
  { name: string; channel: number; panId: string } | { unknown: true } | null;

/** The current network from the board store's status: no dataset (with its key) is fetched for it. */
export function currentNetwork(status: DeviceStatus | null): CurrentNetwork {
  const t = status?.thread;
  if (!t || t.partial) return { unknown: true };
  if (!t.network_name || !t.channel) return null;
  return { name: t.network_name, channel: t.channel, panId: t.pan_id ?? '' };
}

const REPLACED = 'It is replaced, and every device on it has to be joined again.';

/** The question before a scan-join or a form: what happens to the network the board is on. */
export function replaceQuestion(action: string, current: CurrentNetwork): string {
  if (current === null) return `${action}?`;
  if ('unknown' in current)
    return `The network this board is on could not be read; it is replaced, and every device on it has to be joined again. ${action}?`;
  return `This board is on the network ${current.name} (channel ${current.channel}). ${REPLACED} ${action}?`;
}

/** The question before a dataset join. */
export function confirmQuestion(
  target: { name: string; channel: number; panId: string },
  current: CurrentNetwork,
): string {
  const to = describeNetwork(target);
  if (current === null) return `Join ${to}?`;
  if ('unknown' in current)
    return `The network this board is on could not be read; it is replaced by ${to}. Continue?`;
  return `This board is on ${describeNetwork(current)}. That network is replaced by ${to}. Continue?`;
}

export function joinActionText(row: { name: string; channel: number }): string {
  return `Join ${row.name || 'the network'} on channel ${row.channel}`;
}

export function formActionText(form: { networkName: string; channel: string }): string {
  return `Form the network ${form.networkName} on channel ${form.channel.trim()}`;
}

/** The Form fields as typed. */
export type FormValues = {
  networkName: string;
  networkKey: string;
  panId: string;
  channel: string;
  extPanId: string;
};
export type FormField = keyof FormValues;

/** The problems of the Form fields, in field order. */
export function validateForm(form: FormValues): { field: FormField; text: string }[] {
  const problems: { field: FormField; text: string }[] = [];
  const nameBytes = new TextEncoder().encode(form.networkName).length;
  if (form.networkName.trim() === '' || nameBytes > 16)
    problems.push({ field: 'networkName', text: 'Network name: 1 to 16 bytes.' });
  if (!/^[0-9a-fA-F]{32}$/.test(form.networkKey.trim()))
    problems.push({ field: 'networkKey', text: 'Network key: 32 hex characters.' });
  const pan = form.panId.trim();
  if (!/^0x[0-9a-fA-F]{1,4}$/.test(pan) || Number.parseInt(pan.slice(2), 16) === 0xffff)
    problems.push({ field: 'panId', text: 'PAN ID: 0x0000 to 0xfffe, with the 0x prefix.' });
  const channel = form.channel.trim();
  if (!/^\d+$/.test(channel) || Number(channel) < 11 || Number(channel) > 26)
    problems.push({ field: 'channel', text: 'Channel: 11 to 26.' });
  if (!/^[0-9a-fA-F]{16}$/.test(form.extPanId.trim()))
    problems.push({ field: 'extPanId', text: 'Extended PAN ID: 16 hex characters.' });
  return problems;
}

/** The body of POST /form_network: the name as typed, the rest trimmed, the channel a number. */
export function formBody(form: FormValues) {
  return {
    networkName: form.networkName,
    networkKey: form.networkKey.trim(),
    panId: form.panId.trim(),
    channel: Number.parseInt(form.channel.trim(), 10),
    extPanId: form.extPanId.trim(),
  };
}

const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Fresh values for a new network. `randomBytes` must be a cryptographic source (the key comes from it). */
export function randomNetwork(randomBytes: (n: number) => Uint8Array): Omit<FormValues, 'channel'> {
  const pan = hex(randomBytes(2));
  return {
    // 0xffff is the broadcast PAN ID.
    panId: `0x${pan === 'ffff' ? 'fffe' : pan}`,
    networkName: `Thread-${hex(randomBytes(2)).toUpperCase()}`,
    networkKey: hex(randomBytes(16)),
    extPanId: hex(randomBytes(8)),
  };
}

/** Why `text` is no network key for a scan-join; null when it is one. */
export function validateJoinKey(text: string): string | null {
  return /^[0-9a-fA-F]{32}$/.test(text.trim()) ? null : 'The network key has 32 hex characters.';
}

/**
 * The body of POST /join_network. The board reads the network key only; firmware up to 0.8.0 refuses a body without
 * `pskd`.
 */
export function joinBody(index: number, key: string) {
  return { index, credentialType: 'networkKeyType', networkKey: key.trim(), pskd: '' };
}

export type ScanRow = {
  id: number;
  name: string;
  channel: number;
  panId: string;
  extPanId: string;
  signal: string;
};

/** The scan's rows in the board's order. The name comes from a beacon: any text. */
export function scanRows(result: ScannedNetwork[] | null | undefined): ScanRow[] {
  return (result ?? []).map((n) => ({
    id: n.id,
    name: n.nn,
    channel: n.ch,
    panId: n.pi,
    extPanId: n.ep,
    signal: `${n.ri} dBm`,
  }));
}

export function scanSummary(count: number): string {
  return `Found ${count} network(s)`;
}

type Props = Record<string, string> | null | undefined;
const prop = (props: Props, key: string) => props?.[key] || '-';

/** The RLOC16 from the routing locator's last group: "0x7800". */
function rloc16Of(address: string): string {
  if (address === '-' || address === '::') return '-';
  const last = address.split(':').pop() ?? '';
  return /^[0-9a-fA-F]{1,4}$/.test(last) ? `0x${last.toLowerCase().padStart(4, '0')}` : '-';
}

/** Whether the board is on a Thread network, by the role in /get_properties. */
export function joined(props: Props): boolean {
  const role = props?.['Thread:Role'];
  return role === 'child' || role === 'router' || role === 'leader';
}

/** The "Thread network" rows from /get_properties. */
export function networkRows(props: Props): LabelValue[] {
  return [
    { label: 'Name', value: prop(props, 'Network:Name') },
    { label: 'Role', value: prop(props, 'Thread:Role') },
    { label: 'RLOC16', value: rloc16Of(prop(props, 'IPv6:RoutingLocalAddress')) },
    { label: 'Channel', value: prop(props, 'RCP:Channel') },
    { label: 'TX power', value: prop(props, 'RCP:TxPower') },
    { label: 'PAN ID', value: prop(props, 'Network:PANID') },
    { label: 'Extended PAN ID', value: prop(props, 'Network:XPANID') },
    { label: 'Partition ID', value: prop(props, 'Network:PartitionID') },
  ];
}

/** The "Identifiers" rows from /get_properties, without the PSKc (maskPskc). */
export function identifierRows(props: Props): LabelValue[] {
  return [
    { label: 'IEEE EUI-64', value: prop(props, 'RCP:EUI64') },
    { label: 'Border Agent ID', value: prop(props, 'Network:BorderAgentID') },
    { label: 'RLOC', value: prop(props, 'IPv6:RoutingLocalAddress') },
    { label: 'OpenThread', value: prop(props, 'OpenThread:Version') },
  ];
}

/** The PSKc as shown: eight dots whatever its length until it is revealed; "-" for none. */
export function maskPskc(pskc: string | null | undefined, shown: boolean): string {
  if (!pskc || pskc === '-') return '-';
  return shown ? pskc : '••••••••';
}

export type AddressRow = {
  address: string;
  /** The address with its prefix length. */
  text: string;
  origin: string;
  state: 'preferred' | 'deprecated';
};

/** The rows of the Thread addresses table from /ipaddr. */
export function addressRows(list: IpAddr[] | null | undefined): AddressRow[] {
  return (list ?? []).map((a) => ({
    address: a.address,
    text: `${a.address}/${a.prefixLength}`,
    origin: String(a.origin),
    state: a.preferred ? 'preferred' : 'deprecated',
  }));
}

/**
 * The result line after a join attached: the network by the board's own status, and whether it is the one that was
 * asked for (a board that finds no parent can end up leading a network of its own).
 */
export function joinedLine(
  asked: string | null,
  status: DeviceStatus | null,
  role: string,
): string {
  const name = status?.thread?.network_name;
  if (!name) return `Joined as ${role}.`;
  if (asked && asked !== name) return `The board is ${role} on ${name}, not on ${asked}.`;
  return `Joined ${name} as ${role}.`;
}

/**
 * The Home Assistant section's rows beside the URL: the mDNS name and the network Home Assistant reaches the board on
 * (the one with Thread management). Today's wording stays for one network and for a Thread backbone that carries it;
 * "None" when no network carries it (the section's note says why).
 */
export function haFacts(
  network: DeviceNetwork | null,
  names: DeviceNames | null,
): { mdns: string; iface: string } {
  const host = names?.hostname_live;
  const mdns = host ? `${host}.local` : '-';
  const { iface, wording } = threadMgmtCarrier(network);
  if (wording === 'single') return { mdns, iface: 'Ethernet port' };
  if (wording === 'backbone')
    return { mdns, iface: `Thread backbone (VLAN ${iface ? iface.vlan : '?'})` };
  if (wording === 'none') return { mdns, iface: 'None' };
  if (!iface) return { mdns, iface: 'Thread backbone (VLAN ?)' };
  const dhcp = network?.active?.vlans?.find((v) => v?.vlan === iface.vlan)?.ipv4?.dhcp;
  const source = typeof dhcp === 'boolean' ? ` (IPv4 ${dhcp ? 'from DHCP' : 'static'})` : '';
  return { mdns, iface: `${vlanLabel(iface.vlan)}, with Thread management${source}` };
}
