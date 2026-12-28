// What the Packet capture page shows: ported from CaptureLogic (static/capture.js) with today's texts.

import type { DeviceStatus, SnifferStats } from '../../api/types';
import { formatRemaining } from '../../lib/format';
import { hrefFor } from '../../shell/nav';

/** The Length choices, seconds. */
export const LENGTHS = [30, 60, 600, 3600];

export const BAD_CHANNEL = 'The channel must be empty or 11 to 26.';

/** A whole number from digits only (after trimming), else null. */
function wholeNumber(text: string): number | null {
  const t = text.trim();
  return /^\d+$/.test(t) ? Number(t) : null;
}

/** The capture download URL; null for a channel that is not blank or 11–26, or a duration not a whole 1–3600. */
export function captureUrl(channel: string, duration: number): string | null {
  if (!Number.isInteger(duration) || duration < 1 || duration > 3600) return null;
  if (channel.trim() === '') return `/device/sniffer.pcap?duration=${duration}`;
  const c = wholeNumber(channel);
  if (c === null || c < 11 || c > 26) return null;
  return `/device/sniffer.pcap?channel=${c}&duration=${duration}`;
}

/** Streams the capture into Wireshark; with the login on, the user puts a token in place of `<token>`. */
export function liveCommand(host: string, url: string, authOn = false): string {
  const header = authOn ? "-H 'Authorization: Bearer <token>' " : '';
  return `curl -N ${header}'http://${host}${url}' | wireshark -k -i -`;
}

export type ActiveView = {
  title: string;
  left: string;
  frames: string;
  drops: string;
  pct: number;
};

/** The running card; `sinceAnswerS` counts the time left down between status answers. */
export function activeView(sn: SnifferStats, sinceAnswerS: number): ActiveView {
  const duration = sn.duration_s ?? 0;
  const elapsed = Math.min(duration, (sn.elapsed_s ?? 0) + Math.max(0, sinceAnswerS));
  return {
    title: `Capturing on channel ${sn.channel ?? '-'}`,
    left: formatRemaining(duration - elapsed),
    frames: String(sn.frames ?? 0),
    drops: String(sn.drops ?? 0),
    pct: Math.min(100, Math.round((elapsed * 100) / Math.max(1, duration))),
  };
}

/** Why Start must not go through, from the last status; null before any status (the board then answers). */
export function startBlock(status: DeviceStatus | null): string | null {
  if (!status || status.mode === 'BR_RUNNING') return null;
  if (status.mode === 'SNIFFER') return 'A capture is already running.';
  return `The border router is not running (${status.mode}).`;
}

export type Notice = { text: string; href: string; label: string };

/** The note about Thread above the capture form (device_common.js threadNotice, kind "capture"). */
export function threadNotice(status: DeviceStatus | null): Notice | null {
  if (!status) return null;
  const radios = { href: hrefFor('radios'), label: 'Open Radios' };
  if (status.otbr_channel === null)
    return { text: 'Packet capture needs a radio in Thread border router mode.', ...radios };
  if (status.mode === 'NO_RADIO' || status.mode === 'RADIO_FAULT') {
    const why = status.fault_reason ? ` (${status.fault_reason})` : '';
    return {
      text: `No radio in OTBR mode: the radio that runs Thread is unavailable${why}.`,
      ...radios,
    };
  }
  return null;
}
