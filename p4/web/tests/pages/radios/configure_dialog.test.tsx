import { act, cleanup, fireEvent, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChannelInfo } from '../../../src/api/types';
import {
  C6,
  EZSP,
  JUMPER_ON,
  LOCK_REASON,
  NO_RADIO,
  OLLY,
  OLLY_IDLE,
  PINS,
  SLZB,
  SNAP,
  SNAP_HOLDER,
  SNAP_STANDBY,
  SNAP_ZIG,
  SONOFF_STANDBY,
  snap,
  WIRED,
  WIRED_FLOW,
  WIRED_LOCKED,
} from './fixtures';
import {
  board,
  calls,
  card,
  dialog,
  open,
  resultLine,
  rows,
  settle,
  setup,
  writes,
} from './harness';

beforeEach(setup);
afterEach(() => {
  act(() => cleanup());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const pressed = () =>
  within(dialog())
    .getAllByRole('radio')
    .map((r) => [r.getAttribute('data-mode'), r.getAttribute('aria-checked')]);
const saveButton = () =>
  within(dialog()).getByRole('button', { name: /^(Save|Move Thread here)$/ }) as HTMLButtonElement;
const field = (label: string) =>
  within(dialog()).queryByLabelText(label) as HTMLInputElement | null;

async function openRow(i: number, s = SNAP, st = board.status) {
  await open(s, st);
  fireEvent.click(rows()[i] as HTMLElement);
}

describe('ConfigureDialog', () => {
  describe('On open', () => {
    it('shows four mode cards in a radio group with the stored mode checked', async () => {
      await openRow(1);
      expect(within(dialog()).getByRole('radiogroup', { name: 'Mode' })).toBeTruthy();
      expect(pressed()).toEqual([
        ['off', 'false'],
        ['otbr', 'false'],
        ['rcp-proxy', 'true'],
        ['ziggurat', 'false'],
      ]);
    });

    it('the subtitle names the id and the firmware', async () => {
      await openRow(0);
      expect(dialog().textContent).toContain('builtin-c6 · spinel 1.4.0 · esp32c6');
    });
  });

  describe('On the cards', () => {
    it('ziggurat is disabled without the list and enabled when listed', async () => {
      await openRow(1);
      expect(card(/^Zigbee/).disabled).toBe(true);
      expect(card(/^Zigbee/).textContent).toContain('Not in this build');
      act(() => cleanup());
      await openRow(1, SNAP_ZIG);
      expect(card(/^Zigbee/).disabled).toBe(false);
    });

    it('a mode the firmware cannot take is disabled with the reason', async () => {
      await openRow(3);
      expect(card(/^Thread border router/).disabled).toBe(true);
      expect(card(/^Thread border router/).textContent).toContain(
        'Needs an OpenThread RCP; this stick runs EZSP.',
      );
      expect(pressed()[0]).toEqual(['off', 'true']);
    });

    it('an unplugged stick takes no other mode, explains and offers Forget', async () => {
      await openRow(2);
      expect(card(/^Off/).disabled).toBe(true);
      expect(card(/^Off/).textContent).toContain('Plug it in to change the mode.');
      expect(card(/^RCP proxy/).disabled).toBe(false);
      expect(dialog().textContent).toContain(
        'Unplugged. Changes are stored and apply when it is plugged in again',
      );
      expect(within(dialog()).getByRole('button', { name: 'Forget this radio' })).toBeTruthy();
    });

    it('a plugged-in radio has no Forget and no unplugged note', async () => {
      await openRow(0);
      expect(within(dialog()).queryByRole('button', { name: 'Forget this radio' })).toBeNull();
      expect(dialog().textContent).not.toContain('Unplugged.');
    });
  });

  describe('On picking otbr on a radio that does not run Thread while Thread runs elsewhere', () => {
    it('Save reads "Move Thread here" and the otbr note shows the move text', async () => {
      await openRow(1);
      expect(saveButton().textContent).toBe('Save');
      fireEvent.click(card(/^Thread border router/));
      expect(saveButton().textContent).toBe('Move Thread here');
      const note = screen.getByTestId('otbr-note').textContent ?? '';
      expect(note).toContain('Saving moves Thread from ESP32-C6 (built-in) to this radio.');
      expect(note).toContain('stays on this radio in fault');
      expect(note).not.toContain('goes back');
    });

    it('the radio that runs Thread keeps Save and no otbr note', async () => {
      await openRow(0);
      expect(saveButton().textContent).toBe('Save');
      expect(screen.queryByTestId('otbr-note')).toBeNull();
    });

    it("the board's otbr_channel wins over stored modes", async () => {
      await openRow(2, snap([EZSP, C6, OLLY]));
      fireEvent.click(card(/^Thread border router/));
      expect(screen.getByTestId('otbr-note').textContent).toContain('from ESP32-C6 (built-in)');
      expect(screen.getByTestId('otbr-note').textContent).not.toContain('Sonoff');
    });

    it('stored modes are the fallback when no radio runs Thread', async () => {
      await openRow(2, snap([EZSP, { ...C6, mode: 'off', stored_mode: 'off' }, OLLY]), NO_RADIO);
      fireEvent.click(card(/^Thread border router/));
      expect(screen.getByTestId('otbr-note').textContent).toContain('from Sonoff ZBDongle-E');
    });
  });

  describe('On picking Zigbee', () => {
    it('shows the reboot note; a mode that does not touch Zigbee hides it', async () => {
      await openRow(1, SNAP_ZIG);
      fireEvent.click(card(/^Zigbee/));
      expect(screen.getByTestId('zigbee-note').textContent).toBe(
        'Saving reboots the board. Thread restarts with it: its devices lose the border router for about 20 s.',
      );
      fireEvent.click(card(/^Off/));
      expect(screen.queryByTestId('zigbee-note')).toBeNull();
    });

    it("otbr on Zigbee's radio puts the reboot text in the otbr note", async () => {
      const zig = { ...OLLY, mode: 'ziggurat', stored_mode: 'ziggurat' } as ChannelInfo;
      await openRow(
        1,
        snap([C6, zig], { available_modes: ['off', 'otbr', 'rcp-proxy', 'ziggurat'] }),
      );
      fireEvent.click(card(/^Thread border router/));
      expect(screen.getByTestId('otbr-note').textContent).toMatch(
        /^Saving reboots the board and moves Thread from ESP32-C6 \(built-in\)/,
      );
      expect(screen.queryByTestId('zigbee-note')).toBeNull();
    });
  });

  describe('On a standby dongle', () => {
    it('the Off card is checked initially; picking its stored mode is a change', async () => {
      await openRow(2, SNAP_STANDBY);
      expect(pressed()[0]).toEqual(['off', 'true']);
      fireEvent.click(card(/^Thread border router/));
      fireEvent.click(saveButton());
      await settle();
      expect(writes()).toEqual([['PUT', '/device/channels/usb-10c4-ea60-0002', { mode: 'otbr' }]]);
    });

    it('a pick that closes the open dongle says so', async () => {
      await openRow(2, SNAP_STANDBY);
      fireEvent.click(card(/^RCP proxy/));
      expect(screen.getByTestId('close-note').textContent).toBe(
        'Saving closes OllyZig CC2652P; it goes off.',
      );
      fireEvent.click(card(/^Off/));
      expect(screen.queryByTestId('close-note')).toBeNull();
    });

    it('otbr with unknown firmware is disabled with how to detect it', async () => {
      await openRow(
        2,
        snap(
          SNAP_STANDBY.channels.map((c) =>
            c.id === SONOFF_STANDBY.id ? { ...c, firmware: null } : c,
          ),
          {
            available_modes: SNAP_STANDBY.available_modes,
            usb_open_max: 1,
          },
        ),
      );
      expect(card(/^Thread border router/).disabled).toBe(true);
      expect(card(/^Thread border router/).textContent).toContain(
        'Detect it first: set rcp-proxy, then otbr.',
      );
    });
  });

  describe('On an unplugged radio holding Thread', () => {
    it('picking rcp-proxy names it', async () => {
      await openRow(1, SNAP_HOLDER);
      fireEvent.click(card(/^RCP proxy/));
      expect(screen.getByTestId('close-note').textContent).toContain(
        'SLZB-06 stops holding Thread',
      );
      void OLLY_IDLE;
    });
  });

  describe('On the RCP proxy panel', () => {
    it('is prefilled from the stored settings', async () => {
      await openRow(1);
      expect(field('Remote port')?.value).toBe('9999');
      expect(field('Host')?.value).toBe('host.local');
      const on = (group: string) =>
        within(within(dialog()).getByRole('group', { name: group }))
          .getAllByRole('button')
          .filter((b) => b.getAttribute('aria-pressed') === 'true')
          .map((b) => b.textContent);
      expect(on('Direction')).toEqual(['Connect']);
      expect(on('Network adapter')).toEqual(['UDP']);
      expect(on('Framing')).toEqual(['Raw (testing)']);
    });

    it('Connect shows the host field; Listen hides it and names the local port', async () => {
      await openRow(1);
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Listen' }));
      expect(field('Host')).toBeNull();
      expect(field('Local port')).not.toBeNull();
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Connect' }));
      expect(field('Host')).not.toBeNull();
    });

    it('UDP shows the framing; TCP hides it', async () => {
      await openRow(1);
      fireEvent.click(within(dialog()).getByRole('button', { name: 'TCP' }));
      expect(within(dialog()).queryByRole('group', { name: 'Framing' })).toBeNull();
      expect(dialog().textContent).toContain(
        'The board dials out and retries every 1 to 30 s while the host is away.',
      );
    });

    it('follows the picked mode', async () => {
      await openRow(1);
      expect(within(dialog()).queryByRole('group', { name: 'Direction' })).not.toBeNull();
      fireEvent.click(card(/^Off/));
      expect(within(dialog()).queryByRole('group', { name: 'Direction' })).toBeNull();
    });

    it('a changed port alone sends only that', async () => {
      await openRow(1);
      fireEvent.input(field('Remote port') as HTMLInputElement, { target: { value: '7000' } });
      fireEvent.click(saveButton());
      await settle();
      expect(writes()).toEqual([
        ['PUT', '/device/channels/usb-10c4-ea60-abc123', { rcp_proxy: { port: 7000 } }],
      ]);
    });
  });

  describe('On the serial line', () => {
    it('is for USB sticks only', async () => {
      await openRow(0);
      expect(field('Baud')).toBeNull();
      act(() => cleanup());
      await openRow(1);
      expect((field('Baud') as unknown as HTMLSelectElement).value).toBe('115200');
      expect(field('Hardware flow control')?.checked).toBe(true);
    });

    it('lists the current baud when it is not a standard one', async () => {
      await openRow(1, snap([C6, { ...OLLY, line: { baud: 500000, flow_control: false } }]));
      const options = [...(field('Baud') as unknown as HTMLSelectElement).options].map(
        (o) => o.value,
      );
      expect(options).toEqual(['115200', '230400', '460800', '921600', '500000']);
    });

    it('flow control is greyed where the bridge has none', async () => {
      await openRow(
        1,
        snap([
          C6,
          { ...OLLY, caps: { firmware_update: false, hw_reset: false, flow_control: false } },
        ]),
      );
      expect(field('Hardware flow control')?.disabled).toBe(true);
      expect(field('Hardware flow control')?.checked).toBe(false);
      expect(dialog().textContent).toContain('Not supported by this USB bridge.');
    });

    it('baud and flow are sent with the line settings', async () => {
      await openRow(1);
      fireEvent.change(field('Baud') as unknown as HTMLSelectElement, {
        target: { value: '230400' },
      });
      fireEvent.click(field('Hardware flow control') as HTMLInputElement);
      fireEvent.click(saveButton());
      await settle();
      expect(writes()).toEqual([
        ['PUT', '/device/channels/usb-10c4-ea60-abc123', { baud: 230400, flow_control: false }],
      ]);
    });
  });

  describe('On Cancel', () => {
    it('closes without a request', async () => {
      await openRow(1);
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(writes()).toEqual([]);
      void SLZB;
    });
  });
  describe('A wired radio', () => {
    const TX = 'Board TX → radio RX';
    const RTS = 'Board RTS → radio CTS';
    const CTS = 'Board CTS ← radio RTS';
    const PUT = '/device/channels/uart-1';
    const dlg = (name = 'ESP32-H2 RCP') => screen.getByRole('dialog', { name });
    const inDlg = () => within(dlg());
    const sel = (label: string) => inDlg().getByLabelText(label) as HTMLSelectElement;
    const pickPin = (label: string, value: string) =>
      fireEvent.change(sel(label), { target: { value } });
    const nameField = () => inDlg().getByLabelText('Name') as HTMLInputElement;
    const flow = () => inDlg().getByLabelText('Hardware flow control') as HTMLInputElement;
    const del = () =>
      inDlg().queryByRole('button', { name: 'Delete this radio' }) as HTMLButtonElement | null;
    const saveIt = () => fireEvent.click(inDlg().getByRole('button', { name: 'Save' }));
    const message = () => inDlg().getByTestId('dialog-message');
    const running: ChannelInfo = {
      ...WIRED,
      mode: 'rcp-proxy',
      stored_mode: 'rcp-proxy',
      state: 'running',
    };
    const wiredSnap = (ch: ChannelInfo) =>
      snap([C6, ch, OLLY], {
        available_modes: ['off', 'otbr', 'rcp-proxy', 'ziggurat'],
        uart_max: 2,
      });

    async function openWired(ch: ChannelInfo = WIRED) {
      board.pins = PINS;
      board.write = () => ({ status: 200, body: ch });
      await open(wiredSnap(ch));
      fireEvent.click(rows()[1] as HTMLElement);
      await settle();
    }

    describe('On open', () => {
      it('reads /device/pins once more than the page did', async () => {
        await openWired();
        expect(calls('/device/pins')).toHaveLength(2);
        await settle(10000);
        expect(calls('/device/pins')).toHaveLength(2);
      });
      it('shows the Name field, the Wiring panel with the stored pins picked, and the Serial line panel', async () => {
        await openWired();
        expect(nameField().value).toBe('ESP32-H2 RCP');
        expect(inDlg().getByRole('heading', { name: 'Wiring' })).toBeTruthy();
        expect(sel(TX).value).toBe('23');
        expect(sel('Board RX ← radio TX').value).toBe('21');
        expect(sel('Reset (active low)').value).toBe('20');
        expect(sel(RTS).value).toBe('');
        expect(inDlg().getByRole('heading', { name: 'Serial line' })).toBeTruthy();
        const bauds = [...(inDlg().getByLabelText('Baud') as HTMLSelectElement).options].map(
          (o) => o.value,
        );
        expect(bauds).toEqual([
          '38400',
          '57600',
          '115200',
          '230400',
          '460800',
          '921600',
          '1000000',
          '2000000',
        ]);
        expect((inDlg().getByLabelText('Baud') as HTMLSelectElement).value).toBe('460800');
        expect(dlg().textContent).toContain(
          'After a wiring fix with the same pins, the board checks the radio again at its next restart.',
        );
      });
    });

    describe('On the stored mode Off', () => {
      it('the pin dropdowns are enabled; "Delete this radio" is enabled', async () => {
        await openWired();
        expect(sel(TX).disabled).toBe(false);
        expect(del()?.disabled).toBe(false);
        expect(dlg().textContent).not.toContain('Set the mode to Off');
      });
    });

    describe('On another stored mode', () => {
      it('the dropdowns are disabled, the panel says to set the mode to Off first', async () => {
        await openWired(running);
        expect(sel(TX).disabled).toBe(true);
        expect(sel(RTS).disabled).toBe(true);
        expect(dlg().textContent).toContain('Set the mode to Off and save to change the wiring.');
      });
      it('"Delete this radio" is disabled with its hint', async () => {
        await openWired(running);
        expect(del()?.disabled).toBe(true);
        expect(inDlg().getByText('Set the mode to Off first.')).toBeTruthy();
      });
    });

    describe('On a new name and Save', () => {
      it('PUTs {label} and closes', async () => {
        await openWired();
        fireEvent.input(nameField(), { target: { value: ' Hall radio ' } });
        saveIt();
        await settle();
        expect(writes()).toEqual([['PUT', PUT, { label: 'Hall radio' }]]);
        expect(screen.queryByRole('dialog')).toBeNull();
      });
    });

    describe('On new pins and Save', () => {
      it('PUTs {pins}; the page line says the radio was saved', async () => {
        await openWired();
        pickPin(TX, '3');
        saveIt();
        await settle();
        expect(writes()).toEqual([
          ['PUT', PUT, { pins: { tx: 3, rx: 21, rts: null, cts: null, reset: 20 } }],
        ]);
        expect(resultLine().textContent).toBe('Saved ESP32-H2 RCP.');
        expect(calls('/device/pins')).toHaveLength(3);
      });
    });

    describe('On new pins and a mode picked', () => {
      it('PUTs the pins first and the mode alone after them', async () => {
        await openWired();
        pickPin(TX, '3');
        fireEvent.click(card(/^RCP proxy/));
        saveIt();
        await settle();
        expect(writes()).toEqual([
          ['PUT', PUT, { pins: { tx: 3, rx: 21, rts: null, cts: null, reset: 20 } }],
          ['PUT', PUT, { mode: 'rcp-proxy' }],
        ]);
      });
    });

    describe('On RTS and CTS picked', () => {
      it('"Hardware flow control" becomes available', async () => {
        await openWired();
        expect(flow().disabled).toBe(true);
        expect(dlg().textContent).toContain('Needs RTS and CTS wired.');
        pickPin(RTS, '3');
        expect(flow().disabled).toBe(true);
        pickPin(CTS, '2');
        expect(flow().disabled).toBe(false);
        fireEvent.click(flow());
        saveIt();
        await settle();
        expect(writes()).toEqual([
          ['PUT', PUT, { pins: { tx: 23, rx: 21, rts: 3, cts: 2, reset: 20 }, flow_control: true }],
        ]);
      });
    });

    describe('On RTS or CTS removed while flow control is ticked', () => {
      it('the tick is cleared, and Save sends flow control off in the request that holds the pins', async () => {
        await openWired(WIRED_FLOW);
        expect(flow().checked).toBe(true);
        pickPin(CTS, '');
        expect(flow().checked).toBe(false);
        expect(flow().disabled).toBe(true);
        pickPin(RTS, '');
        saveIt();
        await settle();
        expect(writes()).toEqual([
          [
            'PUT',
            PUT,
            { pins: { tx: 23, rx: 21, rts: null, cts: null, reset: 20 }, flow_control: false },
          ],
        ]);
      });
    });

    describe('On the radio unavailable for a moment (a rewire closes it)', () => {
      it('shows no "Unplugged" warning and no "Forget this radio"', async () => {
        await openWired({ ...WIRED, mode: 'unavailable' });
        expect(dlg().textContent).not.toContain('Unplugged');
        expect(inDlg().queryByRole('button', { name: 'Forget this radio' })).toBeNull();
        expect(del()).not.toBeNull();
      });
    });

    describe('On a wiring problem at Save', () => {
      it('shows it, marks the field, sends nothing', async () => {
        await openWired();
        fireEvent.input(nameField(), { target: { value: '  ' } });
        saveIt();
        await settle();
        expect(message().textContent).toBe('Give the radio a name.');
        expect(nameField().getAttribute('aria-invalid')).toBe('true');
        fireEvent.input(nameField(), { target: { value: 'H2' } });
        expect(nameField().hasAttribute('aria-invalid')).toBe(false);
        pickPin(RTS, '3');
        saveIt();
        await settle();
        expect(message().textContent).toBe('RTS and CTS go together: pick both or neither.');
        expect(sel(CTS).getAttribute('aria-invalid')).toBe('true');
        expect(writes()).toEqual([]);
      });
    });

    describe('On a refused rewire (409 pin_taken, pin_unavailable, in_use, busy)', () => {
      it("stays open, shows the board's text, marks the role it names", async () => {
        await openWired();
        board.write = () => ({
          status: 409,
          body: { error: 'pin_taken', detail: 'pins.tx: GPIO 3 is used by uart-2' },
        });
        pickPin(TX, '3');
        saveIt();
        await settle();
        expect(message().textContent).toBe('Refused: pins.tx: GPIO 3 is used by uart-2.');
        expect(sel(TX).getAttribute('aria-invalid')).toBe('true');
        board.write = () => ({
          status: 409,
          body: {
            error: 'in_use',
            detail: 'pins change only while the mode is off: set it off first',
          },
        });
        saveIt();
        await settle();
        expect(message().textContent).toBe(
          'Refused: pins change only while the mode is off: set it off first.',
        );
        expect(sel(TX).hasAttribute('aria-invalid')).toBe(false);
        board.write = () => ({ status: 409, body: { error: 'busy', detail: 'a move runs' } });
        saveIt();
        await settle();
        expect(message().textContent).toBe(
          'The board is busy: a move runs. Try again in a moment.',
        );
        expect(dlg()).toBeTruthy();
      });
    });

    describe('On a rewire accepted and the mode refused', () => {
      it('says what was saved and what was refused', async () => {
        await openWired();
        board.write = (_m, _p, body) =>
          (body as { mode?: string }).mode
            ? { status: 409, body: { error: 'incompatible' } }
            : { status: 200, body: WIRED };
        pickPin(TX, '3');
        fireEvent.click(card(/^Zigbee/));
        saveIt();
        await settle();
        expect(message().textContent).toBe(
          "The settings were saved, but the mode change failed: The radio's firmware does not fit this mode.",
        );
        expect(writes()).toHaveLength(2);
      });
      it('a second Save sends only what is still open: no request repeats', async () => {
        const rewired = {
          ...WIRED,
          uart: {
            port: 2,
            pins: { tx: 3, rx: 21, rts: null, cts: null, reset: 20 },
            locked: false,
          },
        };
        await openWired();
        board.write = (_m, _p, body) => {
          if ((body as { mode?: string }).mode)
            return { status: 409, body: { error: 'busy', detail: 'not open' } };
          board.snap = wiredSnap(rewired);
          return { status: 200, body: rewired };
        };
        pickPin(TX, '3');
        fireEvent.click(card(/^RCP proxy/));
        saveIt();
        await settle();
        expect(writes()).toHaveLength(2);
        board.write = () => ({ status: 200, body: rewired });
        saveIt();
        await settle();
        expect(writes().slice(2)).toEqual([['PUT', PUT, { mode: 'rcp-proxy' }]]);
      });
    });

    describe('On the pin table failing to load', () => {
      it('says so in the Wiring panel and keeps the earlier table', async () => {
        board.pins = PINS;
        board.write = () => ({ status: 200, body: WIRED });
        await open(wiredSnap(WIRED));
        board.pins = null;
        fireEvent.click(rows()[1] as HTMLElement);
        await settle();
        expect(dlg().textContent).toContain(
          "The board's pins could not be read: Request failed (HTTP 404): not_found",
        );
        expect(sel(TX).value).toBe('23');
      });
      it('with no table at all it says so instead of "Reading…"', async () => {
        board.pins = null;
        await open(wiredSnap(WIRED));
        fireEvent.click(rows()[1] as HTMLElement);
        await settle();
        expect(dlg().textContent).toContain("The board's pins could not be read:");
        expect(dlg().textContent).not.toContain("Reading the board's pins");
      });
    });

    describe('On "Delete this radio" and its confirm', () => {
      it('DELETEs the channel and closes; the page line says it was deleted', async () => {
        await openWired();
        board.write = () => {
          board.snap = snap([C6, OLLY], { uart_max: 2 });
          return { status: 204 };
        };
        fireEvent.click(del() as HTMLElement);
        const ask = screen.getByRole('dialog', { name: 'Delete ESP32-H2 RCP' });
        expect(ask.textContent).toContain(
          'Delete ESP32-H2 RCP? Its wiring and settings are deleted.',
        );
        fireEvent.click(within(ask).getByRole('button', { name: 'Delete' }));
        await settle();
        expect(writes()).toEqual([['DELETE', PUT, null]]);
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(resultLine().textContent).toBe('Deleted ESP32-H2 RCP.');
      });
    });

    describe('On Cancel in the confirm', () => {
      it('sends nothing', async () => {
        await openWired();
        fireEvent.click(del() as HTMLElement);
        const ask = screen.getByRole('dialog', { name: 'Delete ESP32-H2 RCP' });
        fireEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
        await settle();
        expect(writes()).toEqual([]);
        expect(screen.queryByRole('dialog', { name: 'Delete ESP32-H2 RCP' })).toBeNull();
        expect(dlg()).toBeTruthy();
      });
    });

    describe('On a refused delete', () => {
      it('stays open and shows the text', async () => {
        await openWired();
        board.write = () => ({ status: 409, body: { error: 'in_use' } });
        fireEvent.click(del() as HTMLElement);
        fireEvent.click(
          within(screen.getByRole('dialog', { name: 'Delete ESP32-H2 RCP' })).getByRole('button', {
            name: 'Delete',
          }),
        );
        await settle();
        expect(message().textContent).toBe('Set its mode to Off first.');
      });
    });

    describe('On a locked radio', () => {
      it('shows the reason and how to unlock it', async () => {
        await openWired(WIRED_LOCKED);
        const warning = inDlg().getByTestId('locked-note');
        expect(warning.textContent).toContain(LOCK_REASON);
        expect(warning.textContent).toContain(
          "Rewire it onto other pins, or turn the maintenance jumper off in the built-in radio's settings and restart.",
        );
      });
      it('only Off can be picked; the name, the wiring and Delete work', async () => {
        await openWired(WIRED_LOCKED);
        expect(card(/^Off/).disabled).toBe(false);
        for (const m of [/^Thread border router/, /^RCP proxy/, /^Zigbee/]) {
          expect(card(m).disabled).toBe(true);
          expect(card(m).textContent).toContain('Locked: it uses a pin of the maintenance jumper.');
        }
        expect(sel(TX).value).toBe('4');
        expect(sel(TX).disabled).toBe(false);
        expect(del()?.disabled).toBe(false);
        fireEvent.input(nameField(), { target: { value: 'Freed' } });
        pickPin(TX, '23');
        saveIt();
        await settle();
        expect(writes()).toEqual([
          [
            'PUT',
            PUT,
            { label: 'Freed', pins: { tx: 23, rx: 21, rts: null, cts: null, reset: 20 } },
          ],
        ]);
      });
    });

    describe('On the radio leaving the list while the dialog is open', () => {
      it('the dialog closes', async () => {
        await openWired();
        board.snap = snap([C6, OLLY], { uart_max: 2 });
        await settle(5000);
        expect(screen.queryByRole('dialog')).toBeNull();
      });
    });

    describe('On hostile text from the board', () => {
      it('renders the name and the reason as text', async () => {
        const evil = {
          ...WIRED_LOCKED,
          label: '<b>bold</b>',
          error: '<img src=x>',
          channel_reason: '<img src=x>',
        };
        await open(wiredSnap(evil));
        fireEvent.click(rows()[1] as HTMLElement);
        await settle();
        const d = screen.getByRole('dialog', { name: '<b>bold</b>' });
        expect(d.querySelector('b, img')).toBeNull();
        expect(d.textContent).toContain('<img src=x>');
      });
    });
  });

  describe('The built-in radio, a USB dongle', () => {
    describe('On open', () => {
      it('shows no Name field, no Wiring panel and no Delete button, and does not read /device/pins', async () => {
        await openRow(0);
        await settle();
        for (const i of [0, 1]) {
          if (i === 1) {
            act(() => cleanup());
            await openRow(1);
            await settle();
          }
          expect(field('Name')).toBeNull();
          expect(within(dialog()).queryByRole('heading', { name: 'Wiring' })).toBeNull();
          expect(within(dialog()).queryByRole('button', { name: 'Delete this radio' })).toBeNull();
        }
        expect(calls('/device/pins')).toHaveLength(0);
      });
    });
  });
  describe('The maintenance jumper panel', () => {
    const panel = () => screen.queryByRole('heading', { name: 'Maintenance jumper' });
    describe('On the built-in radio', () => {
      it('holds the jumper panel', async () => {
        await openRow(0, SNAP, JUMPER_ON);
        expect(panel()).not.toBeNull();
        expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true');
      });
      it('on firmware without the setting it holds none', async () => {
        await openRow(0);
        expect(panel()).toBeNull();
      });
    });
    describe('On a USB dongle or a wired radio', () => {
      it('holds no jumper panel', async () => {
        await openRow(1, SNAP, JUMPER_ON);
        expect(panel()).toBeNull();
        act(() => cleanup());
        board.pins = PINS;
        await openRow(1, snap([C6, WIRED], { uart_max: 2 }), JUMPER_ON);
        expect(panel()).toBeNull();
      });
    });
  });
});
