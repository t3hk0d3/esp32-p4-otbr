import { signal } from '@preact/signals';
import { type ApiResult, outcomeUnknown, request } from '../../api/client';
import { guiRequest, threadErrorMessage } from '../../api/thread';
import type { ScannedNetwork } from '../../api/types';
import { refreshStatus, status } from '../../state/board';
import { holdOperation } from '../../state/operation';
import { threadGate } from '../../state/thread_gate';
import { waitForRole } from './attach_watch';
import { type JoinStep, joinErrorMessage } from './dataset_logic';
import { loadLeader } from './leader_state';
import {
  type FormValues,
  formBody,
  joinBody,
  joinedLine,
  type ScanRow,
  scanRows,
  scanSummary,
} from './logic';
import { loadNetwork } from './network_state';

// The three ways to change the board's Thread network: join one from a scan, join with a pasted dataset, form a new
// one. Each runs under the board-wide lock until the board has attached or the wait ended. Module state: leaving the
// page keeps the progress and result lines; what holds a key is cleared (clearSecrets).

const SCAN_TIMEOUT_MS = 35000;
const JOIN_TIMEOUT_MS = 15000;
const CHANGE_TIMEOUT_MS = 10000;
const JOIN_WAIT_MS = 60000;
const FORM_WAIT_MS = 40000;

export type Line = { text: string; tone: 'plain' | 'error' };
const NO_LINE: Line = { text: '', tone: 'plain' };
const plain = (text: string): Line => ({ text, tone: 'plain' });
const failed = (text: string): Line => ({ text, tone: 'error' });

export type ScanState =
  | { kind: 'idle' }
  | { kind: 'scanning' }
  | { kind: 'rows'; rows: ScanRow[] }
  /** The scan failed: what the table says in place of rows. */
  | { kind: 'problem'; text: string };

const NO_OWN = { text: '', shown: false, line: '' };

export const changeState = {
  scan: signal<ScanState>({ kind: 'idle' }),
  scanLine: signal<Line>(NO_LINE),
  /** Progress and result of a join from the scan list. */
  joinLine: signal<Line>(NO_LINE),
  /** The pasted dataset: it holds a network key. */
  datasetText: signal(''),
  datasetLine: signal<Line>(NO_LINE),
  formLine: signal<Line>(NO_LINE),
  /** This board's dataset as hex (it holds the network key), whether it is shown, and its status line. */
  ownDataset: signal(NO_OWN),
};

/** Counts the own-dataset reads: only the newest may fill the box. */
let ownReads = 0;

/** Back to the state before the first action. */
export function resetChange(): void {
  changeState.scan.value = { kind: 'idle' };
  changeState.scanLine.value = NO_LINE;
  changeState.joinLine.value = NO_LINE;
  changeState.datasetText.value = '';
  changeState.datasetLine.value = NO_LINE;
  changeState.formLine.value = NO_LINE;
  changeState.ownDataset.value = NO_OWN;
  ownReads += 1;
}

/** Empties what holds a key: on leaving the page and after a change of network. */
export function clearSecrets(): void {
  changeState.datasetText.value = '';
  closeOwnDataset();
}

/** The own-dataset fold closed: its box is emptied. */
export function closeOwnDataset(): void {
  ownReads += 1;
  changeState.ownDataset.value = NO_OWN;
}

type Failure = Extract<ApiResult<unknown>, { ok: false }>;

/** A Thread web GUI refusal: the board's own message for an OpenThread error, else what the status means. */
const guiFailure = (r: Failure) =>
  r.status === 200 ? r.detail || 'Unknown error' : threadErrorMessage(r);

/** Scans for Thread networks in range. The board holds the request until the scan ends (up to 30 s). */
export async function runScan(): Promise<void> {
  const hold = holdOperation('Thread scan');
  if (!hold) return;
  const { scan, scanLine } = changeState;
  scan.value = { kind: 'scanning' };
  scanLine.value = plain('Scanning for Thread networks...');
  try {
    const r = await guiRequest<ScannedNetwork[]>('GET', '/available_network', {
      timeoutMs: SCAN_TIMEOUT_MS,
    });
    if (r.ok) {
      const rows = scanRows(Array.isArray(r.data) ? r.data : []);
      scan.value = { kind: 'rows', rows };
      scanLine.value = plain(scanSummary(rows.length));
    } else if (r.status === 0) {
      // A scan that fails on the board ends without an answer, as a dropped connection does.
      scan.value = { kind: 'problem', text: 'No answer' };
      scanLine.value = failed('The scan got no answer from the board. Try again in a moment.');
    } else {
      scan.value = { kind: 'problem', text: 'Scan failed' };
      scanLine.value = failed(`Scan failed: ${guiFailure(r)}`);
    }
  } finally {
    hold.release();
  }
}

/**
 * Waits for the board to attach, telling `line` each role read. It ends early when Thread stops (the gate closes).
 * Resolves the role, or null after writing the timeout or stop line.
 */
async function attach(
  line: { value: Line },
  maxMs: number,
  progress: (role: string) => string,
  timeoutText: string,
): Promise<string | null> {
  const stop = new AbortController();
  const result = await waitForRole(
    maxMs,
    (role) => {
      line.value = plain(progress(role || 'detached'));
      if (threadGate(status.value, 'running')) stop.abort();
    },
    stop.signal,
  );
  if (result === 'timeout') line.value = failed(timeoutText);
  else if (result === 'aborted') line.value = failed('Thread stopped before the board attached.');
  else return result;
  return null;
}

/** After a join or a form attached: drops what belongs to the old network and reads the new one. */
async function afterChange(): Promise<void> {
  changeState.scan.value = { kind: 'idle' };
  changeState.scanLine.value = NO_LINE;
  clearSecrets();
  await refreshStatus();
  void loadNetwork();
  void loadLeader();
}

/** Joins the network at `index` of the board's latest scan with its network key. */
export async function joinScanned(
  index: number,
  key: string,
  asked: { name: string; channel: number },
): Promise<void> {
  const hold = holdOperation('Thread join');
  if (!hold) return;
  const line = changeState.joinLine;
  line.value = plain('Submitting join request...');
  try {
    const r = await guiRequest('POST', '/join_network', {
      body: joinBody(index, key),
      timeoutMs: JOIN_TIMEOUT_MS,
    });
    if (!r.ok) {
      line.value = failed(`Join failed: ${guiFailure(r)}`);
      return;
    }
    line.value = plain('Request accepted — attaching to network...');
    const role = await attach(
      line,
      JOIN_WAIT_MS,
      (now) => `Attaching to network... (${now})`,
      'Timed out — the board may still be trying to attach',
    );
    if (role === null) return;
    await afterChange();
    line.value = plain(joinedLine(asked.name || null, status.value, role));
  } finally {
    hold.release();
  }
}

/** The steps of the old joinWithDataset: store the dataset, read the state, start Thread only when it is off. */
async function storeDataset(hex: string): Promise<{ step: JoinStep; status: number } | null> {
  const stored = await request('PUT', '/node/dataset/active', {
    text: hex,
    timeoutMs: CHANGE_TIMEOUT_MS,
  });
  if (!stored.ok) return { step: 'dataset', status: outcomeUnknown(stored) ? 0 : stored.status };
  const state = await request<string>('GET', '/node/state');
  if (!state.ok) return { step: 'state', status: state.status };
  // Enabling a running Thread would start a fresh attach.
  if (state.data !== 'disabled') return null;
  const enabled = await request('PUT', '/node/state', {
    body: 'enable',
    timeoutMs: CHANGE_TIMEOUT_MS,
  });
  if (enabled.ok) return null;
  return { step: 'enable', status: outcomeUnknown(enabled) ? 0 : enabled.status };
}

/** Joins the network of a pasted active dataset (compact hex). */
export async function joinDataset(
  hex: string,
  asked: { name: string; channel: number; panId: string },
): Promise<void> {
  const hold = holdOperation('Thread join');
  if (!hold) return;
  const line = changeState.datasetLine;
  line.value = plain('Storing the dataset...');
  try {
    const problem = await storeDataset(hex);
    if (problem) {
      line.value = failed(joinErrorMessage(problem.step, problem.status));
      return;
    }
    line.value = plain('Dataset stored — attaching...');
    const role = await attach(
      line,
      JOIN_WAIT_MS,
      (now) => `Attaching... (${now})`,
      "Timed out — check the board's state",
    );
    if (role === null) return;
    await afterChange();
    line.value = plain(joinedLine(asked.name || null, status.value, role));
  } finally {
    hold.release();
  }
}

/** Forms a new network from the Form values (already validated). True once the board is on the new network. */
export async function formNetwork(values: FormValues): Promise<boolean> {
  const hold = holdOperation('Thread form');
  if (!hold) return false;
  const line = changeState.formLine;
  line.value = plain('Submitting form request...');
  try {
    const r = await guiRequest('POST', '/form_network', {
      body: formBody(values),
      timeoutMs: CHANGE_TIMEOUT_MS,
    });
    if (!r.ok) {
      line.value = failed(`Formation failed: ${guiFailure(r)}`);
      return false;
    }
    line.value = plain('Request accepted — forming network...');
    const role = await attach(
      line,
      FORM_WAIT_MS,
      (now) => `Forming network... (${now})`,
      "Timed out — check the board's state",
    );
    if (role === null) return false;
    await afterChange();
    line.value = plain(`Network formed — role: ${role}`);
    return true;
  } finally {
    hold.release();
  }
}

/** Reads this board's active dataset as hex, for another border router to join with. It holds the network key. */
export async function readOwnDataset(): Promise<void> {
  const mine = ++ownReads;
  const own = changeState.ownDataset;
  own.value = { text: '', shown: false, line: 'Reading...' };
  const r = await request<string>('GET', '/node/dataset/active', { as: 'text' });
  if (mine !== ownReads) return;
  if (r.ok && r.data)
    own.value = {
      text: r.data.trim(),
      shown: false,
      line: 'Copy this into "Join with dataset" on the other board.',
    };
  else if (r.ok) own.value = { text: '', shown: false, line: 'This board has no network yet.' };
  else own.value = { text: '', shown: false, line: threadErrorMessage(r) };
}
