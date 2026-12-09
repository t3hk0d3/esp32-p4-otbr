import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChannelInfo } from '../../../src/api/types';
import { radios } from '../../../src/pages/radios/radios_state';
import type { WiringDraft } from '../../../src/pages/radios/wired_logic';
import {
  addWired,
  deleteWired,
  loadPins,
  restartForJumper,
  saveWired,
  setJumper,
  wired,
} from '../../../src/pages/radios/wired_state';
import { status } from '../../../src/state/board';
import { holdOperation, operation } from '../../../src/state/operation';
import {
  C6,
  JUMPER_ON,
  LOCK_REASON,
  PINS,
  PINS_FREE,
  SNAP_UART,
  SNAP_WIRED,
  snap,
  WIRED,
  WIRED_CHECKING,
} from './fixtures';
import { board, calls, settle, setup, writes } from './harness';

beforeEach(() => {
  setup();
  board.snap = SNAP_UART;
  board.pins = PINS_FREE;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const DRAFT: WiringDraft = { name: ' H2 ', tx: '23', rx: '21', rts: '', cts: '', reset: '20' };
const refuse = (statusCode: number, error: string, detail?: string) => () => ({
  status: statusCode,
  body: { error, detail: detail ?? null },
});
const NO_ANSWER_TEXT = /^No answer from the board/;

describe('radios.wired_state', () => {
  describe('loadPins', () => {
    describe('on 200 with a pin table', () => {
      it('stores it and resolves true', async () => {
        expect(await loadPins()).toBe(true);
        expect(wired.pins.value).toEqual(PINS_FREE);
      });
    });
    describe('on an error, or a body without a pins list', () => {
      it('keeps the earlier table and resolves false', async () => {
        await loadPins();
        board.pins = null;
        expect(await loadPins()).toBe(false);
        expect(wired.pins.value).toEqual(PINS_FREE);
        board.pins = { board: 'x', mapped: true };
        expect(await loadPins()).toBe(false);
        expect(wired.pins.value).toEqual(PINS_FREE);
      });
      it('keeps why, until a read works again', async () => {
        board.pins = null;
        await loadPins();
        expect(wired.pinsError.value).toBe('Request failed (HTTP 404): not_found');
        board.pins = { board: 'x', mapped: true };
        await loadPins();
        expect(wired.pinsError.value).toBe('no pin list');
        board.pins = PINS_FREE;
        await loadPins();
        expect(wired.pinsError.value).toBe('');
      });
    });
  });

  describe('addWired', () => {
    describe('on 201', () => {
      it('posts the kind, the trimmed name and the pins, and resolves null', async () => {
        board.write = () => ({ status: 201, body: WIRED_CHECKING });
        expect(await addWired(DRAFT)).toBeNull();
        expect(writes()).toEqual([
          [
            'POST',
            '/device/channels',
            {
              kind: 'uart',
              label: 'H2',
              pins: { tx: 23, rx: 21, rts: null, cts: null, reset: 20 },
            },
          ],
        ]);
      });
      it('sets the page line', async () => {
        board.write = () => ({ status: 201, body: WIRED_CHECKING });
        await addWired(DRAFT);
        expect(radios.line.value).toEqual({
          text: 'Added H2. The board is checking its firmware (about 3 s).',
          tone: 'plain',
        });
      });
      it('reads the channel list and the pin table again', async () => {
        board.write = () => {
          board.snap = SNAP_WIRED;
          board.pins = PINS;
          return { status: 201, body: WIRED_CHECKING };
        };
        await addWired(DRAFT);
        expect(radios.snap.value).toEqual(SNAP_WIRED);
        expect(wired.pins.value).toEqual(PINS);
      });
      it('releases the operation lock', async () => {
        board.write = () => ({ status: 201, body: WIRED_CHECKING });
        await addWired(DRAFT);
        expect(operation.value).toBeNull();
      });
    });
    describe('on 409 pin_unavailable or pin_taken', () => {
      it("resolves with the board's detail as text and the role it names", async () => {
        board.write = refuse(409, 'pin_unavailable', LOCK_REASON);
        expect(await addWired(DRAFT)).toEqual({ text: `Refused: ${LOCK_REASON}.`, role: 'tx' });
        board.write = refuse(409, 'pin_taken', 'pins.rx: GPIO 21 is used by uart-1');
        expect(await addWired(DRAFT)).toEqual({
          text: 'Refused: pins.rx: GPIO 21 is used by uart-1.',
          role: 'rx',
        });
      });
      it('reads the pin table again and sets no page line', async () => {
        board.write = () => {
          board.pins = PINS;
          return refuse(409, 'pin_taken', 'pins.rx: GPIO 21 is used by uart-1')();
        };
        await addWired(DRAFT);
        expect(wired.pins.value).toEqual(PINS);
        expect(radios.line.value.text).toBe('');
      });
    });
    describe('on 409 no_free_port or no_free_channel, or 400 bad_value', () => {
      it('resolves with its text and no role', async () => {
        board.write = refuse(409, 'no_free_port');
        expect(await addWired(DRAFT)).toEqual({
          text: 'The board takes 2 wired radios. Delete one first.',
          role: null,
        });
        board.write = refuse(409, 'no_free_channel');
        expect((await addWired(DRAFT))?.role).toBeNull();
        board.write = refuse(400, 'bad_value', 'label');
        expect(await addWired(DRAFT)).toEqual({ text: 'Refused: label.', role: null });
      });
    });
    describe('on 503 mux_busy', () => {
      it('says the radio may have been added, and reads the channel list again', async () => {
        board.write = () => {
          board.snap = SNAP_WIRED;
          return refuse(503, 'mux_busy')();
        };
        expect(await addWired(DRAFT)).toEqual({
          text: 'The board took the request but did not answer in time. Check the list: the radio may have been added.',
          role: null,
        });
        expect(radios.snap.value).toEqual(SNAP_WIRED);
      });
    });
    describe('on no answer from the board', () => {
      it('resolves with the "no answer" text', async () => {
        board.write = () => 'down';
        const r = await addWired(DRAFT);
        expect(r?.text).toMatch(NO_ANSWER_TEXT);
        expect(r?.role).toBeNull();
        expect(operation.value).toBeNull();
      });
    });
    describe('on another operation running', () => {
      it('sends nothing and says so', async () => {
        holdOperation('Firmware install');
        expect(await addWired(DRAFT)).toEqual({
          text: 'Another operation is running. Try again when it ends.',
          role: null,
        });
        expect(writes()).toEqual([]);
      });
    });
  });

  describe('deleteWired', () => {
    describe('on 204', () => {
      it('deletes the channel, resolves null and sets the page line', async () => {
        board.write = () => ({ status: 204 });
        expect(await deleteWired(WIRED)).toBeNull();
        expect(writes()).toEqual([['DELETE', '/device/channels/uart-1', null]]);
        expect(radios.line.value).toEqual({ text: 'Deleted ESP32-H2 RCP.', tone: 'plain' });
      });
      it('reads the list and the pin table again', async () => {
        board.snap = SNAP_WIRED;
        board.pins = PINS;
        board.write = () => {
          board.snap = SNAP_UART;
          board.pins = PINS_FREE;
          return { status: 204 };
        };
        await deleteWired(WIRED);
        expect(radios.snap.value).toEqual(SNAP_UART);
        expect(wired.pins.value).toEqual(PINS_FREE);
      });
    });
    describe('on 409 in_use', () => {
      it('says to set its mode to Off first, and reads the list again', async () => {
        board.write = refuse(409, 'in_use');
        expect(await deleteWired(WIRED)).toBe('Set its mode to Off first.');
        expect(calls('/device/channels')).toHaveLength(1);
        expect(radios.line.value.text).toBe('');
      });
    });
    describe('on no answer', () => {
      it('resolves with the "no answer" text', async () => {
        board.write = () => 'down';
        expect(await deleteWired(WIRED)).toMatch(NO_ANSWER_TEXT);
      });
    });
    describe('on another operation running', () => {
      it('sends nothing and says so', async () => {
        holdOperation('Firmware install');
        expect(await deleteWired(WIRED)).toBe(
          'Another operation is running. Try again when it ends.',
        );
        expect(writes()).toEqual([]);
      });
    });
  });

  describe('setJumper', () => {
    describe('on 200 with restart_required true', () => {
      it('puts {enabled}, resolves null and says it applies after a restart', async () => {
        board.write = () => ({
          status: 200,
          body: { enabled: false, restart_required: true, disables: [] },
        });
        expect(await setJumper(false)).toBeNull();
        expect(writes()).toEqual([['PUT', '/device/radio/jumper', { enabled: false }]]);
        expect(wired.jumperLine.value).toEqual({
          text: 'Saved. It applies after a restart.',
          tone: 'plain',
        });
      });
      it('refreshes the status and reads the pin table again', async () => {
        board.write = () => {
          board.status = {
            ...JUMPER_ON,
            jumper: { present: false, enabled: false, restart_required: true },
          };
          board.pins = PINS;
          return { status: 200, body: { enabled: false, restart_required: true, disables: [] } };
        };
        await setJumper(false);
        expect(status.value?.jumper?.enabled).toBe(false);
        expect(status.value?.jumper?.restart_required).toBe(true);
        expect(wired.pins.value).toEqual(PINS);
      });
    });
    describe('on 200 with restart_required false', () => {
      it('says the board already runs with this setting', async () => {
        board.write = () => ({
          status: 200,
          body: { enabled: true, restart_required: false, disables: [] },
        });
        await setJumper(true);
        expect(wired.jumperLine.value.text).toBe(
          'Saved. The board already runs with this setting.',
        );
      });
    });
    describe('on a refusal or no answer', () => {
      it('resolves with its text; the status is unchanged', async () => {
        const before = status.value;
        board.write = refuse(500, 'failed', 'nvs');
        expect(await setJumper(false)).toBe('The change failed on the board (nvs).');
        expect(status.value).toBe(before);
        expect(calls('/device/status')).toHaveLength(0);
        board.write = () => 'down';
        expect(await setJumper(false)).toMatch(NO_ANSWER_TEXT);
        expect(wired.jumperLine.value.text).toBe('');
      });
    });
    describe('on another operation running', () => {
      it('sends nothing and says so', async () => {
        holdOperation('Firmware install');
        expect(await setJumper(false)).toBe(
          'Another operation is running. Try again when it ends.',
        );
        expect(writes()).toEqual([]);
      });
    });
  });

  describe('restartForJumper', () => {
    describe('on an accepted restart', () => {
      it('holds the operation lock until the board is back, then reads the list, the status and the pin table', async () => {
        board.write = () => ({ status: 200, body: {} });
        board.diag = () => ({ status: 200, body: { uptime_s: 101 } }); // not back yet
        const done = restartForJumper();
        await settle();
        expect(writes()).toEqual([['POST', '/device/reboot', null]]);
        expect(wired.jumperLine.value.text).toBe(
          'Restarting; this page updates when the board is back.',
        );
        expect(operation.value).not.toBeNull();
        board.diag = () => ({ status: 200, body: { uptime_s: 3 } });
        board.pins = PINS;
        board.snap = SNAP_WIRED;
        await settle(2000);
        await done;
        expect(operation.value).toBeNull();
        expect(wired.jumperLine.value.text).toBe('Back');
        expect(radios.snap.value).toEqual(SNAP_WIRED);
        expect(wired.pins.value).toEqual(PINS);
        expect(calls('/device/status').length).toBeGreaterThan(0);
      });
    });
    describe('on a refused restart', () => {
      it('shows the error on the jumper line and releases the lock', async () => {
        board.write = refuse(409, 'busy', 'an update runs');
        await restartForJumper();
        expect(wired.jumperLine.value.tone).toBe('error');
        expect(wired.jumperLine.value.text).toContain('an update runs');
        expect(operation.value).toBeNull();
      });
    });
  });

  describe('saveWired', () => {
    const ch: ChannelInfo = WIRED;
    describe('on a save whose requests held pins', () => {
      it('sends them and reads the pin table again', async () => {
        board.write = () => ({ status: 200, body: WIRED });
        const pins = { tx: 3, rx: 21, rts: null, cts: null, reset: 20 };
        expect(await saveWired(ch, [{ label: 'N', pins }], null)).toBeNull();
        expect(writes()).toEqual([['PUT', '/device/channels/uart-1', { label: 'N', pins }]]);
        expect(calls('/device/pins')).toHaveLength(1);
      });
      it('reads it also when a later request was refused', async () => {
        board.write = (_m, _p, body) =>
          (body as { mode?: string }).mode
            ? refuse(409, 'incompatible')()
            : { status: 200, body: WIRED };
        const pins = { tx: 3, rx: 21, rts: null, cts: null, reset: 20 };
        expect(await saveWired(ch, [{ pins }, { mode: 'otbr' }], null)).toBe(
          "The settings were saved, but the mode change failed: The radio's firmware does not fit this mode.",
        );
        expect(calls('/device/pins')).toHaveLength(1);
      });
    });
    describe('on new pins and then a mode', () => {
      const pins = { tx: 3, rx: 21, rts: null, cts: null, reset: 20 };
      const checking = snap([C6, WIRED_CHECKING], { uart_max: 2 });
      it('sends the mode only once the board has checked the firmware, holding the lock', async () => {
        board.write = (_m, _p, body) => {
          if ((body as { pins?: unknown }).pins) board.snap = checking;
          return { status: 200, body: WIRED };
        };
        const done = saveWired(ch, [{ pins }, { mode: 'ziggurat' }], null);
        await settle();
        expect(writes()).toEqual([['PUT', '/device/channels/uart-1', { pins }]]);
        await settle(3000);
        expect(writes()).toHaveLength(1);
        expect(operation.value).not.toBeNull();
        board.snap = SNAP_WIRED;
        await settle(1000);
        expect(writes()).toEqual([
          ['PUT', '/device/channels/uart-1', { pins }],
          ['PUT', '/device/channels/uart-1', { mode: 'ziggurat' }],
        ]);
        expect(await done).toBeNull();
        expect(operation.value).toBeNull();
      });
      it('sends the mode at once when no check runs', async () => {
        board.snap = SNAP_WIRED;
        board.write = () => ({ status: 200, body: WIRED });
        const done = saveWired(ch, [{ pins }, { mode: 'rcp-proxy' }], null);
        await settle();
        expect(writes()).toHaveLength(2);
        await done;
      });
      it('stops waiting after 10 s and lets the board answer', async () => {
        board.write = (_m, _p, body) => {
          if ((body as { pins?: unknown }).pins) board.snap = checking;
          return (body as { mode?: string }).mode
            ? refuse(409, 'busy', 'not open')()
            : { status: 200, body: WIRED };
        };
        const done = saveWired(ch, [{ pins }, { mode: 'otbr' }], null);
        await settle(9000);
        expect(writes()).toHaveLength(1);
        await settle(2000);
        expect(writes()).toHaveLength(2);
        expect(await done).toBe(
          'The settings were saved, but the mode change failed: The board is busy: not open. Try again in a moment.',
        );
      });
      it('does not wait before a mode that follows settings without pins', async () => {
        board.snap = checking;
        board.write = () => ({ status: 200, body: WIRED });
        const done = saveWired(ch, [{ label: 'N' }, { mode: 'rcp-proxy' }], null);
        await settle();
        expect(writes()).toHaveLength(2);
        await done;
      });
    });
    describe('on a save without pins', () => {
      it('is as saveChannel today', async () => {
        board.write = () => ({ status: 200, body: WIRED });
        expect(await saveWired(ch, [{ label: 'N' }], null)).toBeNull();
        expect(calls('/device/pins')).toHaveLength(0);
        expect(radios.line.value.text).toBe('Saved ESP32-H2 RCP.');
      });
    });
  });
});
