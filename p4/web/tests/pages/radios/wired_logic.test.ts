import { describe, expect, it } from 'vitest';
import type { ChannelInfo, DevicePins, DeviceStatus } from '../../../src/api/types';
import {
  addButton,
  checkWiring,
  draftOf,
  emptyDraft,
  isLocked,
  isWired,
  JUMPER_GPIOS,
  jumperDisables,
  jumperView,
  pinOptions,
  pinsBody,
  pinsLine,
  refusedRole,
  samePins,
  WIRED_BAUDS,
  type WiringDraft,
} from '../../../src/pages/radios/wired_logic';
import {
  C6,
  JUMPER_ON,
  LOCK_REASON,
  OLLY,
  PINS,
  PINS_FREE,
  PINS_UNMAPPED,
  RUNNING,
  SNAP,
  SNAP_UART,
  SNAP_WIRED,
  snap,
  WIRED,
  WIRED_FLOW,
  WIRED_LOCKED,
} from './fixtures';

const DRAFT: WiringDraft = { name: 'H2', tx: '23', rx: '21', rts: '', cts: '', reset: '20' };
const opt = (table: DevicePins, role: Parameters<typeof pinOptions>[1], gpio: number, d = DRAFT) =>
  pinOptions(table, role, d, null).find((o) => o.value === String(gpio));
const second: ChannelInfo = {
  ...WIRED,
  id: 'uart-2',
  label: 'Second',
  uart: { port: 3, pins: { tx: 3, rx: 2, rts: null, cts: null, reset: null }, locked: false },
};

describe('radios.wired_logic', () => {
  describe('constants', () => {
    it('WIRED_BAUDS are the eight speeds of the API', () => {
      expect(WIRED_BAUDS).toEqual([38400, 57600, 115200, 230400, 460800, 921600, 1000000, 2000000]);
    });
    it("JUMPER_GPIOS are the maintenance jumper's pins", () => {
      expect(JUMPER_GPIOS).toEqual([4, 5, 22]);
    });
  });

  describe('isWired', () => {
    describe('on kind uart', () => {
      it('is true', () => {
        expect(isWired(WIRED)).toBe(true);
      });
    });
    describe('on the built-in radio or a USB dongle', () => {
      it('is false', () => {
        expect(isWired(C6)).toBe(false);
        expect(isWired(OLLY)).toBe(false);
      });
    });
  });

  describe('isLocked', () => {
    describe('on uart.locked true', () => {
      it('is true', () => {
        expect(isLocked(WIRED_LOCKED)).toBe(true);
      });
    });
    describe('on a wired radio without the key (older answer)', () => {
      it('is false', () => {
        const old = { ...WIRED, uart: { port: 2, pins: WIRED.uart?.pins } } as ChannelInfo;
        expect(isLocked(old)).toBe(false);
        expect(isLocked(WIRED)).toBe(false);
        expect(isLocked(C6)).toBe(false);
      });
    });
  });

  describe('addButton', () => {
    describe('on a channel list without uart_max (older firmware)', () => {
      it('is not shown', () => {
        expect(addButton(SNAP, PINS_FREE).show).toBe(false);
        expect(addButton(null, null).show).toBe(false);
      });
    });
    describe('on fewer wired radios than uart_max and a mapped header', () => {
      it('is shown and enabled, with no hint', () => {
        expect(addButton(SNAP_WIRED, PINS)).toEqual({ show: true, disabled: false, hint: '' });
      });
    });
    describe('on uart_max wired radios', () => {
      it('is disabled and says why', () => {
        const full = snap([C6, WIRED, second], { uart_max: 2 });
        expect(addButton(full, PINS)).toEqual({
          show: true,
          disabled: true,
          hint: 'The board takes 2 wired radios. Delete one to add another.',
        });
      });
    });
    describe('on a header that is not mapped', () => {
      it('is disabled and says why', () => {
        expect(addButton(SNAP_UART, PINS_UNMAPPED)).toEqual({
          show: true,
          disabled: true,
          hint: "This board's header is not mapped yet.",
        });
      });
    });
    describe('on no pin table yet', () => {
      it('is shown and enabled', () => {
        expect(addButton(SNAP_UART, null)).toEqual({ show: true, disabled: false, hint: '' });
      });
    });
  });

  describe('pinsLine', () => {
    describe('on TX, RX and reset wired and the table known', () => {
      it('names the header pins', () => {
        expect(pinsLine(WIRED, PINS)).toBe('uart-1 · pins 7 TX, 11 RX, 13 reset');
      });
    });
    describe('on RTS and CTS wired too', () => {
      it('names all five roles in the order TX, RX, RTS, CTS, reset', () => {
        expect(pinsLine(WIRED_FLOW, PINS)).toBe(
          'uart-1 · pins 7 TX, 11 RX, 19 RTS, 21 CTS, 13 reset',
        );
      });
    });
    describe('on a NANO label', () => {
      it('uses it as it is', () => {
        const nano: DevicePins = {
          board: 'NANO',
          mapped: true,
          pins: [
            { gpio: 23, header: 'P1-12', usable: true, reason: null, used_by: 'uart-1' },
            { gpio: 21, header: 'P1-14', usable: true, reason: null, used_by: 'uart-1' },
            { gpio: 20, header: 'P2-3', usable: true, reason: null, used_by: 'uart-1' },
          ],
        };
        expect(pinsLine(WIRED, nano)).toBe('uart-1 · pins P1-12 TX, P1-14 RX, P2-3 reset');
      });
    });
    describe('on no table, or a GPIO the table does not list', () => {
      it('falls back to the GPIO numbers', () => {
        expect(pinsLine(WIRED, null)).toBe('uart-1 · GPIO 23 TX, GPIO 21 RX, GPIO 20 reset');
        const short = { ...PINS, pins: PINS.pins.filter((p) => p.gpio !== 21) };
        expect(pinsLine(WIRED, short)).toBe('uart-1 · GPIO 23 TX, GPIO 21 RX, GPIO 20 reset');
      });
    });
    describe('on a channel that is not a wired radio', () => {
      it('is its id alone', () => {
        expect(pinsLine(C6, PINS)).toBe('builtin-c6');
      });
    });
  });

  describe('pinOptions', () => {
    describe('on a usable free pin', () => {
      it('names the header pin and the GPIO, enabled', () => {
        expect(opt(PINS_FREE, 'rts', 3)).toEqual({
          value: '3',
          text: 'Pin 19 · GPIO 3',
          disabled: false,
        });
      });
    });
    describe('on a pin the board uses', () => {
      it('is disabled with the reason', () => {
        expect(opt(PINS_FREE, 'rts', 6)).toEqual({
          value: '6',
          text: 'Pin 15 · GPIO 6 — built-in radio',
          disabled: true,
        });
      });
    });
    describe('on a pin of the other wired radio', () => {
      it('is disabled and names that radio', () => {
        expect(
          pinOptions(PINS, 'tx', emptyDraft(), 'uart-2').find((o) => o.value === '23'),
        ).toEqual({ value: '23', text: 'Pin 7 · GPIO 23 — used by uart-1', disabled: true });
        expect(
          pinOptions(PINS, 'tx', emptyDraft(), null).find((o) => o.value === '23')?.disabled,
        ).toBe(true);
      });
    });
    describe('on a pin of the radio being rewired', () => {
      it('is enabled', () => {
        const d = { ...DRAFT, reset: '' };
        expect(pinOptions(PINS, 'rts', d, 'uart-1').find((o) => o.value === '20')).toEqual({
          value: '20',
          text: 'Pin 13 · GPIO 20',
          disabled: false,
        });
      });
    });
    describe('on a pin picked for another role in this draft', () => {
      it("is disabled with that role's name", () => {
        expect(opt(PINS_FREE, 'rx', 23)).toEqual({
          value: '23',
          text: 'Pin 7 · GPIO 23 — picked for TX',
          disabled: true,
        });
        expect(opt(PINS_FREE, 'tx', 20)?.text).toBe('Pin 13 · GPIO 20 — picked for reset');
      });
    });
    describe("on the role's own current pick", () => {
      it('is enabled', () => {
        expect(opt(PINS_FREE, 'tx', 23)).toEqual({
          value: '23',
          text: 'Pin 7 · GPIO 23',
          disabled: false,
        });
      });
      it('is enabled and keeps its reason when the board no longer allows it', () => {
        const d = { ...DRAFT, tx: '4' };
        expect(opt(PINS_FREE, 'tx', 4, d)).toEqual({
          value: '4',
          text: 'Pin 18 · GPIO 4 — maintenance jumper',
          disabled: false,
        });
      });
      it('is listed also when the table does not have it', () => {
        const d = { ...DRAFT, tx: '50' };
        expect(opt(PINS_FREE, 'tx', 50, d)).toEqual({
          value: '50',
          text: "GPIO 50 — not on this board's header",
          disabled: false,
        });
      });
    });
    describe('on an optional role (reset, RTS, CTS)', () => {
      it('the list starts with "— none —"', () => {
        for (const role of ['reset', 'rts', 'cts'] as const)
          expect(pinOptions(PINS_FREE, role, DRAFT, null)[0]).toEqual({
            value: '',
            text: '— none —',
            disabled: false,
          });
      });
    });
    describe('on TX and RX', () => {
      it('the list starts with a disabled "Choose a pin"', () => {
        for (const role of ['tx', 'rx'] as const)
          expect(pinOptions(PINS_FREE, role, DRAFT, null)[0]).toEqual({
            value: '',
            text: 'Choose a pin',
            disabled: true,
          });
      });
      it('every pin of the table follows, in the order of the table', () => {
        const values = pinOptions(PINS_FREE, 'tx', DRAFT, null)
          .slice(1)
          .map((o) => o.value);
        expect(values).toEqual(PINS_FREE.pins.map((p) => String(p.gpio)));
      });
    });
    describe('on a hostile reason or label', () => {
      it('the text holds it unchanged, as plain text', () => {
        const evil: DevicePins = {
          board: 'x',
          mapped: true,
          pins: [
            { gpio: 9, header: '<b>9</b>', usable: false, reason: '<img src=x>', used_by: null },
          ],
        };
        expect(opt(evil, 'rts', 9)?.text).toBe('Pin <b>9</b> · GPIO 9 — <img src=x>');
      });
    });
  });

  describe('draftOf and emptyDraft', () => {
    it("draftOf holds the radio's name and its pins as text", () => {
      expect(draftOf(WIRED)).toEqual({
        name: 'ESP32-H2 RCP',
        tx: '23',
        rx: '21',
        rts: '',
        cts: '',
        reset: '20',
      });
    });
    it('emptyDraft has nothing picked', () => {
      expect(emptyDraft()).toEqual({ name: '', tx: '', rx: '', rts: '', cts: '', reset: '' });
    });
  });

  describe('checkWiring', () => {
    describe('on a complete draft', () => {
      it('is null', () => {
        expect(checkWiring(DRAFT)).toBeNull();
        expect(checkWiring({ ...DRAFT, rts: '3', cts: '2' })).toBeNull();
        expect(checkWiring({ ...DRAFT, reset: '' })).toBeNull();
      });
    });
    describe('on an empty name or a name of only spaces', () => {
      it('names the field "name"', () => {
        const want = { text: 'Give the radio a name.', field: 'name' };
        expect(checkWiring({ ...DRAFT, name: '' })).toEqual(want);
        expect(checkWiring({ ...DRAFT, name: '   ' })).toEqual(want);
      });
    });
    describe('on a name over 47 bytes (counted in UTF-8)', () => {
      it('names the field "name"', () => {
        expect(checkWiring({ ...DRAFT, name: 'a'.repeat(48) })?.field).toBe('name');
        expect(checkWiring({ ...DRAFT, name: 'é'.repeat(24) })?.field).toBe('name');
      });
      it('takes 47 bytes, and spaces around the name do not count', () => {
        expect(checkWiring({ ...DRAFT, name: 'a'.repeat(47) })).toBeNull();
        expect(checkWiring({ ...DRAFT, name: `  ${'a'.repeat(47)}  ` })).toBeNull();
        expect(checkWiring({ ...DRAFT, name: `${'é'.repeat(23)}a` })).toBeNull();
      });
    });
    describe('on no TX, or no RX', () => {
      it('names that role', () => {
        expect(checkWiring({ ...DRAFT, tx: '' })).toEqual({
          text: 'Pick the pin for the board TX.',
          field: 'tx',
        });
        expect(checkWiring({ ...DRAFT, rx: '' })).toEqual({
          text: 'Pick the pin for the board RX.',
          field: 'rx',
        });
      });
    });
    describe('on RTS without CTS, or CTS without RTS', () => {
      it('names the missing one', () => {
        const text = 'RTS and CTS go together: pick both or neither.';
        expect(checkWiring({ ...DRAFT, rts: '3' })).toEqual({ text, field: 'cts' });
        expect(checkWiring({ ...DRAFT, cts: '3' })).toEqual({ text, field: 'rts' });
      });
    });
    describe('on one pin in two roles', () => {
      it('names the second role', () => {
        expect(checkWiring({ ...DRAFT, rx: '23' })).toEqual({
          text: 'GPIO 23 is picked twice: for TX and RX.',
          field: 'rx',
        });
        expect(checkWiring({ ...DRAFT, reset: '21' })?.field).toBe('reset');
      });
    });
  });

  describe('pinsBody', () => {
    describe('on TX, RX and reset', () => {
      it('holds numbers, and null for the roles not wired', () => {
        expect(pinsBody(DRAFT)).toEqual({ tx: 23, rx: 21, rts: null, cts: null, reset: 20 });
      });
    });
  });

  describe('samePins', () => {
    const pins = { tx: 23, rx: 21, rts: null, cts: null, reset: 20 };
    describe('on the same five values', () => {
      it('is true', () => {
        expect(samePins(pins, { ...pins })).toBe(true);
      });
    });
    describe('on one role changed, added or removed', () => {
      it('is false', () => {
        expect(samePins(pins, { ...pins, tx: 3 })).toBe(false);
        expect(samePins(pins, { ...pins, rts: 3 })).toBe(false);
        expect(samePins(pins, { ...pins, reset: null })).toBe(false);
      });
    });
  });

  describe('refusedRole', () => {
    describe('on a detail that starts with pins.<role>', () => {
      it('is that role', () => {
        expect(refusedRole(LOCK_REASON)).toBe('tx');
        expect(refusedRole('pins.reset: GPIO 6 is not usable (built-in radio)')).toBe('reset');
        expect(refusedRole('pins.cts')).toBe('cts');
      });
    });
    describe('on a detail that names no pin role, or null', () => {
      it('is null', () => {
        expect(refusedRole('label')).toBeNull();
        expect(refusedRole('pins.led: unknown key')).toBeNull();
        expect(refusedRole('see pins.tx')).toBeNull();
        expect(refusedRole(null)).toBeNull();
      });
    });
  });

  describe('jumperView', () => {
    describe('on a status without jumper.enabled (older firmware), or no status', () => {
      it('is not shown', () => {
        expect(jumperView(RUNNING).show).toBe(false);
        expect(jumperView(null).show).toBe(false);
        expect(jumperView({ ...RUNNING, jumper: null }).show).toBe(false);
      });
    });
    describe('on enabled true and restart_required false', () => {
      it('is shown, on, with no restart note', () => {
        expect(jumperView(JUMPER_ON)).toEqual({
          show: true,
          enabled: true,
          restartRequired: false,
          seen: false,
        });
      });
    });
    describe('on restart_required true', () => {
      it('says a restart is pending', () => {
        const s: DeviceStatus = {
          ...RUNNING,
          jumper: { present: false, enabled: false, restart_required: true },
        };
        expect(jumperView(s)).toEqual({
          show: true,
          enabled: false,
          restartRequired: true,
          seen: false,
        });
      });
    });
    describe('on present true', () => {
      it('seen is true', () => {
        const s: DeviceStatus = {
          ...RUNNING,
          jumper: { present: true, enabled: true, restart_required: false },
        };
        expect(jumperView(s).seen).toBe(true);
      });
    });
  });

  describe('jumperDisables', () => {
    const onJumper = (role: 'tx' | 'rx' | 'rts' | 'cts' | 'reset', gpio: number): ChannelInfo => ({
      ...WIRED,
      uart: {
        port: 2,
        pins: { ...(WIRED.uart?.pins as object), [role]: gpio } as never,
        locked: false,
      },
    });
    describe('on a wired radio that uses GPIO 4, 5 or 22 in any role and is not locked', () => {
      it('lists it', () => {
        for (const [role, gpio] of [
          ['tx', 4],
          ['rx', 5],
          ['rts', 22],
          ['cts', 4],
          ['reset', 22],
        ] as const) {
          const ch = onJumper(role, gpio);
          expect(jumperDisables(snap([C6, ch], { uart_max: 2 }))).toEqual([ch]);
        }
      });
    });
    describe('on a locked radio, or one clear of those pins', () => {
      it('does not list it', () => {
        expect(jumperDisables(snap([C6, WIRED_LOCKED, WIRED, OLLY], { uart_max: 2 }))).toEqual([]);
        expect(jumperDisables(null)).toEqual([]);
      });
    });
  });
});
