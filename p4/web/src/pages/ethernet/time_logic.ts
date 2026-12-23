// The time settings: ported from TimeLogic (static/time.js) with today's texts.

import type { DeviceNetwork, DeviceTime } from '../../api/types';
import { vlanLabel } from '../../lib/network_roles';

const SERVER_MAX = 63;
const IFACE_NAMES: Record<string, string> = { mgmt: 'Management', thread_bb: 'Thread backbone' };

export type TimeForm = { enabled: boolean; mode: string; server: string };

export function chip(st: DeviceTime): { text: string; tone: 'ok' | 'warn' | 'plain' } {
  if (!st.enabled) return { text: 'Off', tone: 'plain' };
  if (st.now === null) return { text: 'Clock not set', tone: 'warn' };
  if (st.state === 'synced') return { text: 'Synced', tone: 'ok' };
  if (st.state === 'unreachable') return { text: 'Server not answering', tone: 'warn' };
  return { text: 'Waiting for server', tone: 'plain' };
}

function ago(n: number, unit: string): string {
  return `${n} ${unit}${n === 1 ? '' : 's'} ago`;
}

export function lastSynced(st: DeviceTime): string {
  const s = st.synced_age_s;
  if (s === null || s === undefined)
    return st.now === null ? 'Never since power-up' : 'Before the last restart';
  if (s < 60) return 'Just now';
  if (s < 3600) return ago(Math.floor(s / 60), 'minute');
  if (s < 86400) return ago(Math.floor(s / 3600), 'hour');
  return ago(Math.floor(s / 86400), 'day');
}

/**
 * The source line; with the network read, the DHCP network is named by its tag ("the untagged network", as the TREL
 * card says, or "VLAN 20"), else by the old words.
 */
export function sourceLine(st: DeviceTime, net: DeviceNetwork | null = null): string {
  if (st.source === 'dhcp') {
    const vlan = net?.interfaces?.find((i) => i?.name === st.dhcp_iface)?.vlan;
    const name =
      vlan === 0
        ? 'the untagged network'
        : typeof vlan === 'number'
          ? vlanLabel(vlan)
          : IFACE_NAMES[st.dhcp_iface ?? ''];
    return name ? `from your router (DHCP on ${name})` : 'from your router (DHCP)';
  }
  if (st.source === 'default') return 'default; your router names none';
  if (st.source === 'custom') return 'set here';
  return '';
}

/** Under Custom: what Automatic would use instead; '' when the router offers nothing. */
export function dhcpHint(st: DeviceTime): string {
  const list = st.dhcp_servers ?? [];
  if (!list.length) return '';
  return `Your router offers ${list.join(' and ')}. Automatic would use ${list.length > 1 ? 'them' : 'it'}.`;
}

/** The interface card whose lease named the servers; null when none or not known. */
export function ifaceRow(st: DeviceTime | null): { iface: string; text: string } | null {
  const list = st?.dhcp_servers ?? [];
  if (!st?.dhcp_iface || !list.length) return null;
  return { iface: st.dhcp_iface, text: list.join(', ') };
}

export function fromApi(body: DeviceTime): TimeForm {
  return { enabled: !!body.enabled, mode: body.mode, server: body.server || '' };
}

/** The board's rule: an IPv4 or IPv6 literal or a hostname. Null when valid. */
export function serverError(server: string): string | null {
  if (server === '') return 'Enter a server, or choose Automatic.';
  if (server.length > SERVER_MAX) return `Longer than ${SERVER_MAX} characters.`;
  if (/^[0-9a-fA-F:]+$/.test(server) && (server.match(/:/g) ?? []).length >= 2) return null; // IPv6
  for (const l of server.split('.')) {
    if (!/^[A-Za-z0-9-]+$/.test(l))
      return 'A hostname or an IP address: letters, digits, hyphens and dots.';
    if (l.startsWith('-') || l.endsWith('-'))
      return 'No part of the name may start or end with a hyphen.';
  }
  return null;
}

/** The server is checked only under Custom (Automatic hides the field). */
export function validate(form: TimeForm): { server?: string } {
  if (form.mode !== 'custom') return {};
  const e = serverError(form.server.trim());
  return e ? { server: e } : {};
}

export function dirty(a: TimeForm, b: TimeForm): boolean {
  return a.enabled !== b.enabled || a.mode !== b.mode || a.server.trim() !== b.server.trim();
}

/** The PUT body. Under Automatic a server that is not valid is not sent: the board keeps the stored one. */
export function toBody(form: TimeForm): TimeForm {
  let server = form.server.trim();
  if (form.mode === 'auto' && server !== '' && serverError(server)) server = '';
  return { enabled: !!form.enabled, mode: form.mode, server };
}
