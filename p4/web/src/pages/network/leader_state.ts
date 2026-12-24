import { signal } from '@preact/signals';
import { type ApiResult, request } from '../../api/client';
import type { DeviceThread, NodeInfo } from '../../api/types';
import { errorMessage } from '../../lib/errors';
import { status } from '../../state/board';
import { unlockedMs, whenUnlocked } from '../../state/lock';
import { holdOperation } from '../../state/operation';
import { threadGate } from '../../state/thread_gate';
import { leaderView } from './leader_logic';

// The Leader section's state and actions. Module state: leaving the page keeps the lines and a running take-over
// watch. /device/thread works in every mode; /node is Thread REST and is asked only while Thread runs.

const PUT_TIMEOUT_MS = 5000;
const WATCH_EVERY_MS = 1000;
const WATCH_MAX_MS = 30000;

export type Line = { text: string; tone: 'plain' | 'error' };
const NO_LINE: Line = { text: '', tone: 'plain' };

export const leaderState = {
  /** The last GET /device/thread; null when it failed. */
  thread: signal<DeviceThread | null>(null),
  /** The last GET /node; null when it failed or was not asked. */
  node: signal<NodeInfo | null>(null),
  /** The slider's value while it is not saved. */
  pending: signal<number | null>(null),
  saveLine: signal<Line>(NO_LINE),
  becomeLine: signal<Line>(NO_LINE),
  /** A PUT is in flight. */
  saving: signal(false),
  /** A take-over was started and the role is watched. */
  watching: signal(false),
};

/** Counts the reads: an answer that is not of the newest read is dropped. */
let reads = 0;

/** Back to the state before the first load. */
export function resetLeader(): void {
  leaderState.thread.value = null;
  leaderState.node.value = null;
  leaderState.pending.value = null;
  leaderState.saveLine.value = NO_LINE;
  leaderState.becomeLine.value = NO_LINE;
  leaderState.saving.value = false;
  leaderState.watching.value = false;
  reads += 1;
}

const threadRuns = () => threadGate(status.value, 'running') === null;

async function readNode(): Promise<NodeInfo | null> {
  if (!threadRuns()) return null;
  const r = await request<NodeInfo>('GET', '/node');
  return r.ok && r.data !== null && typeof r.data === 'object' ? r.data : null;
}

async function readBoth(): Promise<boolean> {
  const seq = ++reads;
  const [t, node] = await Promise.all([request<DeviceThread>('GET', '/device/thread'), readNode()]);
  if (seq !== reads) return true;
  leaderState.thread.value = t.ok && t.data !== null && typeof t.data === 'object' ? t.data : null;
  leaderState.node.value = node;
  return leaderState.thread.value !== null;
}

/** The 5 s poll: reads both; true unless /device/thread failed. It rests while a take-over is watched. */
export async function loadLeader(): Promise<boolean> {
  return leaderState.watching.value ? true : readBoth();
}

/** The slider moved. */
export function setPending(value: number): void {
  if (leaderState.thread.value === null || leaderState.saving.value) return;
  leaderState.pending.value = Number.isFinite(value) ? Math.trunc(value) : null;
  leaderState.saveLine.value = NO_LINE;
}

/** The board's own words for a refusal (`weight not higher`), else the usual text. A 401's are for programs. */
const errorText = (r: Extract<ApiResult<unknown>, { ok: false }>) =>
  (r.status !== 401 && r.detail) || errorMessage(r);

/** Saves the slider's value. No confirmation: the board applies it now or when Thread starts. */
export async function saveWeight(): Promise<void> {
  const s = leaderState;
  const view = leaderView(s.thread.value, s.node.value, s.pending.value);
  if (s.saving.value || !view.dirty || s.pending.value === null) return;
  s.saveLine.value = NO_LINE;
  s.saving.value = true;
  try {
    const r = await request<DeviceThread>('PUT', '/device/thread', {
      body: { leader_weight_adjustment: s.pending.value },
      timeoutMs: PUT_TIMEOUT_MS,
    });
    if (r.ok && r.data) {
      reads += 1;
      s.thread.value = r.data;
      s.pending.value = null;
      const later =
        r.data.applied === false
          ? ` ${r.data.detail || 'It is applied within seconds or when Thread starts.'}`
          : '';
      s.saveLine.value = { text: `Saved.${later}`, tone: 'plain' };
    } else {
      s.saveLine.value = {
        text: r.ok ? 'The board sent no answer body.' : errorText(r),
        tone: 'error',
      };
    }
  } finally {
    s.saving.value = false;
  }
  // The leader's weight may be this board's own.
  const node = await readNode();
  if (threadRuns()) s.node.value = node;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Starts the take-over and watches the role, under the board-wide lock until it ends. */
export async function becomeLeader(): Promise<void> {
  const s = leaderState;
  if (s.saving.value || s.watching.value) return;
  const hold = holdOperation('Become leader');
  if (!hold) return;
  s.becomeLine.value = NO_LINE;
  s.saving.value = true;
  try {
    const r = await request<DeviceThread>('PUT', '/device/thread', {
      body: { become_leader: true },
      timeoutMs: PUT_TIMEOUT_MS,
    });
    s.saving.value = false;
    if (!r.ok || r.data?.become_leader !== 'started') {
      s.becomeLine.value = {
        text: r.ok ? 'The board did not start the take-over.' : errorText(r),
        tone: 'error',
      };
      // The page may be stale: the leader changed meanwhile. Nothing to read when the board did not answer.
      if (r.ok || r.status !== 0) await readBoth();
      return;
    }
    s.watching.value = true;
    s.becomeLine.value = { text: 'Taking over: the mesh is reattaching ...', tone: 'plain' };
    const startedAt = unlockedMs();
    for (;;) {
      await sleep(WATCH_EVERY_MS);
      await whenUnlocked();
      // Thread stopped (a capture, a radio fault): there is no role to wait for, so the lock is not kept.
      if (!threadRuns()) {
        s.becomeLine.value = {
          text: 'Thread stopped before the take-over finished.',
          tone: 'error',
        };
        return;
      }
      await readBoth();
      if (s.node.value?.state === 'leader') {
        s.becomeLine.value = { text: 'This board is the leader now.', tone: 'plain' };
        return;
      }
      if (unlockedMs() - startedAt >= WATCH_MAX_MS) {
        s.becomeLine.value = {
          text: 'This board is not the leader after 30 s. Check the role again in a moment.',
          tone: 'error',
        };
        return;
      }
    }
  } finally {
    s.saving.value = false;
    s.watching.value = false;
    hold.release();
  }
}
