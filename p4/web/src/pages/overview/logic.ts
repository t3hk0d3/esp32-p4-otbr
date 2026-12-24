// What the Overview shows: the wide dashboard's panels and the phone live list's rows. Ported from the Dashboard's
// status.js (haView, radiosView, snifferText, roleLine); every value comes from /device/... answers only.

import type {
  DeviceChannels,
  DeviceDiag,
  DeviceNames,
  DeviceNetwork,
  DeviceRouting,
  DeviceStatus,
  DeviceTopology,
  DeviceUpdate,
  DeviceZigbee,
  SnifferStats,
  ThreadIdentity,
} from '../../api/types';
import { pct } from '../../lib/format';
import { threadMgmtCarrier } from '../../lib/network_roles';
import { ADDRESS_NEEDS_TOKEN, MODE_SHORT, NO_THREAD_MGMT } from '../../lib/words';
import { hrefFor, NAV } from '../../shell/nav';
import { groupHealth, type Health, stripSegments } from '../../shell/status_logic';
import { zhaAddress } from '../zigbee/logic';

export type OverviewData = {
  status: DeviceStatus | null;
  network: DeviceNetwork | null;
  zigbee: DeviceZigbee | null;
  update: DeviceUpdate | null;
  names: DeviceNames | null;
  channels: DeviceChannels | null;
  diag: DeviceDiag | null;
  topology: DeviceTopology | null;
  routing: DeviceRouting | null;
};

export type PanelRow = { label: string; value: string };

export type PanelView = {
  id: 'ha' | 'thread' | 'hardware' | 'board' | 'zigbee';
  title: string;
  /** A link to the page that holds the rest. */
  open: { href: string; label: string } | null;
  /** A value with a Copy button, above the rows. */
  copy: { label: string; value: string } | null;
  rows: PanelRow[];
  /** One line in place of the values, while the stack does not run. */
  off: { text: string; href: string; label: string } | null;
  /** The same under a copied address that needs a token. */
  note: { text: string; href: string; label: string } | null;
};

export type HaView = { url: string | null; shownAs: string | null; note: string | null };

export type RadioRow = { slot: string; mode: string };

export type LiveRow = { id: string; label: string; href: string; value: string | null };

export type LiveGroup = {
  id: string;
  label: string;
  /** The light on the group name; null for groups without a stack. */
  health: Health | null;
  /** Thread's role, or which radio to switch while the stack is off; '' for none. */
  note: string;
  off: boolean;
  rows: LiveRow[];
};

export type BoardRowView = { health: Health; title: string; line: string; href: string };

/** Shown above the last values while the board does not answer. */
export const STALE_TEXT = 'The board does not answer: these are the last values it sent.';

const DASH = '-';
const RADIOS_HREF = hrefFor('radios');

const MODE_WORDS: Record<string, string> = { ...MODE_SHORT, unavailable: 'Unavailable' };
/** Mode words that are names keep their capital inside a sentence. */
const NAMES = new Set([MODE_SHORT.otbr, MODE_SHORT.ziggurat, MODE_SHORT['rcp-proxy']]);

const ROUTING_WORDS: Record<string, string> = { bgp: 'BGP', ripng: 'RIPng', off: 'Off' };

const NOT_JOINED = new Set(['disabled', 'detached']);

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/**
 * The Home Assistant URL and name. Home Assistant must use the address of the network with Thread management: where
 * that is not the one the web UI is on, the other interface refuses Thread changes. Without a network answer there is
 * no address rather than a stale or wrong one; the mDNS name stands in.
 */
export function haView(d: Pick<OverviewData, 'status' | 'network' | 'names'>): HaView {
  const net = d.network;
  const { iface: carrier, wording } = threadMgmtCarrier(net);
  const addr = text(carrier?.ipv4);
  const host = text(d.names?.hostname_live);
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
    shownAs: text(d.names?.ha_name_effective),
    note: notes.join(' '),
  };
}

/** The built-in radio's name before /device/channels gives its label. */
const BUILTIN_LABEL = 'ESP32-C6 (built-in)';

/**
 * The two radio slots from /device/channels (null: not read): the built-in radio by its label, and the open USB radio,
 * else the first present one (a standby dongle must not hide the one that runs).
 */
export function radiosView(channels: DeviceChannels | null): [RadioRow, RadioRow] {
  const list = Array.isArray(channels?.channels) ? channels.channels : null;
  const word = (mode: string) => MODE_WORDS[mode] ?? String(mode);
  if (!list)
    return [
      { slot: BUILTIN_LABEL, mode: DASH },
      { slot: 'USB radio', mode: DASH },
    ];
  const builtin = list.find((c) => c.kind === 'builtin');
  const present = list.filter((c) => c.kind === 'usb' && c.mode !== 'unavailable');
  const usb = present.find((c) => c.open === true) ?? present[0];
  return [
    { slot: builtin?.label || BUILTIN_LABEL, mode: builtin ? word(builtin.mode) : DASH },
    { slot: 'USB radio', mode: usb ? word(usb.mode) : 'Not connected' },
  ];
}

/** The packet capture: the running one, or the last since boot. */
export function snifferText(sn: SnifferStats): { state: string; detail: string } {
  const frames = typeof sn.frames === 'number' ? sn.frames : 0;
  const drops = typeof sn.drops === 'number' ? sn.drops : 0;
  if (sn.active)
    return {
      state: typeof sn.channel === 'number' ? `Capturing on channel ${sn.channel}` : 'Capturing',
      detail: `${frames} frames, ${drops} dropped`,
    };
  if (sn.ended_by_fault)
    return { state: 'Idle', detail: 'The last capture was ended by a radio fault' };
  if (frames) return { state: 'Idle', detail: `Last capture: ${frames} frames, ${drops} dropped` };
  return { state: 'Idle', detail: 'No capture since boot' };
}

/** "Router of ha-thread-bbc1 on channel 15", or "" outside a network or while not known. */
export function roleLine(t: ThreadIdentity | null): string {
  if (!t || t.partial || !t.role || NOT_JOINED.has(t.role)) return '';
  let line = t.role.charAt(0).toUpperCase() + t.role.slice(1);
  if (t.network_name) line += ` of ${t.network_name}`;
  if (t.network_name && t.channel) line += ` on channel ${t.channel}`;
  return line;
}

/** Mean of the cores' 10 s loads, one decimal; null without a number. */
function cpuText(diag: DeviceDiag | null): string | null {
  const loads = (Array.isArray(diag?.cpu) ? diag.cpu : [])
    .map((c) => c?.load_pct?.['10s'])
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (loads.length === 0) return null;
  return pct(loads.reduce((a, b) => a + b, 0) / loads.length);
}

function temperatureText(diag: DeviceDiag | null): string | null {
  const t = diag?.chip_temperature_c;
  return typeof t === 'number' && Number.isFinite(t) ? `${t.toFixed(1)} °C` : null;
}

/** Routers and their children in the last scan result, kept while a new scan runs. */
function meshText(topology: DeviceTopology | null): string | null {
  const routers = topology?.result?.routers;
  if (!Array.isArray(routers)) return null;
  const children = routers.reduce(
    (n, r) => n + (Array.isArray(r?.children) ? r.children.length : 0),
    0,
  );
  return `${plural(routers.length, 'router')}, ${plural(children, 'device')}`;
}

function threadRuns(s: DeviceStatus | null): boolean {
  return s === null || s.mode === 'BR_RUNNING';
}

function zigbeeRuns(s: DeviceStatus | null): boolean {
  return typeof s?.zigbee_channel === 'string' && s.zigbee_channel !== '';
}

function linkText(network: DeviceNetwork | null): string | null {
  const ifaces = Array.isArray(network?.interfaces) ? network.interfaces : [];
  const links = ifaces.map((i) => i?.link).filter((l) => typeof l === 'boolean');
  if (links.length === 0) return null;
  return links.includes(true) ? 'Up' : 'Down';
}

function panel(
  id: PanelView['id'],
  title: string,
  rows: PanelRow[],
  extra: Partial<Pick<PanelView, 'open' | 'copy' | 'off' | 'note'>> = {},
): PanelView {
  return { id, title, rows, open: null, copy: null, off: null, note: null, ...extra };
}

/** What a panel with a plain address says while the login is on. */
function tokenNote(authOn: boolean): PanelView['note'] {
  if (!authOn) return null;
  return { text: ADDRESS_NEEDS_TOKEN, href: hrefFor('security'), label: 'API tokens' };
}

function haPanel(d: OverviewData, authOn: boolean): PanelView {
  const v = haView(d);
  const shownAs = { label: 'Shown as', value: v.shownAs ?? DASH };
  if (!v.url)
    return panel('ha', 'Home Assistant', [{ label: 'URL to enter', value: DASH }, shownAs]);
  return panel('ha', 'Home Assistant', [shownAs], {
    copy: { label: 'URL to enter', value: v.url },
    note: tokenNote(authOn),
  });
}

function threadPanel(d: OverviewData): PanelView {
  const s = d.status;
  if (!threadRuns(s))
    return panel('thread', 'Thread', [], {
      off: {
        text: s?.otbr_channel === null ? 'No radio runs Thread.' : 'Thread is not running.',
        href: RADIOS_HREF,
        label: 'Open Radios',
      },
    });
  const t = s?.thread ?? null;
  return panel(
    'thread',
    'Thread network',
    [
      { label: 'PAN ID', value: text(t?.pan_id) ?? DASH },
      { label: 'Mesh', value: meshText(d.topology) ?? DASH },
    ],
    { open: { href: hrefFor('thread-network'), label: 'Open' } },
  );
}

function hardwarePanel(d: OverviewData): PanelView {
  return panel('hardware', 'Hardware', [
    ...radiosView(d.channels).map((r) => ({ label: r.slot, value: r.mode })),
    { label: 'Ethernet IPv4', value: text(d.status?.eth?.ipv4) ?? DASH },
    { label: 'Link', value: linkText(d.network) ?? DASH },
  ]);
}

function boardPanel(d: OverviewData): PanelView {
  return panel(
    'board',
    'Board',
    [
      { label: 'CPU', value: cpuText(d.diag) ?? DASH },
      { label: 'Temperature', value: temperatureText(d.diag) ?? DASH },
    ],
    { open: { href: hrefFor('board'), label: 'Open' } },
  );
}

function zigbeePanel(d: OverviewData, host: string, authOn: boolean): PanelView {
  const z = d.zigbee;
  const state = z ? stripSegments(d.status, z, true)[2].title : DASH;
  const client = z ? (text(z.client?.address) ?? 'Not connected') : DASH;
  const zha = zhaAddress(d.network, host);
  const rows = [
    { label: 'State', value: state },
    { label: 'Client', value: client },
  ];
  // No address to copy: the row says why (no network carries Zigbee) or shows a dash (the carrier has no IPv4 yet).
  if (!zha.path) rows.push({ label: 'URL for ZHA', value: zha.note ?? DASH });
  return panel('zigbee', 'Zigbee', rows, {
    open: { href: hrefFor('zigbee'), label: 'Open' },
    copy: zha.path ? { label: 'URL for ZHA', value: zha.path } : null,
    note: zha.path ? tokenNote(authOn) : null,
  });
}

/**
 * The wide Overview's panels, in order: Home Assistant, Thread, Hardware, Board, and Zigbee while it runs. `host` is
 * the page's host, which the Zigbee URL for ZHA names; `authOn`: the login is on, so the addresses need a token.
 */
export function overviewPanels(d: OverviewData, host: string, authOn = false): PanelView[] {
  const panels = [haPanel(d, authOn), threadPanel(d), hardwarePanel(d), boardPanel(d)];
  if (zigbeeRuns(d.status)) panels.push(zigbeePanel(d, host, authOn));
  return panels;
}

function threadNetworkValue(t: ThreadIdentity | null | undefined): string | null {
  if (!t || t.partial) return null;
  const parts: string[] = [];
  // 0 means no dataset was read: the channel is unknown, never "ch 0".
  if (typeof t.channel === 'number' && t.channel > 0) parts.push(`ch ${t.channel}`);
  if (text(t.pan_id)) parts.push(t.pan_id as string);
  return parts.length ? parts.join(', ') : null;
}

function routingValue(d: OverviewData): string | null {
  const method = d.routing?.method;
  if (typeof method !== 'string') return null;
  if (method === 'pd') return text(d.status?.pd?.prefix) ? 'Prefix delegated' : 'No prefix';
  return ROUTING_WORDS[method] ?? method;
}

function radiosValue(channels: DeviceChannels | null): string | null {
  if (!Array.isArray(channels?.channels)) return null;
  const [builtin, usb] = radiosView(channels);
  const usbWord = NAMES.has(usb.mode) ? usb.mode : usb.mode.toLowerCase();
  return `${builtin.mode}, USB ${usbWord}`;
}

function zigbeeValue(d: OverviewData): string | null {
  const s = d.status;
  if (!s || s.zigbee_channel === undefined) return null;
  if (!zigbeeRuns(s)) return 'Off';
  const z = d.zigbee;
  if (!z) return null;
  switch (z.state) {
    case 'starting':
      return 'Starting';
    case 'idle':
      return 'Not running';
    case 'no_radio':
      return 'No radio';
    case 'incompatible':
      return 'Not compatible';
    default:
      return z.client ? 'ZHA connected' : 'Waiting for ZHA';
  }
}

/** The live value at the right of a live-list row, by NAV item id; null for none (or nothing read yet). */
export function rowValue(itemId: string, d: OverviewData): string | null {
  switch (itemId) {
    case 'thread-network':
      return threadNetworkValue(d.status?.thread);
    case 'topology':
      return meshText(d.topology);
    case 'routing':
      return routingValue(d);
    case 'radios':
      return radiosValue(d.channels);
    case 'ethernet':
      return text(d.status?.eth?.ipv4);
    case 'firmware':
      if (d.update?.available === true) return 'Update available';
      return text(d.status?.app?.version);
    case 'board': {
      const cpu = cpuText(d.diag);
      return cpu ? `${cpu} CPU` : null;
    }
    case 'zigbee':
      return zigbeeValue(d);
    case 'capture':
      return d.status?.sniffer ? snifferText(d.status.sniffer).state : null;
    default:
      return null;
  }
}

/** The phone's Board row: the strip's board state, its uptime line and the CPU. */
export function boardRow(d: OverviewData, reachable: boolean): BoardRowView {
  const seg = stripSegments(d.status, d.zigbee, reachable)[0];
  const parts = [seg.line, reachable ? rowValue('board', d) : null].filter((p): p is string => !!p);
  return { health: seg.health, title: seg.title, line: parts.join(', '), href: seg.href };
}

/** The phone's live list below the Board row: each NAV group but the top one, with its rows and values. */
export function liveGroups(d: OverviewData, reachable: boolean): LiveGroup[] {
  const s = reachable ? d.status : null;
  return NAV.filter((g) => g.id !== 'top').map((g) => {
    const health = groupHealth(g, s, reachable ? d.zigbee : null);
    const off = health === 'off';
    let note = '';
    if (off) note = `No radio runs ${g.label}`;
    else if (g.stack === 'thread' && reachable) note = roleLine(d.status?.thread ?? null);
    return {
      id: g.id,
      label: g.label ?? '',
      health,
      note,
      off,
      rows: g.items.map((i) => ({
        id: i.id,
        label: i.label,
        href: i.route,
        value: rowValue(i.id, d),
      })),
    };
  });
}
