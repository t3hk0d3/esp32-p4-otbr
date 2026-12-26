// What the shell says about the board, Thread and Zigbee: the status strip, the group lights, the problem rows and
// the trial banner. Texts come from the old Dashboard (status.js, zigbee.js) and device_common.js.

import type { DeviceNetwork, DeviceStatus, DeviceUpdate, DeviceZigbee } from '../api/types';
import { durationText, formatRemaining } from '../lib/format';
import { hrefFor, type NavGroup } from './nav';

export type Health = 'ok' | 'warn' | 'fault' | 'off' | 'unknown';

export type StripSegment = {
  id: 'board' | 'thread' | 'zigbee';
  health: Health;
  title: string;
  line: string;
  href: string;
};

export type ProblemRow = {
  id: string;
  health: 'warn' | 'fault';
  title: string;
  text: string;
  href: string;
  action: string;
};

export type TrialView = { active: boolean; remainingText: string; leftPct: number };

/** Words for a light where only its name can carry the state (tiny lights, group lights). */
export const HEALTH_WORD: Record<Health, string> = {
  ok: 'OK',
  warn: 'warning',
  fault: 'fault',
  off: 'off',
  unknown: 'unknown',
};

const BOARD_HREF = hrefFor('board');
const THREAD_HREF = hrefFor('thread-network');
const ZIGBEE_HREF = hrefFor('zigbee');
const RADIOS_HREF = hrefFor('radios');
const FIRMWARE_HREF = hrefFor('firmware');
const CAPTURE_HREF = hrefFor('capture');

const STORAGE_FAULT = 'storage unavailable';
const STORAGE_FULL_FAULT = 'storage full';
const STORAGE_FAULTS = [STORAGE_FAULT, STORAGE_FULL_FAULT];
const WRONG_CHIP_FAULT = 'wrong radio chip';
/** RADIO_FAULT reasons that concern the whole board (but for storage, only while the built-in radio is Thread's). */
const BOARD_FAULTS = [
  ...STORAGE_FAULTS,
  'esp-hosted firmware',
  'no rcp firmware',
  WRONG_CHIP_FAULT,
];

/** The old trial window, NETCFG_TRIAL_TIMEOUT_S. */
const TRIAL_WINDOW_S = 300;

type Reason = string | null | undefined;

function withReason(reason: Reason): string {
  return reason ? ` (${reason})` : '';
}

/** "esp32c6" is "ESP32-C6": a radio chip id as the board's silkscreen names it. */
function chipName(id: string): string {
  return id.replace(/^esp32(\w+)$/, (_, v: string) => `ESP32-${v.toUpperCase()}`);
}

/** The radio file names of a radio chip ("esp32c5": c5_rcp.bin, c5_installer.bin); the C6's without one. */
function radioFiles(chip: string | null | undefined): { rcp: string; installer: string } {
  const short = /^esp32(c\d+)$/.exec(chip ?? '')?.[1] ?? 'c6';
  return { rcp: `${short}_rcp.bin`, installer: `${short}_installer.bin` };
}

function wrongChipText(s: DeviceStatus): string {
  const advice = "Install the right board's firmware from the Flash page.";
  if (!s.radio_chip || !s.radio_wrong_chip)
    return `This firmware is for a board with another radio chip than this board has. ${advice}`;
  return `This firmware is for a board with an ${chipName(s.radio_chip)}; this board has an ${chipName(s.radio_wrong_chip)}. ${advice}`;
}

function faultText(s: DeviceStatus): string {
  const reason = s.fault_reason;
  const files = radioFiles(s.radio_chip);
  if (reason === WRONG_CHIP_FAULT) return wrongChipText(s);
  if (reason === 'no rcp firmware')
    return `The radio has no firmware, so the Thread network cannot start. Install ${files.rcp} on the Firmware page.`;
  if (reason === 'rcp incompatible')
    return `The radio firmware does not match this build, so the Thread network cannot start. Install the ${files.rcp} of the same release.`;
  if (reason === 'esp-hosted firmware')
    return `The radio still runs its factory ESP-Hosted firmware. On the Firmware page, install ${files.installer} once, then ${files.rcp} of the same release.`;
  if (reason === 'rom recovery failed')
    return 'Rewriting the radio over the maintenance jumper failed. Reboot the board, or use Recover radio on the Firmware page.';
  if (reason === STORAGE_FAULT)
    return 'The settings storage did not start, so the Thread network cannot start. The rest of the board works; see Troubleshooting in the documentation.';
  if (reason === STORAGE_FULL_FAULT)
    return 'The settings storage is full, so the Thread network cannot start. The rest of the board works, but may not save changes; see Troubleshooting in the documentation.';
  return `The radio stopped answering${withReason(reason)}. Updating or recovering the radio firmware may help.`;
}

/** A fault of a USB radio that runs Thread: nothing on the Firmware page installs into it. */
function dongleFaultText(reason: Reason): string {
  return `The USB radio that runs Thread did not answer as an OpenThread RCP${withReason(reason)}, so the Thread network cannot start. Check that it runs OpenThread RCP firmware, or choose another radio on the Radios page.`;
}

function isDongle(s: DeviceStatus): boolean {
  return typeof s.otbr_channel === 'string' && !s.otbr_channel.startsWith('builtin-');
}

function isBoardFault(s: DeviceStatus): boolean {
  if (s.mode !== 'RADIO_FAULT' || !BOARD_FAULTS.includes(s.fault_reason ?? '')) return false;
  return STORAGE_FAULTS.includes(s.fault_reason ?? '') || !isDongle(s);
}

/** No firmware this board accepts fixes a wrong radio chip, so only the other faults link the Firmware page. */
function boardFaultHref(s: DeviceStatus): string {
  return s.fault_reason === WRONG_CHIP_FAULT ? BOARD_HREF : FIRMWARE_HREF;
}

/** The radio fault's text and link, for the Thread segment and the problem row. */
function radioFault(s: DeviceStatus): { text: string; href: string } {
  if (isDongle(s)) return { text: dongleFaultText(s.fault_reason), href: RADIOS_HREF };
  return { text: faultText(s), href: boardFaultHref(s) };
}

function segment(
  id: StripSegment['id'],
  health: Health,
  title: string,
  line: string,
  href: string,
): StripSegment {
  return { id, health, title, line, href };
}

function boardSegment(s: DeviceStatus | null, reachable: boolean): StripSegment {
  if (!reachable)
    return segment('board', 'unknown', 'No answer from the board', 'Retrying', BOARD_HREF);
  if (!s) return segment('board', 'unknown', 'Waiting for the board', '', BOARD_HREF);
  if (isBoardFault(s))
    return segment('board', 'fault', 'Board fault', faultText(s), boardFaultHref(s));
  const up = typeof s.uptime_s === 'number' ? `Up ${durationText(s.uptime_s)}` : '';
  return segment('board', 'ok', 'Board OK', up, BOARD_HREF);
}

function runningSegment(s: DeviceStatus): StripSegment {
  const t = s.thread ?? null;
  if (!t || t.partial) return segment('thread', 'ok', 'Thread running', '', THREAD_HREF);
  if (t.role === 'disabled' || t.role === 'detached')
    return segment(
      'thread',
      'warn',
      `Thread ${t.role}`,
      'This border router is not part of a Thread network yet.',
      THREAD_HREF,
    );
  const parts: string[] = [];
  if (t.network_name) parts.push(t.network_name);
  // 0 means no dataset was read: the channel is unknown, never "channel 0".
  if (t.channel) parts.push(`channel ${t.channel}`);
  const title = t.role ? `Thread ${t.role}` : 'Thread running';
  return segment('thread', 'ok', title, parts.join(', '), THREAD_HREF);
}

function snifferLine(s: DeviceStatus): string {
  const stopped = 'The Thread network is stopped until the capture ends.';
  const ch = s.sniffer?.channel;
  const frames = s.sniffer?.frames;
  if (typeof ch !== 'number' || typeof frames !== 'number') return stopped;
  return `Channel ${ch}, ${frames} frames so far. ${stopped}`;
}

function threadSegment(s: DeviceStatus | null, reachable: boolean): StripSegment {
  if (!reachable || !s) return segment('thread', 'unknown', 'Thread unknown', '', THREAD_HREF);
  if (s.otbr_channel === null)
    return segment('thread', 'off', 'Thread off', 'No radio runs Thread', RADIOS_HREF);
  if (isBoardFault(s))
    return segment('thread', 'fault', 'Thread cannot start', 'See the board status.', BOARD_HREF);
  switch (s.mode) {
    case 'BR_RUNNING':
      return runningSegment(s);
    case 'SNIFFER':
      return segment('thread', 'warn', 'Packet capture running', snifferLine(s), CAPTURE_HREF);
    case 'RADIO_FAULT': {
      const f = radioFault(s);
      return segment('thread', 'fault', 'Radio fault', f.text, f.href);
    }
    case 'NO_RADIO':
      return segment(
        'thread',
        'warn',
        'No Thread radio',
        `No radio runs the Thread border router${withReason(s.fault_reason)}. Choose or plug in its radio on the Radios page.`,
        RADIOS_HREF,
      );
    case 'STARTING':
      return segment(
        'thread',
        'warn',
        'Thread starting',
        'The Thread stack is starting. This takes a few seconds after a boot or a radio update.',
        THREAD_HREF,
      );
    default:
      return segment(
        'thread',
        'unknown',
        'Thread unknown',
        typeof s.mode === 'string' ? s.mode : '',
        THREAD_HREF,
      );
  }
}

/** The radio behind a mux channel id: "builtin-c6" is "ESP32-C6 (built-in)", "usb-..." a stick. */
export function radioName(channel: string | null | undefined): string {
  if (channel?.startsWith('builtin-'))
    return `ESP32-${channel.slice('builtin-'.length).toUpperCase()} (built-in)`;
  return channel ? `USB radio ${channel}` : 'radio';
}

/** Today's Zigbee banner (zigbee.js heroFor); its info and idle tones are warnings here. */
export function zigbeeState(z: DeviceZigbee): { health: Health; title: string; line: string } {
  const radio = radioName(z.channel);
  switch (z.state) {
    case 'starting':
      return {
        health: 'warn',
        title: 'Coordinator starting',
        line: `The coordinator is starting on the ${radio}.`,
      };
    case 'idle':
      return {
        health: 'warn',
        title: 'Coordinator not running',
        line: z.reason || 'The coordinator is not running.',
      };
    case 'incompatible':
      return {
        health: 'fault',
        title: 'Radio not compatible',
        line: z.reason || 'The radio firmware does not fit this build.',
      };
    case 'no_radio':
      return {
        health: 'fault',
        title: 'No radio',
        line: `The ${radio} is not detected. The coordinator keeps the network in memory and ZHA stays connected, but nothing is sent or received. Once the radio is back it carries on: no restart, no re-pairing.`,
      };
    default:
      if (z.client) {
        const ch = z.radio?.channel;
        return {
          health: 'ok',
          title: 'Coordinator running',
          line: `${typeof ch === 'number' ? `Channel ${ch} on the ` : 'Running on the '}${radio}. ZHA is connected.`,
        };
      }
      return {
        health: 'warn',
        title: 'Waiting for Home Assistant',
        line: `The coordinator runs on the ${radio} and keeps the network going (routing, sleepy devices), but nothing controls it until ZHA connects.`,
      };
  }
}

function zigbeeSegment(
  s: DeviceStatus | null,
  z: DeviceZigbee | null,
  reachable: boolean,
): StripSegment {
  if (!reachable || !s || s.zigbee_channel === undefined)
    return segment('zigbee', 'unknown', 'Zigbee unknown', '', ZIGBEE_HREF);
  if (s.zigbee_channel === null)
    return segment('zigbee', 'off', 'Zigbee off', 'No radio runs Zigbee', ZIGBEE_HREF);
  if (!z) return segment('zigbee', 'unknown', 'Zigbee unknown', '', ZIGBEE_HREF);
  const v = zigbeeState(z);
  return segment('zigbee', v.health, v.title, v.line, ZIGBEE_HREF);
}

/** The three segments of the status strip (and of the phone's tiny lights). */
export function stripSegments(
  s: DeviceStatus | null,
  z: DeviceZigbee | null,
  reachable: boolean,
): [StripSegment, StripSegment, StripSegment] {
  return [boardSegment(s, reachable), threadSegment(s, reachable), zigbeeSegment(s, z, reachable)];
}

/** The light on a group name: the state of its stack; null for groups without one. */
export function groupHealth(
  group: NavGroup,
  s: DeviceStatus | null,
  z: DeviceZigbee | null = null,
): Health | null {
  if (group.stack === 'thread') return threadSegment(s, true).health;
  if (group.stack === 'zigbee') return zigbeeSegment(s, z, true).health;
  return null;
}

const FAULT_ACTION: Record<string, string> = {
  [FIRMWARE_HREF]: 'Open firmware',
  [RADIOS_HREF]: 'Open Radios',
  [BOARD_HREF]: 'Open Board',
};

function faultRows(s: DeviceStatus): ProblemRow[] {
  const rows: ProblemRow[] = [];
  const storageFault = s.mode === 'RADIO_FAULT' && STORAGE_FAULTS.includes(s.fault_reason ?? '');
  if (s.mode === 'RADIO_FAULT' && !storageFault) {
    // Where the strip links for the same text: the Firmware page for every C6 fault, Radios for a USB radio's.
    const f = radioFault(s);
    rows.push({
      id: 'radio-fault',
      health: 'fault',
      title: isBoardFault(s) ? 'Board fault' : 'Radio fault',
      text: f.text,
      href: f.href,
      action: FAULT_ACTION[f.href] ?? 'Open',
    });
  }
  if (storageFault || s.storage_ok === false) {
    rows.push({
      id: 'storage',
      health: 'fault',
      title:
        storageFault && s.fault_reason === STORAGE_FULL_FAULT
          ? 'Settings storage full'
          : 'Settings storage failed',
      text: storageFault ? faultText(s) : 'Settings are not saved.',
      href: FIRMWARE_HREF,
      action: 'Open firmware',
    });
  }
  return rows;
}

function sameChannelRow(s: DeviceStatus, z: DeviceZigbee | null): ProblemRow | null {
  const t = s.thread ?? null;
  const zc = z?.radio?.channel;
  if (!s.zigbee_channel || !t || t.partial || !t.channel || t.channel !== zc) return null;
  return {
    id: 'same-channel',
    health: 'warn',
    title: 'Thread and Zigbee on the same channel',
    text: `Thread and Zigbee both use channel ${t.channel}. They share the air, so each slows the other under load: move one of them to another channel.`,
    href: ZIGBEE_HREF,
    action: 'Open Zigbee',
  };
}

/** What the update offers, by the board's reason: a newer build, a release beside a development build, or the radio. */
function updateTitle(u: DeviceUpdate): string {
  const name = u.release?.tag || u.release?.app;
  if (u.app === 'newer') return name ? `Firmware ${name} available` : 'Firmware update available';
  // A development build: the release is not known to be newer (old firmware.js chip: "<tag> available").
  if (u.app === 'unknown') return name ? `Release ${name} available` : 'Release available';
  if (u.rcp_differs) return 'Radio firmware differs';
  return 'Firmware update available';
}

function updateRow(u: DeviceUpdate | null): ProblemRow | null {
  if (u?.available !== true) return null;
  const running = u.running?.app;
  return {
    id: 'update',
    health: 'warn',
    title: updateTitle(u),
    text: running ? `You run ${running}` : '',
    href: FIRMWARE_HREF,
    action: 'Update',
  };
}

/** Problems and offers for the top of the Overview, faults first. */
export function problemRows(input: {
  status: DeviceStatus | null;
  zigbee: DeviceZigbee | null;
  update: DeviceUpdate | null;
}): ProblemRow[] {
  const s = input.status;
  const rows = s ? faultRows(s) : [];
  const shared = s ? sameChannelRow(s, input.zigbee) : null;
  if (shared) rows.push(shared);
  const offer = updateRow(input.update);
  if (offer) rows.push(offer);
  return rows;
}

/** The offline banner: no answer, and how long ago the last one came (as today's lastSeenText). */
export function offlineText(
  lastAnswerAtMs: number | null,
  nowMs: number,
): { title: string; line: string } {
  const title = 'No answer from the board';
  if (lastAnswerAtMs === null) return { title, line: 'Retrying…' };
  const ago = Math.max(0, Math.round((nowMs - lastAnswerAtMs) / 1000));
  return { title, line: `Last answer ${ago} s ago, retrying…` };
}

/**
 * The trial banner. The board's `remaining_s` is the truth at `answeredAtMs`; the countdown runs from there, and a
 * new answer re-syncs it.
 */
export function trialView(
  n: DeviceNetwork | null,
  nowMs: number,
  answeredAtMs: number = nowMs,
): TrialView {
  const remaining = n?.trial?.remaining_s;
  if (typeof remaining !== 'number') return { active: false, remainingText: '0:00', leftPct: 0 };
  const left = Math.max(0, Math.round(remaining - (nowMs - answeredAtMs) / 1000));
  return {
    active: left > 0,
    remainingText: formatRemaining(left),
    leftPct: Math.round((Math.min(TRIAL_WINDOW_S, left) * 100) / TRIAL_WINDOW_S),
  };
}
