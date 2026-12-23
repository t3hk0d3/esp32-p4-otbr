// What the USB/IP page shows: ported from UsbipLogic (static/usbip.js) with today's texts.

import type { DeviceUsbip, UsbipDevice } from '../../api/types';
import { bytesText, durationText, groupNumber } from '../../lib/format';

export type Tone = 'ok' | 'warn' | 'bad' | 'plain';

const BUSID = '1-1';
const DEFAULT_PORT = 3240;
/** USBIP_INFLIGHT_BYTES (usbip_core.h): what IN reads share. */
const INFLIGHT_SHARED_BYTES = 262144;
/** USBIP_INFLIGHT_HARD (usbip_core.h): the cap on all buffers in flight. */
const INFLIGHT_HARD_BYTES = 417792;
const SPEEDS: Record<string, string> = {
  low: 'low (1.5 Mbit/s)',
  full: 'full (12 Mbit/s)',
  high: 'high (480 Mbit/s)',
};

/** The chip by state; `live`: the cards about the port show. */
const STATES: Record<string, { text: string; tone: Tone; live: boolean }> = {
  no_device: { text: 'No device', tone: 'warn', live: true },
  unsupported: { text: 'Cannot export', tone: 'bad', live: true },
  exportable: { text: 'Ready to attach', tone: 'ok', live: true },
  attached: { text: 'Attached', tone: 'ok', live: true },
  blocked: { text: 'Not running', tone: 'bad', live: false },
};

export type UsbipView = {
  chip: { text: string; tone: Tone };
  show: { device: boolean; client: boolean; stats: boolean; attach: boolean };
  commands: { linux: string[]; windows: string[] };
};

/** The address without a port: "board.lan:80" is "board.lan", "[fd00::1]:80" is "fd00::1". Bare IPv6 stays. */
export function hostOnly(text: string): string {
  const t = String(text || '');
  const v6 = /^\[([^\]]*)\](?::\d+)?$/.exec(t);
  if (v6) return v6[1] ?? '';
  if (t.indexOf(':') !== t.lastIndexOf(':')) return t;
  return t.replace(/:\d+$/, '');
}

function linuxCommands(host: string, busid: string): string[] {
  return [
    '# once per boot of that computer',
    'sudo modprobe vhci-hcd',
    '# see what the board offers, then attach it',
    `usbip list -r ${host}`,
    `sudo usbip attach -r ${host} -b ${busid}`,
    '# done with it',
    'sudo usbip port',
    'sudo usbip detach -p 0',
  ];
}

function windowsCommands(host: string, busid: string): string[] {
  return [
    'REM with usbip-win2 installed, in an admin prompt',
    `usbip list -r ${host}`,
    `usbip attach -r ${host} -b ${busid}`,
  ];
}

/** On, but its start failed at boot: state off with the failure as the reason and no reboot pending. */
export function startFailed(s: DeviceUsbip | null): boolean {
  return !!s && !!s.enabled && s.state === 'off' && !s.pending_reboot && !!s.reason;
}

export function view(status: DeviceUsbip | null, host: string): UsbipView {
  const st = status ? STATES[status.state] : undefined;
  let chip: UsbipView['chip'];
  if (!status) chip = { text: '-', tone: 'plain' };
  else if (st) chip = { text: st.text, tone: st.tone };
  else if (startFailed(status)) chip = { text: 'Not running', tone: 'bad' };
  else if (status.enabled) chip = { text: 'Reboot pending', tone: 'warn' };
  else chip = { text: 'Off', tone: 'plain' };
  const live = !!st?.live;
  const addr = hostOnly(host);
  const busid = status?.device?.busid || BUSID;
  return {
    chip,
    show: { device: live, client: live, stats: live, attach: live },
    commands: { linux: linuxCommands(addr, busid), windows: windowsCommands(addr, busid) },
  };
}

/** "2 h 14 min" since the epoch second `since`; "unknown" while the board's clock is unset (0). */
export function sinceText(since: unknown, nowMs: number): string {
  if (typeof since !== 'number' || since <= 0) return 'unknown';
  return durationText(nowMs / 1000 - since);
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** The text next to the switch. */
export function switchText(s: DeviceUsbip | null): string {
  if (s && !s.enabled && s.active)
    return 'Turns off at the next reboot. Until then the port stays exported.';
  if (!s?.enabled) return 'Off. The USB port belongs to the Radios page.';
  if (STATES[s.state]?.live)
    return `On. Whatever you plug into the USB-A port is offered on TCP ${s.port || DEFAULT_PORT}. Radios on the USB port are not used meanwhile.`;
  return 'On, but not running: see below.';
}

/** What Save and Reboot does, shown next to the button while a change waits. */
export function rebootText(turningOn: boolean): string {
  return turningOn
    ? 'Not saved yet. Save and Reboot restarts the board (about 30 s); afterwards the USB port is shared over the network, and radios on it are not used until you turn USB/IP off; their settings are kept.'
    : 'Not saved yet. Save and Reboot restarts the board (about 30 s); a computer that has the device attached loses it, and radios on the USB port get their settings back.';
}

/** Why USB/IP did not start at boot, for the blocked note. */
export function blockedText(s: DeviceUsbip): string {
  return `USB/IP is on but did not start at boot: ${s.reason || 'a radio on the USB port holds it'}. Thread and Zigbee win over USB/IP: move that radio off the USB port or switch it off on the Radios page, then reboot.`;
}

export function pendingText(s: DeviceUsbip): string {
  return `USB/IP was turned ${s.enabled ? 'on' : 'off'} but the board has not rebooted yet: the change applies after the next reboot.`;
}

/** Rows of the device card: [key, value]. */
export function deviceFacts(d: UsbipDevice): [string, string][] {
  const rows: [string, string][] = [['IDs', `${d.vid}:${d.pid}`]];
  if (d.serial) rows.push(['Serial', d.serial]);
  rows.push(['Speed', SPEEDS[d.speed] || String(d.speed)]);
  rows.push(['Bus id', d.busid]);
  rows.push([
    'Interfaces',
    `${plural(d.interfaces, 'interface', 'interfaces')} · ${plural(d.endpoints, 'endpoint', 'endpoints')}`,
  ]);
  return rows;
}

/** The networks USB/IP listens on (`interface`), in words for "anyone on ...". */
const INTERFACE_WORDS: Record<string, string> = {
  single: 'the Ethernet network',
  mgmt: 'the management network',
  thread_bb: 'the Thread backbone network',
  both: 'either network',
};

/**
 * The security note: who can take the device, by the networks USB/IP listens on (the management network for an
 * unknown value or no status); with no such network, that the server cannot be reached.
 */
export function exposureText(s: DeviceUsbip | null): string {
  if (s?.interface === 'none')
    return 'No network carries USB/IP: the server cannot be reached from any network. Give a network the USB/IP role on the Ethernet page.';
  const who = INTERFACE_WORDS[s?.interface ?? ''] ?? 'the management network';
  return `No password and no encryption: anyone on ${who} can take the device and do anything with it, including flashing it.`;
}

/** The four figures of the counters card, in order. */
export function statFigures(s: DeviceUsbip): { label: string; value: string; sub: string }[] {
  const c = s.counters;
  const m = s.memory;
  return [
    { label: 'Sessions', value: groupNumber(c.sessions), sub: `${c.refused} refused` },
    {
      label: 'Transfers',
      value: groupNumber(c.completed),
      sub: `${plural(c.errors, 'error', 'errors')} · ${c.unlinks} cancelled`,
    },
    {
      label: 'From device',
      value: bytesText(c.bytes_in),
      sub: `to device ${bytesText(c.bytes_out)}`,
    },
    {
      label: 'Buffers in use',
      value: bytesText(m.inflight_bytes),
      sub: `peak ${bytesText(m.inflight_peak)} of ${bytesText(INFLIGHT_HARD_BYTES)} (reads ${bytesText(INFLIGHT_SHARED_BYTES)}) · queue peak ${bytesText(m.waiting_peak)}`,
    },
  ];
}
