import { signal } from '@preact/signals';
import { request } from '../../api/client';
import type { DeviceRouting } from '../../api/types';
import { errorMessage } from '../../lib/errors';
import { status } from '../../state/board';
import { operation, runOperation } from '../../state/operation';
import { threadGate } from '../../state/thread_gate';
import {
  adopt,
  bgpHiddenNote,
  bodyFromDraft,
  type Draft,
  draftFromState,
  type ErrorKey,
  fieldError,
} from './logic';

// The Routing page's state and actions. Module state: leaving the page keeps the draft and the result line.

const PUT_TIMEOUT_MS = 10000;
const NOT_READ = 'The routing state could not be read: ';

export type Line = { text: string; tone: 'plain' | 'error' };

export const routingState = {
  /** The last GET or PUT answer. */
  routing: signal<DeviceRouting | null>(null),
  /** The stored settings as a draft, to count the changes against. */
  saved: signal<Draft | null>(null),
  /** What is edited. */
  draft: signal<Draft | null>(null),
  /** The field the last 400 named. */
  errors: signal<Partial<Record<ErrorKey, string>>>({}),
  /** Save's result line. */
  line: signal<Line>({ text: '', tone: 'plain' }),
  /** Why the last read failed; '' after a good one. */
  stale: signal(''),
};

/** Counts the saves: a read that was sent before one and answers after it is dropped. */
let saves = 0;

/** Back to the state before the first load (the page's module state outlives one visit). */
export function resetRouting(): void {
  routingState.routing.value = null;
  routingState.saved.value = null;
  routingState.draft.value = null;
  routingState.errors.value = {};
  routingState.line.value = { text: '', tone: 'plain' };
  routingState.stale.value = '';
  saves = 0;
}

function take(next: DeviceRouting): void {
  const { saved, draft } = adopt(routingState.saved.value, routingState.draft.value, next);
  routingState.routing.value = next;
  routingState.saved.value = saved;
  routingState.draft.value = draft;
}

/** Reads /device/routing; true when the board answered with the settings. */
export async function loadRouting(): Promise<boolean> {
  const sentAt = saves;
  const r = await request<DeviceRouting>('GET', '/device/routing');
  if (sentAt !== saves) return true;
  if (r.ok && r.data) {
    take(r.data);
    routingState.stale.value = '';
    return true;
  }
  if (r.ok) routingState.stale.value = `${NOT_READ}the board sent no settings.`;
  else if (r.status === 0) routingState.stale.value = `${NOT_READ}no answer from the board.`;
  // Routing is not started while no radio runs Thread: the gate line already says why, and there is nothing to edit.
  else if (r.status === 503 && threadGate(status.value, 'radio')) {
    routingState.stale.value = '';
    routingState.routing.value = null;
    routingState.saved.value = null;
    routingState.draft.value = null;
    routingState.errors.value = {};
  } else routingState.stale.value = NOT_READ + errorMessage(r);
  return false;
}

/** Changes the draft; clears the error of the field that was edited. Nothing before the first answer or while busy. */
export function edit(change: (d: Draft) => Draft, clears?: ErrorKey): void {
  const d = routingState.draft.value;
  if (!d || operation.value !== null) return;
  routingState.draft.value = change(d);
  if (clears && routingState.errors.value[clears] !== undefined) {
    const { [clears]: _gone, ...rest } = routingState.errors.value;
    routingState.errors.value = rest;
  }
}

/** Drops every change: the draft is the stored settings again. */
export function discard(): void {
  const s = routingState.saved.value;
  if (!s || operation.value !== null) return;
  routingState.draft.value = { ...s, peers: s.peers.map((p) => ({ ...p })) };
  routingState.errors.value = {};
  routingState.line.value = { text: '', tone: 'plain' };
}

/** Sends the whole draft. The board applies it at once: no reboot, no trial. */
export async function save(): Promise<void> {
  const d = routingState.draft.value;
  if (!d) return;
  await runOperation('Routing', async () => {
    const { routing, saved, draft, errors, line } = routingState;
    errors.value = {};
    line.value = { text: '', tone: 'plain' };
    saves += 1;
    const r = await request<DeviceRouting>('PUT', '/device/routing', {
      body: bodyFromDraft(d),
      timeoutMs: PUT_TIMEOUT_MS,
    });
    if (r.ok && r.data) {
      const fresh = draftFromState(r.data);
      routing.value = r.data;
      saved.value = fresh;
      draft.value = { ...fresh };
      line.value = { text: 'Saved. The board uses the new settings now.', tone: 'plain' };
      return;
    }
    const named = !r.ok && r.status === 400 ? fieldError(r.detail) : null;
    if (named) {
      errors.value = { [named.key]: named.text };
      // The BGP form is hidden while another method is picked: say it where it can be seen.
      if (!r.ok && r.detail?.startsWith('bgp.') && d.method !== 'bgp')
        line.value = { text: bgpHiddenNote(named.text), tone: 'error' };
      return;
    }
    line.value = { text: r.ok ? 'The board sent no settings.' : errorMessage(r), tone: 'error' };
    // The board answers no_memory after it has applied the settings: show what it uses now.
    if (!r.ok && r.status === 500 && r.error === 'no_memory') await loadRouting();
  });
}
