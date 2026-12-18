import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AddWiredDialog } from '../../../src/pages/radios/add_wired_dialog';
import { radios } from '../../../src/pages/radios/radios_state';
import { holdOperation } from '../../../src/state/operation';
import { LOCK_REASON, PINS, PINS_FREE, SNAP_UART, WIRED_CHECKING } from './fixtures';
import { board, calls, settle, setup, writes } from './harness';

let onClose: ReturnType<typeof vi.fn>;

beforeEach(() => {
  setup();
  board.snap = SNAP_UART;
  board.pins = PINS_FREE;
  board.write = () => ({ status: 201, body: WIRED_CHECKING });
});
afterEach(() => {
  act(() => cleanup());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const TX = 'Board TX → radio RX';
const RX = 'Board RX ← radio TX';
const RTS = 'Board RTS → radio CTS';
async function show() {
  onClose = vi.fn();
  render(<AddWiredDialog onClose={onClose as () => void} />);
  await settle();
}
const name = () => screen.getByLabelText('Name') as HTMLInputElement;
const select = (label: string) => screen.getByLabelText(label) as HTMLSelectElement;
const pick = (label: string, value: string) =>
  fireEvent.change(select(label), { target: { value } });
const type = (text: string) => fireEvent.input(name(), { target: { value: text } });
const add = () => screen.getByRole('button', { name: 'Add radio' }) as HTMLButtonElement;
const line = () => screen.getByTestId('add-message');
const sentLabel = () => (writes()[0]?.[2] as { label?: string } | undefined)?.label;
async function fill(text = 'H2') {
  type(text);
  pick(TX, '23');
  pick(RX, '21');
}

describe('AddWiredDialog', () => {
  describe('On open', () => {
    it('reads /device/pins once and focuses the Name field', async () => {
      await show();
      expect(calls('/device/pins')).toHaveLength(1);
      expect(document.activeElement).toBe(name());
      await settle(10000);
      expect(calls('/device/pins')).toHaveLength(1);
    });
    it('shows the dialog with its title, the note and the wiring guide link', async () => {
      await show();
      expect(screen.getByRole('heading', { name: 'Add a wired radio' })).toBeTruthy();
      expect(
        screen.getByText(
          "Power the radio from the header's 3V3 and GND. After adding, the board checks which firmware answers (about 3 s).",
        ),
      ).toBeTruthy();
      const link = screen.getByRole('link', { name: 'Wiring guide' });
      expect(link.getAttribute('href')).toBe(
        'https://github.com/t3hk0d3/esp32-p4-otbr/blob/master/docs/wired-radios.md',
      );
      expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    });
  });

  describe('On the pin table failing to load', () => {
    it('says so and "Add radio" is disabled', async () => {
      board.pins = null;
      await show();
      expect(line().textContent).toBe(
        "The board's pins could not be read: Request failed (HTTP 404): not_found",
      );
      expect(add().disabled).toBe(true);
    });
  });

  describe('On "Add radio" with a complete draft', () => {
    it('POSTs {kind: "uart", label, pins} with GPIO numbers and null for roles not wired', async () => {
      await show();
      await fill();
      fireEvent.click(add());
      await settle();
      expect(writes()).toEqual([
        [
          'POST',
          '/device/channels',
          {
            kind: 'uart',
            label: 'H2',
            pins: { tx: 23, rx: 21, rts: null, cts: null, reset: null },
          },
        ],
      ]);
    });
    it('the label is the name without leading or trailing spaces', async () => {
      await show();
      await fill('  Hall radio ');
      fireEvent.click(add());
      await settle();
      expect(sentLabel()).toBe('Hall radio');
    });
    it('closes, and the page line says the radio was added', async () => {
      await show();
      await fill();
      fireEvent.click(add());
      await settle();
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(radios.line.value.text).toBe(
        'Added H2. The board is checking its firmware (about 3 s).',
      );
    });
  });

  describe('On "Add radio" with a problem (no name, no TX, RTS without CTS, a pin twice)', () => {
    it('shows the problem on the message line, marks the field, sends nothing', async () => {
      await show();
      fireEvent.click(add());
      expect(line().textContent).toBe('Give the radio a name.');
      expect(name().getAttribute('aria-invalid')).toBe('true');
      type('H2');
      fireEvent.click(add());
      expect(line().textContent).toBe('Pick the pin for the board TX.');
      expect(select(TX).getAttribute('aria-invalid')).toBe('true');
      expect(name().hasAttribute('aria-invalid')).toBe(false);
      pick(TX, '23');
      pick(RX, '21');
      pick(RTS, '3');
      fireEvent.click(add());
      expect(line().textContent).toBe('RTS and CTS go together: pick both or neither.');
      expect(select('Board CTS ← radio RTS').getAttribute('aria-invalid')).toBe('true');
      await settle();
      expect(writes()).toEqual([]);
      expect(onClose).not.toHaveBeenCalled();
    });
    it('a change of the draft clears the mark', async () => {
      await show();
      fireEvent.click(add());
      type('H2');
      expect(name().hasAttribute('aria-invalid')).toBe(false);
    });
  });

  describe('On a refusal that names a role', () => {
    it("stays open, shows the board's detail, marks that dropdown, and its options are read again", async () => {
      await show();
      await fill();
      board.write = () => {
        board.pins = PINS;
        return { status: 409, body: { error: 'pin_unavailable', detail: LOCK_REASON } };
      };
      fireEvent.click(add());
      await settle();
      expect(onClose).not.toHaveBeenCalled();
      expect(line().textContent).toBe(`Refused: ${LOCK_REASON}.`);
      expect(line().querySelector('[data-tone="error"]')).not.toBeNull();
      expect(select(TX).getAttribute('aria-invalid')).toBe('true');
      expect(calls('/device/pins')).toHaveLength(2);
      const taken = [...select('Reset (active low)').options].find((o) => o.value === '20');
      expect(taken?.textContent).toBe('Pin 13 · GPIO 20 — used by uart-1');
    });
  });

  describe('On another refusal, or no answer', () => {
    it('stays open and shows the text', async () => {
      await show();
      await fill();
      board.write = () => ({ status: 409, body: { error: 'no_free_port' } });
      fireEvent.click(add());
      await settle();
      expect(line().textContent).toBe('The board takes 2 wired radios. Delete one first.');
      board.write = () => 'down';
      fireEvent.click(add());
      await settle();
      expect(line().textContent).toMatch(/^No answer from the board/);
      expect(onClose).not.toHaveBeenCalled();
    });
  });

  describe('On Cancel or Escape', () => {
    it('closes and sends nothing', async () => {
      await show();
      await fill();
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(onClose).toHaveBeenCalledTimes(1);
      screen.getByRole('dialog').dispatchEvent(new Event('cancel', { cancelable: true }));
      expect(onClose).toHaveBeenCalledTimes(2);
      expect(writes()).toEqual([]);
    });
  });

  describe('On another operation running', () => {
    it('"Add radio" is disabled', async () => {
      await show();
      act(() => {
        holdOperation('Firmware install');
      });
      expect(add().disabled).toBe(true);
    });
  });

  describe('On a hostile name', () => {
    it('is sent as typed and shown as text', async () => {
      await show();
      await fill('<img src=x onerror=alert(1)>');
      fireEvent.click(add());
      await settle();
      expect(sentLabel()).toBe('<img src=x onerror=alert(1)>');
      expect(document.querySelector('img')).toBeNull();
    });
  });
});
