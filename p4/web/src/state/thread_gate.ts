import type { DeviceStatus } from '../api/types';
import { hrefFor } from '../shell/nav';

// Whether a Thread page can work, decided from /device/status alone (the board store polls it). A page asks for the
// level it needs: 'radio' (a radio runs Thread, working or not started yet), 'running' (the border router runs) or
// 'network' (it is also attached to a Thread network).

export type GateLevel = 'radio' | 'running' | 'network';

/** Why the page cannot work: one line and where to go. `href` and `label` are empty when there is nowhere to go. */
export type Gate = { text: string; href: string; label: string };

const reason = (s: DeviceStatus) => (s.fault_reason ? ` (${s.fault_reason})` : '');

function radioUnavailable(s: DeviceStatus): Gate {
  return {
    text: `No radio in OTBR mode: the radio that runs Thread is unavailable${reason(s)}.`,
    href: hrefFor('radios'),
    label: 'Open Radios',
  };
}

/** The gate of a Thread page at `level`, or null when the page can work (or the board does not answer at all). */
export function threadGate(status: DeviceStatus | null, level: GateLevel): Gate | null {
  if (!status) return null;
  // A status without the key is older firmware: it counts as having a radio.
  if (status.otbr_channel === null)
    return {
      text: 'No radio is in Thread border router mode, so there is no Thread network.',
      href: hrefFor('radios'),
      label: 'Open Radios',
    };
  if (status.mode === 'NO_RADIO') return radioUnavailable(status);
  if (status.mode === 'RADIO_FAULT')
    return level === 'radio'
      ? radioUnavailable(status)
      : {
          text: `The radio is not working${reason(status)}, so the Thread network cannot run.`,
          href: hrefFor('firmware'),
          label: 'Open Firmware',
        };
  if (level === 'radio') return null;
  if (status.mode === 'SNIFFER')
    return {
      text: 'A packet capture is running: the Thread network is stopped until it ends.',
      href: hrefFor('capture'),
      label: 'Open Packet capture',
    };
  if (status.mode === 'STARTING')
    return { text: 'The Thread stack is starting.', href: '', label: '' };
  if (status.mode !== 'BR_RUNNING')
    return {
      text: `The border router is in mode ${status.mode}.`,
      href: hrefFor('overview'),
      label: 'Open Overview',
    };
  const t = status.thread;
  if (level === 'network' && t && !t.partial && (t.role === 'disabled' || t.role === 'detached'))
    return {
      text: 'This border router is not on a Thread network yet.',
      href: hrefFor('thread-network'),
      label: 'Form or join one',
    };
  return null;
}
