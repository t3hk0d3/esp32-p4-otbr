import { signal } from '@preact/signals';
import { outcomeUnknown, request } from '../../api/client';
import type { ChannelInfo, DevicePins, JumperReply, PinRole } from '../../api/types';
import { monotonicMs } from '../../lib/clock';
import { errorMessage } from '../../lib/errors';
import { refreshStatus } from '../../state/board';
import { holdOperation } from '../../state/operation';
import { errorText, findChannel } from './logic';
import {
  type Line,
  loadRadios,
  RESTARTING,
  radios,
  saveChannel,
  waitThenRelease,
} from './radios_state';
import { pinsBody, refusedRole, type WiringDraft } from './wired_logic';

// Wired radios and the maintenance jumper setting: the pin table and the actions of the Radios page. Module state,
// like radios_state: leaving the page keeps the table and the jumper line.

const PINS_TIMEOUT_MS = 5000;
const ADD_TIMEOUT_MS = 20000;
const DELETE_TIMEOUT_MS = 10000;
const JUMPER_TIMEOUT_MS = 5000;
const CHECK_POLL_MS = 1000;
const CHECK_WAIT_MS = 10000;
const EMPTY: Line = { text: '', tone: 'plain' };
const LOCKED_OUT = 'Another operation is running. Try again when it ends.';

export const wired = {
  /** The board's header (GET /device/pins); null before the first read. Never read on the page's poll. */
  pins: signal<DevicePins | null>(null),
  /** Why the last read of the pin table failed; '' after a good one. */
  pinsError: signal(''),
  /** The line of the maintenance jumper panel. */
  jumperLine: signal<Line>(EMPTY),
};

/** Back to the state before the first visit. */
export function resetWired(): void {
  wired.pins.value = null;
  wired.pinsError.value = '';
  wired.jumperLine.value = EMPTY;
}

/** Reads /device/pins; true when a table came. A failed read keeps the earlier table. */
export async function loadPins(): Promise<boolean> {
  const r = await request<DevicePins>('GET', '/device/pins', { timeoutMs: PINS_TIMEOUT_MS });
  const ok = r.ok && !!r.data && Array.isArray(r.data.pins);
  if (ok) wired.pins.value = r.data;
  wired.pinsError.value = ok ? '' : r.ok ? 'no pin list' : errorMessage(r);
  return ok;
}

/** A refused add or rewire: the text, and the pin role the board named. */
export type Refusal = { text: string; role: PinRole | null };

/**
 * Adds a wired radio. Null once it is added (the board then checks its firmware); else what the dialog shows. The
 * pin table is read again after an add and after a refused pin, the list after an add and a late answer.
 */
export async function addWired(draft: WiringDraft): Promise<Refusal | null> {
  const hold = holdOperation('Radios');
  if (!hold) return { text: LOCKED_OUT, role: null };
  const name = draft.name.trim();
  let refusal: Refusal | null = null;
  let lists = true;
  let pins = true;
  try {
    const r = await request<ChannelInfo>('POST', '/device/channels', {
      body: { kind: 'uart', label: name, pins: pinsBody(draft) },
      timeoutMs: ADD_TIMEOUT_MS,
    });
    if (r.ok) {
      radios.line.value = {
        text: `Added ${name}. The board is checking its firmware (about 3 s).`,
        tone: 'plain',
      };
    } else if (outcomeUnknown(r)) {
      refusal = { text: errorMessage(r), role: null };
      lists = pins = false;
    } else if (r.error === 'mux_busy') {
      refusal = {
        text: 'The board took the request but did not answer in time. Check the list: the radio may have been added.',
        role: null,
      };
    } else {
      refusal = {
        text: errorText(r.status, { error: r.error, detail: r.detail }),
        role: refusedRole(r.detail),
      };
      lists = false;
      pins = r.error === 'pin_unavailable' || r.error === 'pin_taken';
    }
  } finally {
    hold.release();
  }
  if (lists) await loadRadios();
  if (pins) await loadPins();
  return refusal;
}

/** Deletes a wired radio (the board allows it only while its stored mode is off): null when done, else the text. */
export async function deleteWired(ch: ChannelInfo): Promise<string | null> {
  const hold = holdOperation('Radios');
  if (!hold) return LOCKED_OUT;
  let error: string | null = null;
  let reload = true;
  try {
    const r = await request('DELETE', `/device/channels/${encodeURIComponent(ch.id)}`, {
      timeoutMs: DELETE_TIMEOUT_MS,
    });
    if (r.ok) radios.line.value = { text: `Deleted ${ch.label}.`, tone: 'plain' };
    else if (outcomeUnknown(r)) {
      error = errorMessage(r);
      reload = false;
    } else if (r.error === 'in_use') error = 'Set its mode to Off first.';
    else error = errorText(r.status, { error: r.error, detail: r.detail });
  } finally {
    hold.release();
  }
  if (reload) await loadRadios();
  if (error === null) await loadPins();
  return error;
}

/**
 * After a rewire the board checks the radio's firmware (2 to 3 s) and refuses a mode on it meanwhile. Reads the list
 * every second until the check is over, for at most 10 s; then the board decides.
 */
async function firmwareChecked(id: string): Promise<void> {
  const started = monotonicMs();
  for (;;) {
    await loadRadios();
    const ch = findChannel(radios.snap.value, id);
    if (!ch || ch.channel_state !== 'reinit') return;
    if (monotonicMs() - started >= CHECK_WAIT_MS) return;
    await new Promise((resolve) => setTimeout(resolve, CHECK_POLL_MS));
  }
}

/**
 * Sends a wired radio's Save (saveChannel) and reads the pin table again when a request held pins. A mode that
 * follows new pins waits for the board's firmware check first.
 */
export async function saveWired(
  ch: ChannelInfo,
  requests: Record<string, unknown>[],
  fromId: string | null,
): Promise<string | null> {
  const error = await saveChannel(ch, requests, fromId, async (i, all) => {
    const rewired = all.slice(0, i).some((r) => r.pins !== undefined);
    if (rewired && all[i]?.mode !== undefined) await firmwareChecked(ch.id);
  });
  if (requests.some((r) => r.pins !== undefined)) await loadPins();
  return error;
}

/** Stores the maintenance jumper setting; it applies at the next restart. Null when stored, else the text. */
export async function setJumper(enabled: boolean): Promise<string | null> {
  const hold = holdOperation('Maintenance jumper');
  if (!hold) return LOCKED_OUT;
  try {
    const r = await request<JumperReply>('PUT', '/device/radio/jumper', {
      body: { enabled },
      timeoutMs: JUMPER_TIMEOUT_MS,
    });
    if (!r.ok)
      return outcomeUnknown(r)
        ? errorMessage(r)
        : errorText(r.status, { error: r.error, detail: r.detail });
    wired.jumperLine.value = {
      text:
        r.data?.restart_required === false
          ? 'Saved. The board already runs with this setting.'
          : 'Saved. It applies after a restart.',
      tone: 'plain',
    };
  } finally {
    hold.release();
  }
  await refreshStatus();
  await loadPins();
  return null;
}

/** Restarts the board for the jumper setting, holding the lock through the wait. */
export async function restartForJumper(): Promise<void> {
  const hold = holdOperation('Restart');
  if (!hold) return;
  const r = await request('POST', '/device/reboot');
  if (!r.ok) {
    wired.jumperLine.value = { text: errorMessage(r), tone: 'error' };
    hold.release();
    return;
  }
  wired.jumperLine.value = { text: RESTARTING, tone: 'plain' };
  await waitThenRelease(hold, wired.jumperLine, () => {});
  await loadPins();
}
