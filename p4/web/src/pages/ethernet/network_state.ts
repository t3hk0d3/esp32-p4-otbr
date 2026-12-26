import { computed, effect, type ReadonlySignal, signal, untracked } from '@preact/signals';
import { outcomeUnknown, request } from '../../api/client';
import type { DeviceNetwork, NetworkConfig, Role } from '../../api/types';
import { errorMessage } from '../../lib/errors';
import { network, refreshNetwork, refreshStatus } from '../../state/board';
import { afterBoardBack, waitForBoard } from '../../state/board_wait';
import { holdOperation, operation } from '../../state/operation';
import {
  type Draft,
  draftFromConfig,
  reachText,
  rekeyByTag,
  requestBody,
  sameConfig,
  trelOnly,
  setBackbone as withBackbone,
  addNetwork as withNetwork,
  removeNetwork as withoutNetwork,
  toggleRole as withRole,
} from './logic';

// The Ethernet networks' state: the draft (filled once from the running config), the open editors, the review, and
// the apply and TREL flows. Module state: leaving the page keeps the draft, the review and a running reboot wait.

const PUT_TIMEOUT_MS = 10000;
const TRIAL_FIRST = 'Keep or undo the network settings on trial first.';

export type Line = { text: string; tone: 'plain' | 'error' };
const EMPTY: Line = { text: '', tone: 'plain' };

export const eth = {
  /** What the form edits. */
  draft: signal<Draft | null>(null),
  /** The running configuration (trial ?? active) as a draft. */
  cur: signal<Draft | null>(null),
  /** Open editors, by `VlanDraft.key`. */
  editing: signal<Record<number, boolean>>({}),
  review: signal(false),
  /** The "switch carries the tagged VLANs" tick. */
  ack: signal(false),
  netMsg: signal<Line>(EMPTY),
  trelMsg: signal<Line>(EMPTY),
  trelSending: signal(false),
};

/** No setting can change: an operation runs, or a network trial waits to be kept. The other sections read it. */
export const blocked: ReadonlySignal<boolean> = computed(
  () => operation.value !== null || !!network.value?.trial,
);

export function resetEthernet(): void {
  eth.draft.value = null;
  eth.cur.value = null;
  eth.editing.value = {};
  eth.review.value = false;
  eth.ack.value = false;
  eth.netMsg.value = EMPTY;
  eth.trelMsg.value = EMPTY;
  eth.trelSending.value = false;
}

function clone(d: Draft): Draft {
  return structuredClone(d);
}

function runningConfig(n: DeviceNetwork): NetworkConfig | null {
  return n.trial ?? n.active ?? null;
}

/**
 * A network answer: the running config and the facts follow it. The draft is filled from it on the first answer
 * only. An answer showing another running config closes the review (someone else changed it), and when the draft says
 * what now runs (a trial this page sent, also one whose answer or wait it lost) the draft becomes the running config.
 * Otherwise (a trial undone, someone else's change) the draft keeps its edits and takes the running config's keys by
 * tag, so its networks and open editors match the running networks with the same tag (the review, the cards' facts).
 */
export function fillDraftOnce(n: DeviceNetwork): void {
  const cur = draftFromConfig(runningConfig(n));
  const before = eth.cur.value;
  const draft = eth.draft.value;
  eth.cur.value = cur;
  if (!draft) {
    eth.draft.value = clone(cur);
    return;
  }
  if (!before || JSON.stringify(before) === JSON.stringify(cur)) return;
  if (eth.review.value) {
    eth.review.value = false;
    eth.ack.value = false;
  }
  if (sameConfig(draft, cur)) {
    eth.draft.value = clone(cur);
    eth.editing.value = {};
    return;
  }
  const next = rekeyByTag(draft, cur);
  const editing: Record<number, boolean> = {};
  draft.vlans.forEach((n, i) => {
    const open = eth.editing.value[n.key];
    const key = next.vlans[i]?.key;
    if (open !== undefined && key !== undefined) editing[key] = open;
  });
  eth.draft.value = next;
  eth.editing.value = editing;
}

// The store's network answers drive the running config, whether or not the page is open.
effect(() => {
  const n = network.value;
  if (n) untracked(() => fillDraftOnce(n));
});

/**
 * A draft edit: `fn` changes the copy it gets or returns the next draft. Ignored while an operation runs or a TREL
 * PUT is in flight; it closes the review. False when ignored.
 */
export function edit(fn: (d: Draft) => Draft | undefined): boolean {
  const d = eth.draft.value;
  if (!d || operation.value !== null || eth.trelSending.value) return false;
  const copy = clone(d);
  eth.draft.value = fn(copy) ?? copy;
  eth.review.value = false;
  eth.ack.value = false;
  return true;
}

/** A second network (tagged, no roles) with its editor open. */
export function addNetwork(): void {
  const before = new Set(eth.draft.value?.vlans.map((n) => n.key));
  if (!edit(withNetwork)) return;
  const added = eth.draft.value?.vlans.find((n) => !before.has(n.key));
  if (added) eth.editing.value = { ...eth.editing.value, [added.key]: true };
}

/** Remove a network; the one left carries every role. */
export function removeNetwork(key: number): void {
  if (!edit((d) => withoutNetwork(d, key))) return;
  const { [key]: _closed, ...editing } = eth.editing.value;
  eth.editing.value = editing;
}

export function toggleRole(key: number, role: Role): void {
  edit((d) => withRole(d, key, role));
}

export function setBackbone(key: number): void {
  edit((d) => withBackbone(d, key));
}

export function toggleEditing(key: number): void {
  if (operation.value !== null || eth.trelSending.value) return;
  eth.editing.value = { ...eth.editing.value, [key]: !eth.editing.value[key] };
  eth.review.value = false;
  eth.ack.value = false;
}

export function discard(): void {
  if (operation.value !== null || !eth.cur.value) return;
  eth.draft.value = clone(eth.cur.value);
  eth.editing.value = {};
  eth.review.value = false;
  eth.ack.value = false;
  eth.netMsg.value = EMPTY;
}

export function openReview(): void {
  eth.review.value = true;
  eth.editing.value = {};
}

export function backToEditing(): void {
  eth.review.value = false;
}

export function setAck(on: boolean): void {
  eth.ack.value = on;
}

function trialText(reach: string): string {
  return `Saved as a trial. The board is rebooting: open ${reach} and press Keep new settings within 5 minutes.`;
}

/** A trial was stored and the board reboots: hold the lock through the wait, then say how it ended. */
async function waitForTrial(
  hold: { release(): void },
  line: typeof eth.netMsg,
  giveUp: string,
): Promise<void> {
  try {
    const result = await waitForBoard(new AbortController().signal);
    if (result === 'back') {
      line.value = { text: 'Back', tone: 'plain' };
      eth.review.value = false;
      eth.ack.value = false;
      eth.editing.value = {};
      afterBoardBack('refresh');
    } else if (result === 'gave_up') {
      line.value = { text: giveUp, tone: 'error' };
    }
  } finally {
    hold.release();
  }
}

/** Sends the reviewed draft. TREL alone applies at once; anything else is a trial and a reboot. */
export async function apply(): Promise<void> {
  const d = eth.draft.value;
  if (!d || !eth.review.value || eth.trelSending.value) return;
  const hold = holdOperation('Network settings');
  if (!hold) return;
  let waiting = false;
  try {
    let body: Record<string, unknown>;
    try {
      body = requestBody(d);
    } catch (e) {
      eth.netMsg.value = { text: (e as Error).message, tone: 'error' };
      return;
    }
    const reach = reachText(d);
    eth.netMsg.value = EMPTY;
    const r = await request<{ status?: string; detail?: string }>('PUT', '/device/network', {
      body,
      timeoutMs: PUT_TIMEOUT_MS,
    });
    if (!r.ok) {
      const suffix = outcomeUnknown(r)
        ? ` If the board saved the new settings, it is rebooting: open ${reach} and press Keep new settings within 5 minutes.`
        : '';
      eth.netMsg.value = { text: errorMessage(r) + suffix, tone: 'error' };
      return;
    }
    const st = r.data?.status;
    if (st === 'applied' || st === 'saved') {
      eth.cur.value = clone(d);
      eth.review.value = false;
      eth.ack.value = false;
      eth.netMsg.value = {
        text: st === 'saved' ? (r.data?.detail ?? '') : d.trel ? 'TREL on.' : 'TREL off.',
        tone: 'plain',
      };
      void refreshStatus();
      return;
    }
    eth.netMsg.value = { text: trialText(reach), tone: 'plain' };
    waiting = true;
    void waitForTrial(
      hold,
      eth.netMsg,
      `The board did not come back at this address. Open ${reach} and press Keep new settings within 5 minutes of its reboot, or it goes back to the previous settings by itself.`,
    );
  } finally {
    if (!waiting) hold.release();
  }
}

/**
 * The TREL switch. With other edits pending it only changes the draft (a review row). Alone, it is sent at once: the
 * running configuration, read again first, with TREL flipped.
 */
export async function setTrel(on: boolean): Promise<void> {
  const d = eth.draft.value;
  const cur = eth.cur.value;
  if (!d || !cur || operation.value !== null || eth.trelSending.value || d.trel === on) return;
  const next = { ...clone(d), trel: on };
  if (!trelOnly(cur, next)) {
    edit((x) => {
      x.trel = on;
    });
    return;
  }
  if (network.value?.trial) {
    eth.trelMsg.value = { text: TRIAL_FIRST, tone: 'error' };
    return;
  }
  const hold = holdOperation('TREL');
  if (!hold) return;
  eth.trelSending.value = true;
  eth.trelMsg.value = EMPTY;
  let waiting = false;
  try {
    const read = await refreshNetwork();
    const n = network.value;
    if (!read || !n || !eth.cur.value) {
      eth.trelMsg.value = {
        text: 'The network state could not be read; TREL was not switched.',
        tone: 'error',
      };
      return;
    }
    if (n.trial) {
      eth.trelMsg.value = { text: TRIAL_FIRST, tone: 'error' };
      return;
    }
    const running = clone(eth.cur.value);
    eth.draft.value = clone(running);
    const flipped = { ...running, trel: on };
    const r = await request<{ status?: string; detail?: string }>('PUT', '/device/network', {
      body: requestBody(flipped),
      timeoutMs: PUT_TIMEOUT_MS,
    });
    if (!r.ok) {
      eth.trelMsg.value = { text: errorMessage(r), tone: 'error' };
      return;
    }
    const st = r.data?.status;
    if (st === 'applied' || st === 'saved') {
      eth.cur.value = flipped;
      eth.draft.value = clone(flipped);
      eth.trelMsg.value = {
        text: st === 'saved' ? (r.data?.detail ?? '') : on ? 'TREL on.' : 'TREL off.',
        tone: 'plain',
      };
      void refreshStatus();
      return;
    }
    eth.trelMsg.value = { text: trialText(reachText(flipped)), tone: 'plain' };
    waiting = true;
    eth.trelSending.value = false;
    void waitForTrial(
      hold,
      eth.trelMsg,
      'The board did not come back at this address. Press Keep new settings within 5 minutes of its reboot, or it goes back to the previous settings by itself.',
    );
  } finally {
    eth.trelSending.value = false;
    if (!waiting) hold.release();
  }
}
