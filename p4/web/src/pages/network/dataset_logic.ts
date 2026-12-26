// An active operational dataset as hex TLVs, pasted to join a network. Ported from DatasetJoin
// (static/dataset_join.js) with today's texts.

import { errorMessage } from '../../lib/errors';
import { NOT_THREAD_MGMT } from '../../lib/words';

/** OT_OPERATIONAL_DATASET_MAX_LENGTH. */
const MAX_BYTES = 254;

/** The TLVs a complete active dataset has: type, name, shortest and longest value. */
const REQUIRED: [number, string, number, number][] = [
  [14, 'Active Timestamp', 8, 8],
  [0, 'Channel', 3, 3],
  [53, 'Channel Mask', 2, 255],
  [2, 'Ext PAN ID', 8, 8],
  [7, 'Mesh-Local Prefix', 8, 8],
  [5, 'Network Key', 16, 16],
  [3, 'Network Name', 1, 16],
  [1, 'PAN ID', 2, 2],
  [4, 'PSKc', 16, 16],
  [12, 'Security Policy', 3, 255],
];

export type DatasetNetwork = { name: string; channel: number; panId: string; extPanId: string };
export type ParsedDataset =
  | { ok: true; hex: string; network: DatasetNetwork }
  | { ok: false; problem: string };

const hexOf = (bytes: number[]) => bytes.map((b) => b.toString(16).padStart(2, '0')).join('');

function nameOf(bytes: number[]): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes));
  } catch {
    return String.fromCharCode(...bytes);
  }
}

/**
 * Reads pasted dataset TLVs. The set must be complete: the board merges what it gets into what it has stored, so a
 * partial one would keep parts of the old network.
 */
export function parseDatasetTlvs(text: string): ParsedDataset {
  const hex = text.replace(/\s+/g, '').toLowerCase();
  if (hex === '') return { ok: false, problem: 'Paste the dataset TLVs (hex)' };
  if (!/^[0-9a-f]+$/.test(hex) || hex.length % 2 !== 0)
    return { ok: false, problem: 'Not a hex string' };
  const bytes = (hex.match(/../g) ?? []).map((pair) => Number.parseInt(pair, 16));
  if (bytes.length > MAX_BYTES) return { ok: false, problem: 'Dataset too long (max 254 bytes)' };

  const tlvs = new Map<number, number[]>();
  for (let at = 0; at < bytes.length; ) {
    const type = bytes[at] as number;
    const length = bytes[at + 1];
    if (length === undefined || at + 2 + length > bytes.length)
      return { ok: false, problem: 'Malformed TLVs' };
    tlvs.set(type, bytes.slice(at + 2, at + 2 + length));
    at += 2 + length;
  }

  const missing = REQUIRED.filter(([type]) => !tlvs.has(type)).map(([, name]) => name);
  if (missing.length)
    return { ok: false, problem: `Not a complete active dataset: missing ${missing.join(', ')}` };
  const wrong = REQUIRED.filter(([type, , min, max]) => {
    const n = (tlvs.get(type) as number[]).length;
    return n < min || n > max;
  }).map(([, name]) => name);
  if (wrong.length)
    return { ok: false, problem: `Malformed TLVs: wrong length of ${wrong.join(', ')}` };

  const channel = tlvs.get(0) as number[];
  return {
    ok: true,
    hex,
    network: {
      name: nameOf(tlvs.get(3) as number[]),
      // Byte 0 is the channel page.
      channel: ((channel[1] as number) << 8) | (channel[2] as number),
      panId: `0x${hexOf(tlvs.get(1) as number[])}`,
      extPanId: hexOf(tlvs.get(2) as number[]),
    },
  };
}

/** "MyHome (channel 15, PAN 0x1a2b)". */
export function describeNetwork(n: { name: string; channel: number; panId: string }): string {
  return `${n.name} (channel ${n.channel}, PAN ${n.panId})`;
}

/** The steps of a dataset join: store the dataset, read the Thread state, start Thread when it is off. */
export type JoinStep = 'dataset' | 'state' | 'enable';

/** Text for a dataset join that failed at `step` with HTTP `status` (0: no answer). */
export function joinErrorMessage(step: JoinStep, status: number): string {
  const needsLogin =
    status === 401 ? errorMessage({ ok: false, status, error: 'unauthorized', detail: null }) : '';
  if (step === 'enable') {
    if (needsLogin) return `The dataset is stored, but Thread did not start. ${needsLogin}`;
    if (status === 0)
      return 'The dataset is stored, but the connection was lost while Thread was starting. Reload the page and check the board state.';
    return `The dataset is stored, but Thread could not start (HTTP ${status}). Retry, or reboot the board.`;
  }
  if (needsLogin) return needsLogin;
  if (status === 403) return `Writes are refused here. ${NOT_THREAD_MGMT}`;
  if (status === 409) return 'The board is busy (sniffer running). Stop the capture and retry.';
  if (status === 503) return 'The radio is not available. See the Radios page.';
  if (step === 'dataset' && status === 400) return 'The board rejected the dataset.';
  if (step === 'dataset' && status === 500)
    return 'The board could not apply the dataset (HTTP 500). Check that it is a valid active dataset; if the board left its network, check the Overview or reboot it.';
  if (status === 0)
    return `Connection lost at step "${step}". Reload the page and check the board state.`;
  return `Join failed at step "${step}" (HTTP ${status}).`;
}
