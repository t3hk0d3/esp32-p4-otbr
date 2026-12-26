import { signal } from '@preact/signals';
import { outcomeUnknown, request } from '../../api/client';
import type { DeviceUsbip } from '../../api/types';
import { errorMessage } from '../../lib/errors';
import { afterBoardBack, GIVE_UP_TEXT, waitForBoard } from '../../state/board_wait';
import { holdOperation, runOperation } from '../../state/operation';

// The USB/IP page's state and actions. Module state: leaving the page during a save keeps its line and its wait.

const PUT_TIMEOUT_MS = 10000;
const NO_ANSWER_SUFFIX =
  ' If the board accepted the change it is rebooting: reload this page in a minute.';
const REFUSED_DEFAULT = 'A radio on the USB port runs Thread or Zigbee.';
export const SAVED_TEXT =
  'Saved. The board is rebooting (about 30 s); this page updates when it is back.';

export type Line = { text: string; tone: 'plain' | 'error' };

export const usbipState = {
  /** The last GET /device/usbip answer. */
  status: signal<DeviceUsbip | null>(null),
  /** Why the last read failed; '' after a good one. */
  stale: signal(''),
  /** The switch's result line. */
  line: signal<Line>({ text: '', tone: 'plain' }),
  /** The detail of a 409 usb_channel_in_use, or null. */
  refused: signal<string | null>(null),
  /** The value a save sent, while the board reboots into it; null otherwise. */
  saving: signal<boolean | null>(null),
};

/** Reads /device/usbip; true when the board answered. */
export async function loadUsbip(): Promise<boolean> {
  const r = await request<DeviceUsbip>('GET', '/device/usbip');
  if (r.ok && r.data) {
    usbipState.status.value = r.data;
    usbipState.stale.value = '';
    return true;
  }
  usbipState.stale.value = `The USB/IP status could not be read: ${r.ok ? 'no answer body' : errorMessage(r)}`;
  return false;
}

/** Saves the switch. A reboot keeps the operation lock until the board is back (or the wait gives up). */
export async function saveEnabled(enabled: boolean): Promise<void> {
  const hold = holdOperation('USB/IP');
  if (!hold) return;
  const { line, refused } = usbipState;
  refused.value = null;
  line.value = { text: '', tone: 'plain' };
  try {
    const r = await request<{ reboot?: boolean }>('PUT', '/device/usbip', {
      body: { enabled },
      timeoutMs: PUT_TIMEOUT_MS,
    });
    if (r.ok && r.data?.reboot) {
      line.value = { text: SAVED_TEXT, tone: 'plain' };
      // The board still answers with the old state for a moment: the switch shows what was saved meanwhile.
      usbipState.saving.value = enabled;
      const result = await waitForBoard(new AbortController().signal);
      if (result === 'back') {
        await loadUsbip();
        line.value = { text: 'Back', tone: 'plain' };
        afterBoardBack('refresh');
      } else if (result === 'gave_up') {
        line.value = { text: GIVE_UP_TEXT, tone: 'error' };
      }
      return;
    }
    if (r.ok) return;
    if (r.status === 409 && r.error === 'usb_channel_in_use') {
      refused.value = r.detail || REFUSED_DEFAULT;
      return;
    }
    const text = errorMessage(r) + (outcomeUnknown(r) ? NO_ANSWER_SUFFIX : '');
    line.value = { text, tone: 'error' };
  } finally {
    usbipState.saving.value = null;
    hold.release();
  }
}

/** Drops the attached computer: no confirmation (the device is reset and offered again). */
export async function kickClient(): Promise<void> {
  await runOperation('Kick', async () => {
    usbipState.line.value = { text: '', tone: 'plain' };
    const r = await request('PUT', '/device/usbip', {
      body: { kick: true },
      timeoutMs: PUT_TIMEOUT_MS,
    });
    if (!r.ok) usbipState.line.value = { text: errorMessage(r), tone: 'error' };
  });
  await loadUsbip();
}
