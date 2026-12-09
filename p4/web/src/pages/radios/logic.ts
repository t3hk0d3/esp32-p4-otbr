// What the Radios page shows and sends: ported from RadiosLogic (static/radios.js) with today's texts.

import type {
  ChannelInfo,
  DeviceChannels,
  DevicePins,
  DeviceStatus,
  DeviceUsb,
  PinRole,
} from '../../api/types';
import { errorMessage } from '../../lib/errors';
import { MODE_NAMES } from '../../lib/words';
import {
  checkWiring,
  isLocked,
  isWired,
  pinsBody,
  pinsLine,
  samePins,
  type WiringDraft,
} from './wired_logic';

export const DASH = '—';
export const BAUDS = [115200, 230400, 460800, 921600];
export const PORT_DEFAULT = 6638;
export const USBIP_REASON = 'USB is exported over USB/IP';
/** otbr on a standby dongle whose firmware was never detected: the board refuses it (409 undetected). */
export const UNDETECTED_TEXT = 'Detect it first: set rcp-proxy, then otbr.';
export const LOCKED_TEXT = 'Locked: it uses a pin of the maintenance jumper.';
const WIRING_NOT_OFF =
  "The wiring was not changed: the radio's mode is not Off any more. Set the mode to Off and save, then change the wiring.";

export type Tone = 'ok' | 'warn' | 'bad' | 'plain';
export type ModeId = 'off' | 'otbr' | 'rcp-proxy' | 'ziggurat';

/** The mode cards, in order. `needs`: the firmware type the mode runs on. */
export const MODES: { id: ModeId; name: string; desc: string; needs?: string }[] = [
  { id: 'off', name: MODE_NAMES.off, desc: 'Listed, not used.' },
  {
    id: 'otbr',
    name: MODE_NAMES.otbr,
    desc: "This board's own Thread network runs on it.",
    needs: 'spinel',
  },
  {
    id: 'rcp-proxy',
    name: MODE_NAMES['rcp-proxy'],
    desc: 'Its serial line goes to another computer.',
  },
  { id: 'ziggurat', name: MODE_NAMES.ziggurat, desc: 'The on-board Zigbee coordinator.' },
];
const FW_NAMES: Record<string, string> = {
  spinel: 'an OpenThread RCP',
  znp: 'Z-Stack (a Zigbee coprocessor)',
  ezsp: 'EZSP (a Zigbee coprocessor)',
};
const FW_SHORT: Record<string, string> = {
  spinel: 'an OpenThread RCP',
  znp: 'Z-Stack',
  ezsp: 'EZSP',
};

function modeName(id: string): string {
  return MODES.find((m) => m.id === id)?.name ?? String(id);
}

/** The icon a mode shows (an unknown one shows Off's). */
function modeIcon(id: string): ModeId {
  return MODES.some((m) => m.id === id) ? (id as ModeId) : 'off';
}

/**
 * THE one place that decides whether this build can run a mode: the snapshot's `available_modes`; a snapshot without
 * the list (an older board) runs off, otbr and rcp-proxy, and not ziggurat.
 */
export function modeAvailable(mode: string, snapshot: DeviceChannels | null): boolean {
  if (snapshot && Array.isArray(snapshot.available_modes))
    return snapshot.available_modes.includes(mode);
  return mode !== 'ziggurat';
}

export function present(ch: ChannelInfo): boolean {
  return ch.mode !== 'unavailable';
}

/** Plugged in and listed but not open (another one is open): its mode is off; stored_mode is kept. */
export function standby(ch: ChannelInfo): boolean {
  return ch.channel_state === 'standby';
}

/** The mode a Save compares the pick with: a standby dongle is off, whatever is stored for it. */
function savedMode(ch: ChannelInfo): string {
  return standby(ch) ? ch.mode : ch.stored_mode;
}

/** The mode a channel is set to: the stored one while it is unplugged. */
export function currentMode(ch: ChannelInfo): string {
  return present(ch) ? ch.mode : ch.stored_mode;
}

/** Is this channel's USB port exported over USB/IP? */
export function external(snapshot: DeviceChannels | null, ch: ChannelInfo): boolean {
  return !!snapshot && snapshot.usbip === true && !!ch.usb;
}

export function findChannel(snapshot: DeviceChannels | null, id: string): ChannelInfo | null {
  return snapshot?.channels.find((c) => c.id === id) ?? null;
}

export function labelOf(snapshot: DeviceChannels | null, id: string): string {
  return findChannel(snapshot, id)?.label ?? String(id);
}

function openMax(snapshot: DeviceChannels | null): number {
  return typeof snapshot?.usb_open_max === 'number' ? snapshot.usb_open_max : 1;
}

/** The open dongle a save of `pick` on standby dongle `ch` closes, or null. */
function closedBy(
  snapshot: DeviceChannels | null,
  ch: ChannelInfo,
  pick: string,
): ChannelInfo | null {
  if (!standby(ch) || pick === 'off') return null;
  const open = (snapshot?.channels ?? []).filter((c) => !!c.usb && c.open === true);
  return open.length === 0 || open.length < openMax(snapshot) ? null : (open[0] ?? null);
}

/** The unplugged or standby USB radios holding Thread or Zigbee that a save of `pick` stores off (one-USB-mode rule). */
function holdersOff(
  snapshot: DeviceChannels | null,
  ch: ChannelInfo,
  pick: string,
  closed: ChannelInfo | null,
): { radio: ChannelInfo; stops: string }[] {
  if (!ch.usb || pick === 'off' || pick === savedMode(ch)) return [];
  const max = openMax(snapshot);
  let kept = 1;
  const out: { radio: ChannelInfo; stops: string }[] = [];
  for (const c of snapshot?.channels ?? []) {
    if (!c.usb || c.id === ch.id || (closed && c.id === closed.id) || c.stored_mode === 'off')
      continue;
    if (kept < max) kept++;
    else if (c.stored_mode === 'otbr' && pick !== 'otbr') out.push({ radio: c, stops: 'Thread' });
    else if (c.stored_mode === 'ziggurat' && pick !== 'ziggurat')
      out.push({ radio: c, stops: 'Zigbee' });
  }
  return out;
}

/** What a save of `pick` does to the other USB radios; '' when nothing else changes. */
export function closingNote(
  snapshot: DeviceChannels | null,
  ch: ChannelInfo,
  pick: string,
): string {
  const parts: string[] = [];
  const closed = closedBy(snapshot, ch, pick);
  if (closed) {
    const was = closed.stored_mode;
    const stops =
      was === 'otbr' && pick !== 'otbr'
        ? 'Thread'
        : was === 'ziggurat' && pick !== 'ziggurat'
          ? 'Zigbee'
          : '';
    if (stops)
      parts.push(
        `Saving closes ${closed.label}; it goes off and ${stops} stops. The board reboots.`,
      );
    else
      parts.push(
        `Saving closes ${closed.label}; it goes off.${pick === 'otbr' || pick === 'ziggurat' ? ' The board also reboots.' : ''}`,
      );
  }
  for (const h of holdersOff(snapshot, ch, pick, closed))
    parts.push(
      `${h.radio.label} stops holding ${h.stops}: only one USB radio keeps a mode, so it is stored off.`,
    );
  return parts.join(' ');
}

/**
 * The other channel Thread runs on (the one a move takes Thread from), or null. The board's `otbr_channel` says it
 * when it is not null; only without it the stored modes are looked at.
 */
export function threadElsewhere(
  snapshot: DeviceChannels | null,
  ch: ChannelInfo,
  status: DeviceStatus | null,
): { id: string; label: string } | null {
  const running = status?.otbr_channel;
  if (typeof running === 'string')
    return running === ch.id
      ? null
      : (findChannel(snapshot, running) ?? { id: running, label: running });
  return snapshot?.channels.find((c) => c.id !== ch.id && c.stored_mode === 'otbr') ?? null;
}

/** What a save that enters or leaves Zigbee does (a reboot); '' otherwise or for an unplugged radio. */
export function rebootNote(
  snapshot: DeviceChannels | null,
  ch: ChannelInfo,
  pick: string,
  status: DeviceStatus | null,
): string {
  if (!present(ch) || (pick === 'ziggurat') === (ch.mode === 'ziggurat')) return '';
  const running = status?.otbr_channel;
  const threadHere = typeof running === 'string' ? running === ch.id : ch.stored_mode === 'otbr';
  if (pick === 'ziggurat' && threadHere)
    return 'Saving reboots the board and starts Zigbee on this radio. Thread stops: no other radio runs it, so its devices lose the border router until you set another radio to Thread.';
  const from = threadElsewhere(snapshot, ch, status);
  if (!from)
    return pick === 'otbr'
      ? 'Saving reboots the board and starts Thread on this radio; Zigbee stops.'
      : 'Saving reboots the board.';
  if (pick === 'otbr')
    return `Saving reboots the board and moves Thread from ${from.label} to this radio; Zigbee stops. Thread devices lose the border router for about 20 s.`;
  return 'Saving reboots the board. Thread restarts with it: its devices lose the border router for about 20 s.';
}

/** The otbr note when no reboot is involved. */
export function moveText(
  snapshot: DeviceChannels | null,
  ch: ChannelInfo,
  status: DeviceStatus | null,
): string {
  const from = threadElsewhere(snapshot, ch, status);
  if (!from) return 'Saving starts the Thread border router on this radio.';
  return `Saving moves Thread from ${from.label} to this radio. Thread devices lose the border router for a few seconds; the network and its settings stay the same. If this radio does not start, Thread stays on this radio in fault (it does not switch back): save otbr here again to retry, or move it to another radio.`;
}

function firmwareUnknown(ch: ChannelInfo): boolean {
  const type = ch.firmware?.type;
  return !type || type === 'unknown';
}

/** Why a mode card of this channel can't be picked ('' when it can). */
export function cardWhy(mode: string, ch: ChannelInfo, snapshot: DeviceChannels | null): string {
  if (external(snapshot, ch)) return 'USB/IP is on: turn it off to change the mode.';
  if (isLocked(ch)) return mode === 'off' ? '' : LOCKED_TEXT;
  if (!modeAvailable(mode, snapshot)) return 'Not in this build';
  if (!present(ch)) {
    if (mode === ch.stored_mode) return '';
    // A wired radio is never unplugged: it is unavailable only while a rewire or a delete closes it.
    return isWired(ch)
      ? 'The radio is restarting: try again in a moment.'
      : 'Plug it in to change the mode.';
  }
  if (isWired(ch) && (mode === 'otbr' || mode === 'ziggurat')) {
    // While the board checks the firmware (after an add or a rewire) it refuses a start on the radio (409 busy).
    if (ch.channel_state === 'reinit')
      return 'The board is checking its firmware: try again in a moment.';
    // The board refuses Thread and Zigbee on a wired radio whose firmware it did not detect (409 incompatible).
    if (firmwareUnknown(ch)) return 'No firmware answered on its pins: check the wiring.';
  }
  if (mode === 'otbr' && standby(ch) && firmwareUnknown(ch)) return UNDETECTED_TEXT;
  const needs = MODES.find((m) => m.id === mode)?.needs;
  const type = ch.firmware?.type;
  if (needs && type && FW_NAMES[type] && type !== needs)
    return `Needs ${FW_NAMES[needs]}; this stick runs ${FW_SHORT[type]}.`;
  if (mode === 'rcp-proxy' && ch.rcp_proxy === null) return 'No driver for this adapter.';
  return '';
}

function capitalize(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

function stateView(ch: ChannelInfo): { text: string; tone: Tone } {
  if (!present(ch)) return { text: 'Unplugged', tone: 'plain' };
  if (ch.state === 'fault') return { text: `Fault${ch.error ? `: ${ch.error}` : ''}`, tone: 'bad' };
  if (ch.state === 'starting') return { text: 'Starting', tone: 'warn' };
  if (ch.state === 'busy') return { text: 'Busy', tone: 'warn' };
  if (ch.state === 'running') {
    const ps = ch.mode === 'rcp-proxy' ? ch.rcp_proxy?.state : null;
    if (ps === 'backoff')
      return {
        text: `Backoff${ch.rcp_proxy?.last_error ? `: ${ch.rcp_proxy.last_error}` : ''}`,
        tone: 'warn',
      };
    return { text: ps ? capitalize(ps) : 'Running', tone: 'ok' };
  }
  return { text: capitalize(ch.state || 'idle'), tone: 'plain' };
}

function activityText(ch: ChannelInfo): string {
  if (!present(ch)) return 'Settings are kept';
  const p = ch.rcp_proxy;
  if (ch.mode === 'rcp-proxy' && p && ch.state === 'running') {
    if (p.peer) return `to ${p.peer}`;
    return p.direction === 'connect' ? `dialing ${p.host}:${p.port}` : `waiting on port ${p.port}`;
  }
  if (ch.mode === 'off' || !ch.counters) return '';
  return `${ch.counters.frames_in} frames in · ${ch.counters.drops} drops`;
}

export type RowView = {
  gone: boolean;
  external: boolean;
  /** The icon: a mode, or "gone" for an unplugged radio. */
  icon: ModeId | 'gone';
  modeText: string;
  modeSub: string;
  fwText: string;
  fwSub: string;
  /** Under the name: a wired radio's id and pins; '' for the other radios (the row then shows the id alone). */
  idSub: string;
  state: { text: string; tone: Tone };
  activity: string;
};

/** A wired radio's row: it is never unplugged, it can be locked, and the board checks its firmware when asked. */
function wiredRow(v: RowView, ch: ChannelInfo, table: DevicePins | null): RowView {
  v.idSub = pinsLine(ch, table);
  if (isLocked(ch)) {
    v.state = { text: 'Locked', tone: 'bad' };
    v.activity = ch.error || ch.channel_reason || '';
  } else if (!present(ch)) {
    v.gone = false;
    v.icon = modeIcon(ch.stored_mode);
    v.modeText = modeName(ch.stored_mode);
    v.state = { text: 'Restarting', tone: 'warn' };
    v.activity = '';
  } else if (ch.channel_state === 'reinit') {
    v.fwText = 'Checking…';
    v.fwSub = '';
  } else if (ch.mode === 'off' && ch.stored_mode === 'off' && ch.error) {
    // Nothing answered on its pins; an earlier firmware record can still be there.
    v.fwSub = ch.error;
  }
  return v;
}

/** Everything a table row shows. `table`: the board's pins, for a wired radio's header labels. */
export function rowView(
  ch: ChannelInfo,
  snapshot: DeviceChannels | null,
  table: DevicePins | null = null,
): RowView {
  if (isWired(ch)) return wiredRow(plainRow(ch, snapshot), ch, table);
  return plainRow(ch, snapshot);
}

function plainRow(ch: ChannelInfo, snapshot: DeviceChannels | null): RowView {
  const gone = !present(ch);
  const fw = ch.firmware;
  const v: RowView = {
    gone,
    external: false,
    icon: modeIcon(ch.mode),
    modeText: modeName(ch.mode),
    modeSub: '',
    fwText: fw ? `${fw.type || DASH} ${fw.version || DASH}` : DASH,
    fwSub: fw ? fw.chip || DASH : '',
    idSub: '',
    state: stateView(ch),
    activity: activityText(ch),
  };
  if (external(snapshot, ch)) {
    v.external = true;
    v.icon = modeIcon(ch.stored_mode);
    v.modeText = `${modeName(ch.stored_mode)} (when USB/IP is off)`;
    v.state = { text: 'USB/IP', tone: 'plain' };
    v.activity = ch.channel_reason || USBIP_REASON;
  } else if (standby(ch)) {
    v.icon = modeIcon(ch.stored_mode);
    v.modeText = `${modeName(ch.stored_mode)} (stored)`;
    v.state = { text: 'Standby', tone: 'plain' };
    v.activity = ch.channel_reason || '';
  } else if (gone) {
    v.icon = 'gone';
    v.modeText = `${modeName(ch.stored_mode)} (when back)`;
  } else if (ch.mode === 'off' && ch.stored_mode !== 'off') {
    v.icon = 'off';
    v.modeText = `Off, stored: ${modeName(ch.stored_mode)}`;
    v.modeSub = ch.error || '';
  }
  return v;
}

/** Subtitle of the dialog: id and what runs on the radio. */
export function subtitle(ch: ChannelInfo): string {
  const fw = ch.firmware;
  return ch.id + (fw ? ` · ${fw.type || DASH} ${fw.version || DASH} · ${fw.chip || DASH}` : '');
}

export type ProxySettings = {
  direction: string;
  adapter: string;
  port: number;
  host: string;
  framing: string;
};

export function proxyOf(ch: ChannelInfo): ProxySettings {
  const p = ch.rcp_proxy;
  return {
    direction: p ? p.direction : 'listen',
    adapter: p ? p.adapter : 'tcp',
    port: p ? p.port : PORT_DEFAULT,
    host: p ? p.host : '',
    framing: p ? p.framing : 'hdlc',
  };
}

/** The dialog's choices at Save; port and baud as typed. */
export type Draft = {
  pick: string;
  touched: boolean;
  direction: string;
  adapter: string;
  framing: string;
  host: string;
  port: string;
  baud: string;
  flow: boolean;
  /** A wired radio's name and pins; null for the other radios. */
  wiring: WiringDraft | null;
};

function wholeNumber(text: string, min: number, max: number): number | null {
  const t = String(text).trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n >= min && n <= max ? n : null;
}

/**
 * What Save sends: {error} or {requests, move}. Settings go first and the mode alone after them (the API refuses a
 * start, move or stop of Thread that carries settings); otbr on a radio that runs rcp-proxy sets it off first.
 * A wired radio's name and new pins travel with the settings; the board takes new pins only while its stored mode is
 * off. `field`: the wiring field an error is about.
 */
export function plan(
  ch: ChannelInfo,
  snapshot: DeviceChannels | null,
  draft: Draft,
  status: DeviceStatus | null,
):
  | { error: string; field?: PinRole | 'name' }
  | { requests: Record<string, unknown>[]; move: boolean } {
  const settings: Record<string, unknown> = {};
  const wiring = isWired(ch) ? draft.wiring : null;
  if (wiring) {
    const problem = checkWiring(wiring);
    if (problem) return { error: problem.text, field: problem.field };
    const name = wiring.name.trim();
    if (name !== ch.label) settings.label = name;
    const pins = pinsBody(wiring);
    if (!(ch.uart && samePins(pins, ch.uart.pins))) {
      // The dialog only lets the pins change while the stored mode is off; it left Off since (another tab).
      if (ch.stored_mode !== 'off') return { error: WIRING_NOT_OFF };
      settings.pins = pins;
    }
  }
  if (ch.usb || wiring) {
    const baud = wholeNumber(draft.baud, 1, 4000000);
    if (baud !== null && baud !== ch.line?.baud) settings.baud = baud;
    // A wired radio has flow control only with RTS and CTS wired: dropping them switches it off in the same request
    // (the board refuses the pins otherwise and never switches it off by itself).
    const can = wiring ? wiring.rts !== '' && wiring.cts !== '' : !!ch.caps?.flow_control;
    const flow = can && !!draft.flow;
    if ((can || wiring) && flow !== !!ch.line?.flow_control) settings.flow_control = flow;
  }
  if (draft.pick === 'rcp-proxy') {
    const old = proxyOf(ch);
    const port = wholeNumber(draft.port, 1, 65535);
    if (port === null) return { error: 'The port must be a number from 1 to 65535.' };
    const host = String(draft.host).trim();
    if (draft.direction === 'connect' && host === '')
      return { error: 'Connect needs the host to dial.' };
    if (host.length > 63) return { error: 'The host is at most 63 characters.' };
    const px: Record<string, unknown> = {};
    if (draft.direction !== old.direction) px.direction = draft.direction;
    if (draft.adapter !== old.adapter) px.adapter = draft.adapter;
    if (port !== old.port) px.port = port;
    if (host !== old.host) px.host = host;
    if (draft.framing !== old.framing) px.framing = draft.framing;
    if (Object.keys(px).length) settings.rcp_proxy = px;
  }
  const requests: Record<string, unknown>[] = [];
  if (Object.keys(settings).length) requests.push(settings);
  let move = false;
  if (present(ch) && draft.touched && draft.pick !== savedMode(ch)) {
    // The cards of a locked radio are disabled; a pick made before it was locked is not sent either.
    if (isLocked(ch) && draft.pick !== 'off') return { error: LOCKED_TEXT };
    if (draft.pick === 'otbr' && ch.mode === 'rcp-proxy') requests.push({ mode: 'off' });
    requests.push({ mode: draft.pick });
    move = draft.pick === 'otbr' && !!threadElsewhere(snapshot, ch, status);
  }
  return { requests, move };
}

const CODE_TEXT: Record<string, string> = {
  mode_taken: 'Another radio already runs this mode.',
  incompatible: "The radio's firmware does not fit this mode.",
  unavailable: 'The radio is not plugged in or has no driver.',
  not_available: 'This mode is not in this build.',
  c6_busy:
    'The on-board radio is busy: a firmware job runs, or a client is connected to its proxy.',
  drain_timeout: 'The previous radio did not stop in time, so Thread did not move.',
  port_taken: "Another radio's proxy already listens on this port.",
  unknown_channel: 'This radio is no longer known to the board.',
  in_use: 'This radio is in use. Only an unplugged radio can be forgotten.',
  pin_unavailable: 'A pin is not usable on this board.',
  pin_taken: 'A pin is used by the other wired radio.',
  no_free_port: 'The board takes 2 wired radios. Delete one first.',
  no_free_channel:
    'The board remembers 8 radios and all are used. Forget an unplugged USB radio first.',
  not_started: 'The radio service is not running yet. Try again in a moment.',
  undetected: UNDETECTED_TEXT,
};

export type ErrorBody = { error?: unknown; detail?: unknown } | null;

/** Text for a refused PUT or DELETE (status and the error body, null when it had none). */
export function errorText(status: number, body: ErrorBody): string {
  const code = typeof body?.error === 'string' ? body.error : '';
  const detail = typeof body?.detail === 'string' ? body.detail : '';
  if (code === 'probe_failed')
    return `The test run failed${detail ? `: ${detail}` : ''}. Thread stays where it is.`;
  if (code === 'busy')
    return `The board is busy${detail ? `: ${detail}` : ''}. Try again in a moment.`;
  if (code === 'bad_value')
    return `Refused${detail ? `: ${detail}` : ' (a value is not accepted)'}.`;
  if ((code === 'pin_unavailable' || code === 'pin_taken' || code === 'in_use') && detail)
    return `Refused: ${detail}.`;
  if (code === 'port_taken') return CODE_TEXT.port_taken + (detail ? ` (${detail})` : '');
  if (code === 'failed') return `The change failed on the board${detail ? ` (${detail})` : ''}.`;
  if (CODE_TEXT[code]) return CODE_TEXT[code] as string;
  return errorMessage({ ok: false, status, error: code, detail: detail || null });
}

/** A PUT's answer as Save keeps it; status 0 with `message` for no answer. */
export type Reply = {
  status: number;
  body: (ErrorBody & Record<string, unknown>) | null;
  message?: string;
};

/** What the dialog says when Save's PUTs stopped at a refusal; what the PUTs before it did comes first. */
export function saveFailureText(requests: Record<string, unknown>[], replies: Reply[]): string {
  const last = replies[replies.length - 1] as Reply;
  const why = last.status === 0 ? (last.message ?? '') : errorText(last.status, last.body);
  let settings = false;
  let off = false;
  for (let i = 0; i < replies.length - 1; i++) {
    if (requests[i]?.mode === 'off') off = true;
    else if (requests[i]?.mode === undefined) settings = true;
  }
  if (off)
    return `${settings ? 'The settings were saved and the radio was switched off' : 'The radio was switched off'} (its proxy stopped), but Thread did not start on it. ${why}`;
  if (settings) return `The settings were saved, but the mode change failed: ${why}`;
  return why;
}

/** The header chip: where Thread runs. Null on an older board (no otbr_channel) or before any status. */
export function threadChip(
  s: DeviceStatus | null,
  label: string | null,
): { text: string; tone: 'ok' | 'warn' } | null {
  if (!s || s.otbr_channel === undefined) return null;
  if (s.otbr_channel === null) return { text: 'No radio in Thread mode', tone: 'warn' };
  const name = label || s.otbr_channel;
  if (s.mode === 'BR_RUNNING' || s.mode === 'SNIFFER')
    return { text: `Thread runs on: ${name}`, tone: 'ok' };
  const why =
    s.mode === 'STARTING'
      ? 'starting'
      : s.mode === 'RADIO_FAULT'
        ? `fault${s.fault_reason ? `: ${s.fault_reason}` : ''}`
        : s.mode === 'NO_RADIO'
          ? s.fault_reason || 'not available'
          : String(s.mode).toLowerCase();
  return { text: `Thread on ${name}: ${why}`, tone: 'warn' };
}

/* ---- USB port speed ---- */

export const USB_NAMES: Record<string, string> = { high: 'High-Speed', full: 'Full-Speed' };
const USB_SPEEDS = ['high', 'full'];
const USB_COST =
  'Full-Speed runs everything on the port at 12 Mbit/s, so USB/IP of High-Speed devices such as flash drives is slower. Radios are Full-Speed anyway. The change applies after a restart.';
const USB_HUB_NOTE = 'Radios behind a hub need USB port speed Full-Speed';

/** Is this a /device/usb body the card can show? */
export function usbValid(u: unknown): u is DeviceUsb {
  const v = u as Partial<DeviceUsb> | null;
  return (
    !!v &&
    USB_SPEEDS.includes(String(v.speed)) &&
    USB_SPEEDS.includes(String(v.active)) &&
    USB_SPEEDS.includes(String(v.default)) &&
    typeof v.hub === 'boolean'
  );
}

export function usbHubNote(u: unknown): string {
  return usbValid(u) && u.hub && u.active === 'high' ? USB_HUB_NOTE : '';
}

export function usbRestartNeeded(u: unknown): boolean {
  return usbValid(u) && u.speed !== u.active;
}

export function usbCost(u: DeviceUsb): string {
  return `${USB_COST} Board default: ${USB_NAMES[u.default]}.`;
}
