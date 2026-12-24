import { signal } from '@preact/signals';
import { outcomeUnknown, request } from '../../api/client';
import type { ChannelInfo, DeviceChannels, DeviceUsb } from '../../api/types';
import { errorMessage } from '../../lib/errors';
import { refreshStatus, status } from '../../state/board';
import { afterBoardBack, GIVE_UP_TEXT, waitForBoard } from '../../state/board_wait';
import { unlockedMs, whenUnlocked } from '../../state/lock';
import { holdOperation, runOperation } from '../../state/operation';
import { errorText, labelOf, type Reply, saveFailureText, USB_NAMES, usbValid } from './logic';
import { MOVE_GIVE_UP_MS, settle, startMove, type Tracker } from './move_tracker';

// The Radios page's state and actions. Module state: leaving the page keeps the result line, a running move tracker
// and a running reboot wait.

const PUT_TIMEOUT_MS = 20000;
const DELETE_TIMEOUT_MS = 10000;
const USB_TIMEOUT_MS = 10000;
const REBOOTING =
  'Saved. The board is rebooting to apply the change; this page updates when it is back.';
export const RESTARTING = 'Restarting; this page updates when the board is back.';
/** How often a running move reads the channel list (with the page open or not). */
const MOVE_POLL_MS = 2000;

export type Line = { text: string; tone: 'plain' | 'error' };
const EMPTY: Line = { text: '', tone: 'plain' };

export const radios = {
  snap: signal<DeviceChannels | null>(null),
  usb: signal<DeviceUsb | null>(null),
  /** Why the last channel list read failed; '' after a good one. */
  stale: signal(''),
  /** The page's result line (saves, moves, forgets). */
  line: signal<Line>(EMPTY),
  /** The USB card's line. */
  usbLine: signal<Line>(EMPTY),
  /** The stored USB speed waits for a restart (the board said so). */
  usbPending: signal(false),
  tracker: signal<Tracker | null>(null),
};

/** Back to the state before the first visit. */
export function resetRadios(): void {
  radios.snap.value = null;
  radios.usb.value = null;
  radios.stale.value = '';
  radios.line.value = EMPTY;
  radios.usbLine.value = EMPTY;
  radios.usbPending.value = false;
  radios.tracker.value = null;
}

function settleMove(): void {
  const t = radios.tracker.value;
  if (!t) return;
  if (!radios.snap.value && unlockedMs() - t.atMs <= MOVE_GIVE_UP_MS) return;
  const r = settle(t, radios.snap.value, status.value, unlockedMs());
  radios.tracker.value = r.tracker;
  if (r.outcome)
    radios.line.value = {
      text: r.outcome.text,
      tone: r.outcome.tone === 'error' ? 'error' : 'plain',
    };
}

async function loadUsb(): Promise<void> {
  const r = await request<DeviceUsb>('GET', '/device/usb');
  radios.usb.value = r.ok && usbValid(r.data) ? r.data : null;
}

/**
 * Reads /device/channels, then /device/usb; true when the channel list came. While a move is tracked the store's
 * status is read first, so the move's outcome follows the board.
 */
export async function loadRadios(): Promise<boolean> {
  if (radios.tracker.value) await refreshStatus();
  const r = await request<DeviceChannels>('GET', '/device/channels');
  const ok = r.ok && !!r.data && Array.isArray(r.data.channels);
  if (ok) {
    radios.snap.value = r.data;
    radios.stale.value = '';
  }
  settleMove();
  if (!ok) {
    radios.stale.value = `The radio list could not be read: ${r.ok ? 'no radio list' : errorMessage(r)}`;
  }
  await loadUsb();
  return ok;
}

function asReply(r: Awaited<ReturnType<typeof request<Record<string, unknown>>>>): Reply {
  if (r.ok) return { status: r.status, body: r.data };
  if (outcomeUnknown(r)) return { status: 0, body: null, message: errorMessage(r) };
  return { status: r.status, body: { error: r.error, detail: r.detail } };
}

/** Runs before a request of a Save: (index, all the requests). */
export type BeforeRequest = (index: number, requests: Record<string, unknown>[]) => Promise<void>;

/** PUTs the bodies one after the other; a refusal or a lost connection ends it. */
async function putAll(
  id: string,
  bodies: Record<string, unknown>[],
  before?: BeforeRequest,
): Promise<Reply[]> {
  const replies: Reply[] = [];
  for (const [i, body] of bodies.entries()) {
    if (before) await before(i, bodies);
    const r = await request<Record<string, unknown>>(
      'PUT',
      `/device/channels/${encodeURIComponent(id)}`,
      {
        body,
        timeoutMs: PUT_TIMEOUT_MS,
      },
    );
    const reply = asReply(r);
    replies.push(reply);
    if (reply.status !== 200 && reply.status !== 202) break;
  }
  return replies;
}

/**
 * A move keeps the operation lock until its outcome: it reads the list every 2 s itself, so it settles whether or not
 * the page is open, and gives up after 90 s like the tracker. While a login is needed it waits, and that time does not
 * count.
 */
function followMove(hold: { release(): void }): void {
  const step = async () => {
    await whenUnlocked();
    if (radios.tracker.value) await loadRadios();
    if (radios.tracker.value) setTimeout(() => void step(), MOVE_POLL_MS);
    else hold.release();
  };
  setTimeout(() => void step(), MOVE_POLL_MS);
}

/** Holds `hold` through the reboot wait, says how it ended, then lets go. */
export async function waitThenRelease(
  hold: { release(): void },
  target: typeof radios.line,
  after: () => void,
): Promise<void> {
  try {
    const result = await waitForBoard(new AbortController().signal);
    if (result === 'back') {
      target.value = { text: 'Back', tone: 'plain' };
      after();
      afterBoardBack('refresh');
    } else if (result === 'gave_up') {
      target.value = { text: GIVE_UP_TEXT, tone: 'error' };
    }
  } finally {
    hold.release();
  }
  await loadRadios();
}

/**
 * Sends a plan's requests for `ch`. Resolves with the dialog's error text, or null once the dialog can close. A
 * reply asking for a reboot keeps the operation lock through the reboot wait, which goes on after this resolves.
 * `before` runs ahead of each request, under the lock (a wired radio waits for its firmware check there).
 */
export async function saveChannel(
  ch: ChannelInfo,
  requests: Record<string, unknown>[],
  fromId: string | null,
  before?: BeforeRequest,
): Promise<string | null> {
  const save = holdOperation('Radios');
  if (!save) return null;
  let hold = save;
  let waiting = false;
  try {
    const replies = await putAll(ch.id, requests, before);
    const last = replies[replies.length - 1] as Reply;
    if (last.status !== 200 && last.status !== 202) {
      hold.release();
      await loadRadios();
      return saveFailureText(requests, replies);
    }
    const rebooting = replies.some((r) => !!r.body?.reboot);
    if (last.status === 202) {
      const mode = String(requests[requests.length - 1]?.mode);
      const stop = mode !== 'otbr';
      const movedFrom = typeof last.body?.moved_from === 'string' ? last.body.moved_from : null;
      const from = stop ? ch.id : (movedFrom ?? fromId);
      radios.tracker.value = startMove({ from, to: ch.id, stop, mode, atMs: unlockedMs() });
      save.release();
      hold = holdOperation('Thread move') ?? save;
      const snap = radios.snap.value;
      if (stop)
        radios.line.value = {
          text: `Stopping Thread on ${ch.label}: its sessions end first, then the radio changes mode.`,
          tone: 'plain',
        };
      else if (from)
        radios.line.value = {
          text: `Moving Thread from ${labelOf(snap, from)} to ${ch.label}: Thread devices lose the border router for a few seconds.`,
          tone: 'plain',
        };
      else radios.line.value = { text: `Starting Thread on ${ch.label}.`, tone: 'plain' };
    } else if (!rebooting) {
      radios.line.value = { text: `Saved ${ch.label}.`, tone: 'plain' };
    }
    if (rebooting) {
      radios.line.value = { text: REBOOTING, tone: 'plain' };
      waiting = true;
      void waitThenRelease(hold, radios.line, () => {});
      return null;
    }
    if (radios.tracker.value && last.status === 202) {
      waiting = true;
      await loadRadios();
      if (radios.tracker.value) followMove(hold);
      else hold.release();
      return null;
    }
    hold.release();
    await loadRadios();
    return null;
  } finally {
    if (!waiting) hold.release();
  }
}

/** Forgets an unplugged radio: null when done, else the dialog's error text. */
export async function forgetChannel(ch: ChannelInfo): Promise<string | null> {
  const result = await runOperation('Radios', async () => {
    const r = await request('DELETE', `/device/channels/${encodeURIComponent(ch.id)}`, {
      timeoutMs: DELETE_TIMEOUT_MS,
    });
    if (r.ok) {
      radios.line.value = { text: `Forgot ${ch.label}.`, tone: 'plain' };
      return null;
    }
    return outcomeUnknown(r)
      ? errorMessage(r)
      : errorText(r.status, { error: r.error, detail: r.detail });
  });
  if (result === null) await loadRadios();
  return result ?? null;
}

/** Stores the USB port speed; it applies at the next restart. */
export async function setUsbSpeed(speed: 'high' | 'full'): Promise<void> {
  const u = radios.usb.value;
  if (!u || (u.speed === speed && !radios.usbPending.value)) return;
  await runOperation('USB port speed', async () => {
    radios.usbLine.value = { text: 'Saving...', tone: 'plain' };
    const r = await request<{ restart_required?: boolean }>('PUT', '/device/usb', {
      body: { speed },
      timeoutMs: USB_TIMEOUT_MS,
    });
    if (!r.ok || !r.data) {
      radios.usbLine.value = {
        text: r.ok ? 'The board sent no answer body.' : errorMessage(r),
        tone: 'error',
      };
      return;
    }
    const pending = r.data.restart_required === true;
    radios.usbPending.value = pending;
    radios.usbLine.value = {
      text: `Saved ${USB_NAMES[speed]}. ${pending ? 'It applies after a restart.' : 'The port already runs at this speed.'}`,
      tone: 'plain',
    };
    await loadUsb();
  });
}

/** Restarts the board for the USB speed, holding the lock through the wait. */
export async function restartForUsb(): Promise<void> {
  const hold = holdOperation('Restart');
  if (!hold) return;
  const r = await request('POST', '/device/reboot');
  if (!r.ok) {
    radios.usbLine.value = { text: errorMessage(r), tone: 'error' };
    hold.release();
    return;
  }
  radios.usbLine.value = { text: RESTARTING, tone: 'plain' };
  await waitThenRelease(hold, radios.usbLine, () => {
    radios.usbPending.value = false;
  });
}
