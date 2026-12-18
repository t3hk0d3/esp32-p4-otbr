import type { CommissionerState, PingResult } from '../../api/types';
import { isIpv6Address } from '../../lib/ipv6';

// What the Mesh tools page checks and shows: ported from MgmtLogic.checkPskd (static/mgmt.js) and the inline scripts
// of the old Commissioner and Tools pages, with today's texts.

/** Why `text` is no joiner credential (PSKd); null when it is one. Lower case is taken as upper case. */
export function checkPskd(text: string): string | null {
  const pskd = text.trim().toUpperCase();
  if (pskd === '') return 'Enter the PSKd printed on the device (or its QR code).';
  if (pskd.length < 6 || pskd.length > 32) return 'The PSKd has 6 to 32 characters.';
  if (!/^[0-9A-HJ-NPR-Y]+$/.test(pskd))
    return 'The PSKd uses only digits and capital letters, without I, O, Q and Z.';
  return null;
}

export function commissionerChip(state: CommissionerState | null): {
  text: string;
  tone: 'ok' | 'warn' | 'plain';
} {
  if (state === 'active') return { text: 'On', tone: 'ok' };
  if (state === 'petitioning') return { text: 'Starting', tone: 'warn' };
  return { text: state === 'disabled' ? 'Off' : 'Unknown', tone: 'plain' };
}

const COUNT = { min: 1, max: 10, fallback: 4 };
const SIZE = { min: 4, max: 512, fallback: 32 };

function clamped(text: string, range: { min: number; max: number; fallback: number }): number {
  const n = Number.parseInt(text, 10) || range.fallback;
  return Math.min(range.max, Math.max(range.min, n));
}

export type PingRequest =
  | { ok: true; body: { address: string; count: number; size: number }; timeoutMs: number }
  | { ok: false; problem: string };

/**
 * The body of POST /ping from the fields as typed: count 1 to 10 (4 for none), size 4 to 512 bytes (32 for none).
 * The board holds the request for up to count + 4 seconds; the timeout leaves 2 more.
 */
export function pingRequest(address: string, countText: string, sizeText: string): PingRequest {
  const target = address.trim();
  if (target === '') return { ok: false, problem: 'Enter an IPv6 address.' };
  if (!isIpv6Address(target))
    return { ok: false, problem: 'Not an IPv6 address, e.g. fd11:22::1 or fe80::1.' };
  const count = clamped(countText, COUNT);
  return {
    ok: true,
    body: { address: target, count, size: clamped(sizeText, SIZE) },
    timeoutMs: count * 1000 + 6000,
  };
}

export type PingView = {
  /** One line per reply, or the one line that none came. */
  lines: string[];
  summary: {
    packets: string;
    loss: string;
    /** `bad` when nothing came back, or nothing was sent at all. */
    lossTone: 'ok' | 'warn' | 'bad';
    rtt: string | null;
  };
};

export function pingView(result: PingResult): PingView {
  const replies = result.replies ?? [];
  const stats = result.statistics ?? {};
  const sent = stats.sent || 0;
  const received = stats.received || 0;
  const loss = stats.loss_percent !== undefined ? stats.loss_percent.toFixed(1) : '?';
  return {
    lines: replies.length
      ? replies.map(
          (r) => `${r.size} bytes from ${r.from}: seq=${r.seq} hlim=${r.hlim} time=${r.rtt}ms`,
        )
      : ['No replies received (100% loss)'],
    summary: {
      packets: `${sent} sent, ${received} received`,
      loss: `${loss}%`,
      lossTone: received === 0 || sent === 0 ? 'bad' : received === sent ? 'ok' : 'warn',
      rtt:
        received > 0 && stats.rtt_min !== undefined
          ? `${stats.rtt_min} / ${stats.rtt_avg} / ${stats.rtt_max} ms`
          : null,
    },
  };
}

/** A ping the board dropped without an answer: it does that for an address it cannot parse and while one runs. */
export const pingDroppedText =
  'The board gave no answer. The address may not be one it can ping, or another ping is running (the Topology page pings too).';
