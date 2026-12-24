import { act, cleanup, fireEvent, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hrefFor } from '../../../src/shell/nav';
import { locked } from '../../../src/state/lock';
import { holdOperation, operation } from '../../../src/state/operation';
import {
  C6,
  EZSP,
  LOCK_REASON,
  NO_RADIO,
  OLLY,
  PINS,
  PINS_FREE,
  PINS_UNMAPPED,
  RUNNING,
  SLZB,
  SNAP,
  SNAP_UART,
  SNAP_WIRED,
  snap,
  WIRED,
  WIRED_CHECKING,
  WIRED_LOCKED,
} from './fixtures';
import {
  board,
  calls,
  card,
  dialog,
  dialogLine,
  open,
  resultLine,
  rows,
  settle,
  setup,
  table,
  writes,
} from './harness';

beforeEach(setup);
afterEach(() => {
  locked.value = false;
  act(() => cleanup());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const save = (name = 'Save') => fireEvent.click(within(dialog()).getByRole('button', { name }));

describe('RadiosPage', () => {
  describe('On load', () => {
    it('reads /device/channels then /device/usb at once and every 5 s; no own /device/status poll', async () => {
      await open();
      expect(fetchOrder()).toEqual(['/device/channels', '/device/usb']);
      await settle(5000);
      expect(calls('/device/channels')).toHaveLength(2);
      expect(calls('/device/usb')).toHaveLength(2);
      expect(calls('/device/status')).toHaveLength(0);
    });

    it('lists one row per radio in list order; unplugged rows are greyed', async () => {
      await open();
      expect(rows().map((r) => r.querySelector('th')?.textContent)).toEqual([
        'ESP32-C6 (built-in)builtin-c6',
        'OllyZig CC2652Pusb-10c4-ea60-abc123',
        'SLZB-06usb-10c4-ea60-a4c13861',
        'Sonoff ZBDongle-Eusb-10c4-ea60-0001',
      ]);
      expect(rows().map((r) => r.getAttribute('data-gone'))).toEqual([null, null, 'true', null]);
    });

    it('shows mode, firmware, state and activity of each row', async () => {
      await open();
      const [c6, olly, slzb, ezsp] = rows().map((r) => r.textContent ?? '');
      expect(c6).toContain('Thread border router');
      expect(c6).toContain('spinel 1.4.0');
      expect(c6).toContain('esp32c6');
      expect(c6).toContain('Running');
      expect(c6).toContain('10 frames in · 1 drops');
      expect(olly).toContain('RCP proxy');
      expect(olly).toContain('192.168.1.20:9999');
      expect(slzb).toContain('RCP proxy (when back)');
      expect(slzb).toContain('Unplugged');
      expect(ezsp).toContain('Off, stored: Thread border router');
      expect(ezsp).toContain('detected ezsp');
    });

    it('the header chip names the radio Thread runs on', async () => {
      await open();
      expect(screen.getByTestId('radios-chip').textContent).toBe(
        'Thread runs on: ESP32-C6 (built-in)',
      );
    });

    it('the header chip says when no radio runs Thread, and warns for an unplugged one', async () => {
      await open(SNAP, NO_RADIO);
      expect(screen.getByTestId('radios-chip').textContent).toBe('No radio in Thread mode');
      act(() => cleanup());
      await open(SNAP, { ...NO_RADIO, otbr_channel: OLLY.id, fault_reason: 'radio unplugged' });
      expect(screen.getByTestId('radios-chip').textContent).toBe(
        'Thread on OllyZig CC2652P: radio unplugged',
      );
    });
  });

  describe('On a channel starting', () => {
    it('the next poll comes after 2 s, and back to 5 s once nothing starts', async () => {
      await open(snap([C6, { ...OLLY, state: 'starting' }]));
      await settle(2000);
      expect(calls('/device/channels')).toHaveLength(2);
      board.snap = SNAP;
      await settle(2000);
      expect(calls('/device/channels')).toHaveLength(3);
      await settle(3000);
      expect(calls('/device/channels')).toHaveLength(3);
    });
  });

  describe('On a channels read failure', () => {
    it('says so and keeps the last rows', async () => {
      await open();
      board.channelsFail = true;
      await settle(5000);
      expect(screen.getByText(/The radio list could not be read: Not available now/)).toBeTruthy();
      expect(rows()).toHaveLength(4);
    });
  });

  describe('On a row or Configure click', () => {
    it('opens the dialog for that radio', async () => {
      await open();
      fireEvent.click(rows()[1] as HTMLElement);
      expect(within(dialog()).getByRole('heading', { name: 'OllyZig CC2652P' })).toBeTruthy();
      expect(dialog().textContent).toContain('usb-10c4-ea60-abc123');
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
      fireEvent.click(within(rows()[0] as HTMLElement).getByRole('button', { name: 'Configure' }));
      expect(within(dialog()).getByRole('heading', { name: 'ESP32-C6 (built-in)' })).toBeTruthy();
    });
  });

  describe('On the opened radio disappearing from a later snapshot', () => {
    it('the dialog closes', async () => {
      await open();
      fireEvent.click(rows()[1] as HTMLElement);
      board.snap = snap([C6, SLZB, EZSP]);
      await settle(5000);
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  describe('On Save with no change', () => {
    it('closes the dialog; nothing is sent', async () => {
      await open();
      fireEvent.click(rows()[1] as HTMLElement);
      save();
      await settle();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(writes()).toEqual([]);
    });
  });

  describe('On Save answered 200 without reboot', () => {
    it('says Saved and reads the list again', async () => {
      await open();
      fireEvent.click(rows()[1] as HTMLElement);
      fireEvent.click(card(/^Off/));
      const before = calls('/device/channels').length;
      save();
      await settle();
      expect(writes()).toEqual([['PUT', '/device/channels/usb-10c4-ea60-abc123', { mode: 'off' }]]);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(resultLine().textContent).toBe('Saved OllyZig CC2652P.');
      expect(calls('/device/channels').length).toBeGreaterThan(before);
    });
  });

  describe('On Save answered 202', () => {
    it('a move says so, tracks it and reports Thread runs there', async () => {
      board.write = () => ({ status: 202, body: { moving: true, moved_from: 'builtin-c6' } });
      await open();
      fireEvent.click(rows()[1] as HTMLElement);
      fireEvent.click(card(/^Thread border router/));
      save('Move Thread here');
      await settle();
      expect(writes().map((w) => w[2])).toEqual([{ mode: 'off' }, { mode: 'otbr' }]);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(resultLine().textContent).toBe(
        'Moving Thread from ESP32-C6 (built-in) to OllyZig CC2652P: Thread devices lose the border router for a few seconds.',
      );
      board.snap = snap([
        { ...C6, mode: 'off', stored_mode: 'off' },
        { ...OLLY, mode: 'otbr', stored_mode: 'otbr' },
      ]);
      board.status = { ...RUNNING, otbr_channel: OLLY.id };
      await settle(5000);
      expect(resultLine().textContent).toBe('Thread now runs on OllyZig CC2652P.');
    });

    it('a start with no Thread radio says Thread starts', async () => {
      board.write = () => ({ status: 202, body: { moving: true, moved_from: null } });
      const none = snap([{ ...C6, mode: 'off', stored_mode: 'off' }, OLLY]);
      await open(none, NO_RADIO);
      fireEvent.click(rows()[1] as HTMLElement);
      fireEvent.click(card(/^Thread border router/));
      save();
      await settle();
      expect(resultLine().textContent).toBe('Starting Thread on OllyZig CC2652P.');
    });

    it('a stop says Thread stops, then that it stopped', async () => {
      board.write = () => ({ status: 202, body: { moving: true, moved_from: 'builtin-c6' } });
      await open();
      fireEvent.click(rows()[0] as HTMLElement);
      fireEvent.click(card(/^Off/));
      save();
      await settle();
      expect(resultLine().textContent).toBe(
        'Stopping Thread on ESP32-C6 (built-in): its sessions end first, then the radio changes mode.',
      );
      board.snap = snap([{ ...C6, mode: 'off', stored_mode: 'off' }, OLLY, SLZB, EZSP]);
      await settle(5000);
      expect(resultLine().textContent).toBe('Thread stopped on ESP32-C6 (built-in).');
    });

    it('the accepted move names the board radio without moved_from', async () => {
      board.write = () => ({ status: 202, body: { moving: true } });
      await open();
      fireEvent.click(rows()[1] as HTMLElement);
      fireEvent.click(card(/^Thread border router/));
      save('Move Thread here');
      await settle();
      expect(resultLine().textContent).toContain('from ESP32-C6 (built-in)');
    });
  });

  describe('On any reply with reboot:true', () => {
    it('says the board reboots, holds the lock through the wait and refreshes when back', async () => {
      let probes = 0;
      board.diag = () => {
        probes += 1;
        return probes === 2 ? 'down' : { status: 200, body: { uptime_s: probes === 1 ? 101 : 3 } };
      };
      board.write = (_m, _p, body) =>
        (body as { baud?: number }).baud
          ? { status: 200, body: { ...OLLY, reboot: true } }
          : { status: 200, body: OLLY };
      await open();
      fireEvent.click(rows()[1] as HTMLElement);
      fireEvent.change(within(dialog()).getByLabelText('Baud'), { target: { value: '230400' } });
      fireEvent.click(card(/^Off/));
      save();
      await settle();
      expect(resultLine().textContent).toBe(
        'Saved. The board is rebooting to apply the change; this page updates when it is back.',
      );
      expect(operation.value).not.toBeNull();
      await settle(20000);
      expect(resultLine().textContent).toBe('Back');
      expect(operation.value).toBeNull();
      expect(calls('/device/status').length).toBeGreaterThan(0);
    });
  });

  describe('On a refused Save', () => {
    it('the dialog stays open with the reason', async () => {
      board.write = () => ({ status: 409, body: { error: 'mode_taken' } });
      await open();
      fireEvent.click(rows()[1] as HTMLElement);
      fireEvent.click(card(/^Off/));
      save();
      await settle();
      expect(dialogLine().textContent).toBe('Another radio already runs this mode.');
      expect(screen.getByRole('dialog')).toBeTruthy();
    });

    it('a failed first PUT stops before the next', async () => {
      board.write = () => ({ status: 409, body: { error: 'busy', detail: 'a move runs' } });
      await open();
      fireEvent.click(rows()[1] as HTMLElement);
      fireEvent.click(card(/^Thread border router/));
      save('Move Thread here');
      await settle();
      expect(writes()).toHaveLength(1);
      expect(dialogLine().textContent).toContain('a move runs');
    });

    it('a mode refused after the settings says both and reads the list again', async () => {
      let n = 0;
      board.write = () =>
        ++n === 1 ? { status: 200, body: OLLY } : { status: 409, body: { error: 'mode_taken' } };
      await open();
      fireEvent.click(rows()[1] as HTMLElement);
      fireEvent.change(within(dialog()).getByLabelText('Baud'), { target: { value: '230400' } });
      fireEvent.click(card(/^Off/));
      const before = calls('/device/channels').length;
      save();
      await settle();
      expect(dialogLine().textContent).toBe(
        'The settings were saved, but the mode change failed: Another radio already runs this mode.',
      );
      expect(calls('/device/channels').length).toBeGreaterThan(before);
    });

    it('a lost connection on the second PUT is reported', async () => {
      let n = 0;
      board.write = () => (++n === 1 ? { status: 200, body: OLLY } : 'down');
      await open();
      fireEvent.click(rows()[1] as HTMLElement);
      fireEvent.change(within(dialog()).getByLabelText('Baud'), { target: { value: '230400' } });
      fireEvent.click(card(/^Off/));
      save();
      await settle();
      expect(dialogLine().textContent).toContain('The settings were saved');
      expect(dialogLine().textContent).toContain('No answer from the board');
    });
  });

  describe('On bad values typed', () => {
    it('refuses before sending', async () => {
      await open();
      fireEvent.click(rows()[1] as HTMLElement);
      fireEvent.input(within(dialog()).getByLabelText('Remote port'), { target: { value: '0' } });
      save();
      await settle();
      expect(dialogLine().textContent).toBe('The port must be a number from 1 to 65535.');
      fireEvent.input(within(dialog()).getByLabelText('Remote port'), {
        target: { value: '9999' },
      });
      fireEvent.input(within(dialog()).getByLabelText('Host'), { target: { value: '' } });
      save();
      await settle();
      expect(dialogLine().textContent).toBe('Connect needs the host to dial.');
      expect(writes()).toEqual([]);
    });
  });

  describe('On Forget confirmed', () => {
    it('DELETEs the channel and says so', async () => {
      board.write = () => ({ status: 204 });
      await open();
      fireEvent.click(rows()[2] as HTMLElement);
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Forget this radio' }));
      await settle();
      const ask = screen.getByRole('dialog', { name: 'Forget SLZB-06' });
      expect(ask.textContent).toContain('Forget SLZB-06? Its stored settings are deleted.');
      fireEvent.click(within(ask).getByRole('button', { name: 'Forget' }));
      await settle();
      expect(writes()).toEqual([['DELETE', '/device/channels/usb-10c4-ea60-a4c13861', null]]);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(resultLine().textContent).toBe('Forgot SLZB-06.');
    });

    it('a refusal shows the reason in the dialog', async () => {
      board.write = () => ({ status: 409, body: { error: 'in_use' } });
      await open();
      fireEvent.click(rows()[2] as HTMLElement);
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Forget this radio' }));
      await settle();
      fireEvent.click(
        within(screen.getByRole('dialog', { name: 'Forget SLZB-06' })).getByRole('button', {
          name: 'Forget',
        }),
      );
      await settle();
      expect(dialogLine().textContent).toContain('in use');
    });
  });

  describe('On another operation running', () => {
    it('Save is disabled', async () => {
      await open();
      fireEvent.click(rows()[1] as HTMLElement);
      const hold = holdOperation('Install');
      await settle();
      expect(
        (within(dialog()).getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled,
      ).toBe(true);
      act(() => hold?.release());
    });
  });

  describe('On leaving during a move and coming back', () => {
    it('the tracker keeps running and its outcome shows on return', async () => {
      board.write = () => ({ status: 202, body: { moving: true, moved_from: 'builtin-c6' } });
      await open();
      fireEvent.click(rows()[1] as HTMLElement);
      fireEvent.click(card(/^Thread border router/));
      save('Move Thread here');
      await settle();
      act(() => cleanup());
      board.snap = snap([
        { ...C6, mode: 'off', stored_mode: 'off' },
        { ...OLLY, mode: 'otbr', stored_mode: 'otbr' },
      ]);
      board.status = { ...RUNNING, otbr_channel: OLLY.id };
      await settle(2500); // the move reads the list itself every 2 s
      await open();
      expect(resultLine().textContent).toBe('Thread now runs on OllyZig CC2652P.');
    });
  });

  describe('On USB/IP on', () => {
    const ON = snap(
      [
        C6,
        { ...OLLY, mode: 'unavailable', channel_reason: 'USB is exported over USB/IP' },
        { ...SLZB },
      ],
      { usbip: true },
    );
    it('USB rows show the reason with a link to USB/IP; the C6 row has none', async () => {
      await open(ON);
      const olly = rows()[1] as HTMLElement;
      expect(olly.textContent).toContain('USB is exported over USB/IP');
      expect(olly.textContent).toContain('RCP proxy (when USB/IP is off)');
      expect(olly.textContent).not.toContain('Unplugged');
      expect(within(olly).getByRole('link', { name: 'Open USB/IP' }).getAttribute('href')).toBe(
        hrefFor('usbip'),
      );
      expect(within(rows()[0] as HTMLElement).queryByRole('link')).toBeNull();
    });
    it('the dialog explains and links instead of Unplugged; line settings can still be saved', async () => {
      await open(ON);
      fireEvent.click(rows()[1] as HTMLElement);
      expect(dialog().textContent).toContain(
        'USB is exported over USB/IP. Its mode and settings are kept',
      );
      expect(dialog().textContent).not.toContain('Unplugged.');
      expect(
        within(dialog()).getByRole('link', { name: 'Open the USB/IP page' }).getAttribute('href'),
      ).toBe(hrefFor('usbip'));
      for (const r of within(dialog()).getAllByRole('radio'))
        expect((r as HTMLButtonElement).disabled).toBe(true);
      fireEvent.change(within(dialog()).getByLabelText('Baud'), { target: { value: '230400' } });
      save();
      await settle();
      expect(writes()).toEqual([
        ['PUT', '/device/channels/usb-10c4-ea60-abc123', { baud: 230400 }],
      ]);
    });
  });

  describe('On hostile text from the board', () => {
    it('renders it as text', async () => {
      const evil = '<img src=x onerror=alert(1)>';
      await open(
        snap([
          { ...C6, label: evil },
          { ...EZSP, channel_state: 'standby', channel_reason: evil },
        ]),
      );
      expect(table().querySelector('img')).toBeNull();
      expect(table().textContent).toContain(evil);
      fireEvent.click(rows()[0] as HTMLElement);
      expect(dialog().querySelector('img')).toBeNull();
    });
  });

  describe('On a move running', () => {
    it('holds the operation lock until its outcome, even with the page closed', async () => {
      board.write = () => ({ status: 202, body: { moving: true, moved_from: 'builtin-c6' } });
      await open();
      fireEvent.click(rows()[1] as HTMLElement);
      fireEvent.click(card(/^Thread border router/));
      save('Move Thread here');
      await settle();
      expect(operation.value).toEqual({ label: 'Thread move' });
      act(() => cleanup());
      board.snap = snap([
        { ...C6, mode: 'off', stored_mode: 'off' },
        { ...OLLY, mode: 'otbr', stored_mode: 'otbr' },
      ]);
      board.status = { ...RUNNING, otbr_channel: OLLY.id };
      await settle(3000);
      expect(operation.value).toBeNull();
    });

    it('gives the lock back after 90 s without an outcome', async () => {
      board.write = () => ({ status: 202, body: { moving: true, moved_from: 'builtin-c6' } });
      await open();
      fireEvent.click(rows()[1] as HTMLElement);
      fireEvent.click(card(/^Thread border router/));
      save('Move Thread here');
      await settle();
      board.channelsFail = true;
      await settle(95000);
      expect(operation.value).toBeNull();
      expect(resultLine().textContent).toMatch(/^Thread did not start on OllyZig CC2652P/);
    });
  });

  describe('On a session that ends during a move', () => {
    it('does not count the time while locked, and settles at once after the login', async () => {
      board.write = () => ({ status: 202, body: { moving: true, moved_from: 'builtin-c6' } });
      await open();
      fireEvent.click(rows()[1] as HTMLElement);
      fireEvent.click(card(/^Thread border router/));
      save('Move Thread here');
      await settle();
      locked.value = true;
      const n = calls('/device/channels').length;
      await settle(200000);
      expect(calls('/device/channels').length).toBeLessThanOrEqual(n);
      expect(operation.value).toEqual({ label: 'Thread move' });
      board.snap = snap([
        { ...C6, mode: 'off', stored_mode: 'off' },
        { ...OLLY, mode: 'otbr', stored_mode: 'otbr' },
      ]);
      board.status = { ...RUNNING, otbr_channel: OLLY.id };
      locked.value = false;
      await settle();
      expect(operation.value).toBeNull();
      expect(resultLine().textContent).toMatch(/^Thread now runs on OllyZig CC2652P/);
    });
  });

  describe('Wired radios', () => {
    const addButton = () =>
      screen.queryByRole('button', { name: 'Add a wired radio' }) as HTMLButtonElement | null;
    const second = {
      ...WIRED,
      id: 'uart-2',
      label: 'Second',
      uart: { port: 3, pins: { tx: 3, rx: 2, rts: null, cts: null, reset: null }, locked: false },
    };

    describe('On a channel list with uart_max and a free slot', () => {
      it('shows "Add a wired radio"; a click opens the dialog', async () => {
        board.pins = PINS_FREE;
        await open(SNAP_UART);
        expect(addButton()?.disabled).toBe(false);
        expect(screen.queryByTestId('add-hint')).toBeNull();
        fireEvent.click(addButton() as HTMLElement);
        await settle();
        expect(screen.getByRole('dialog', { name: 'Add a wired radio' })).toBeTruthy();
      });
      it('the hint under the table says when a wired radio is checked', async () => {
        board.pins = PINS_FREE;
        await open(SNAP_UART);
        expect(
          screen.getByText(/A wired radio is checked when it is added and at every start\./),
        ).toBeTruthy();
      });
      it('an added radio closes the dialog and shows the page line', async () => {
        board.pins = PINS_FREE;
        await open(SNAP_UART);
        fireEvent.click(addButton() as HTMLElement);
        await settle();
        const dlg = within(screen.getByRole('dialog', { name: 'Add a wired radio' }));
        fireEvent.input(dlg.getByLabelText('Name'), { target: { value: 'H2' } });
        fireEvent.change(dlg.getByLabelText('Board TX → radio RX'), { target: { value: '23' } });
        fireEvent.change(dlg.getByLabelText('Board RX ← radio TX'), { target: { value: '21' } });
        board.write = () => {
          board.snap = snap([C6, WIRED_CHECKING, OLLY], { uart_max: 2 });
          return { status: 201, body: WIRED_CHECKING };
        };
        fireEvent.click(dlg.getByRole('button', { name: 'Add radio' }));
        await settle();
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(resultLine().textContent).toBe(
          'Added H2. The board is checking its firmware (about 3 s).',
        );
        expect(rows()).toHaveLength(3);
      });
    });

    describe('On uart_max wired radios', () => {
      it('the button is disabled and its hint says why', async () => {
        board.pins = PINS;
        await open(snap([C6, WIRED, second], { uart_max: 2 }));
        expect(addButton()?.disabled).toBe(true);
        expect(screen.getByTestId('add-hint').textContent).toBe(
          'The board takes 2 wired radios. Delete one to add another.',
        );
      });
    });

    describe('On a header that is not mapped', () => {
      it('the button is disabled with the reason', async () => {
        board.pins = PINS_UNMAPPED;
        await open(SNAP_UART);
        expect(addButton()?.disabled).toBe(true);
        expect(screen.getByTestId('add-hint').textContent).toBe(
          "This board's header is not mapped yet.",
        );
      });
    });

    describe('On a channel list without uart_max', () => {
      it('shows no button and does not read /device/pins', async () => {
        board.pins = PINS_FREE;
        await open(SNAP);
        await settle(5000);
        expect(addButton()).toBeNull();
        expect(calls('/device/pins')).toHaveLength(0);
        expect(screen.queryByText(/A wired radio is checked/)).toBeNull();
      });
    });

    describe('On the first load with uart_max', () => {
      it('reads /device/pins once; the 5 s polls do not read it again', async () => {
        board.pins = PINS;
        await open(SNAP_WIRED);
        expect(calls('/device/pins')).toHaveLength(1);
        await settle(15000);
        expect(calls('/device/channels').length).toBeGreaterThan(2);
        expect(calls('/device/pins')).toHaveLength(1);
      });
    });

    describe('On another operation running', () => {
      it('the button is disabled', async () => {
        board.pins = PINS_FREE;
        await open(SNAP_UART);
        act(() => {
          holdOperation('Firmware install');
        });
        expect(addButton()?.disabled).toBe(true);
      });
    });

    describe('On a wired radio in the list', () => {
      it('its row shows the pins line under its id', async () => {
        board.pins = PINS;
        await open(SNAP_WIRED);
        const row = rows()[1] as HTMLElement;
        expect(row.textContent).toContain('ESP32-H2 RCP');
        expect(row.textContent).toContain('uart-1 · pins 7 TX, 11 RX, 13 reset');
        expect((rows()[0] as HTMLElement).textContent).toContain('builtin-c6');
      });
      it('without a pin table it shows the GPIO numbers', async () => {
        board.pins = null;
        await open(SNAP_WIRED);
        expect((rows()[1] as HTMLElement).textContent).toContain(
          'uart-1 · GPIO 23 TX, GPIO 21 RX, GPIO 20 reset',
        );
      });
    });

    describe('On a locked radio', () => {
      it('the row\'s state is "Locked" and its activity cell holds the reason', async () => {
        board.pins = PINS;
        await open(snap([C6, WIRED_LOCKED], { uart_max: 2 }));
        const row = rows()[1] as HTMLElement;
        expect(within(row).getByText('Locked')).toBeTruthy();
        expect(row.textContent).toContain(LOCK_REASON);
      });
    });

    describe('On a wired radio whose firmware is being checked', () => {
      it('its row says "Checking…", and the list is read every 2 s until the check ends', async () => {
        board.pins = PINS;
        await open(snap([C6, WIRED_CHECKING], { uart_max: 2 }));
        expect((rows()[1] as HTMLElement).textContent).toContain('Checking…');
        await settle(2000);
        expect(calls('/device/channels')).toHaveLength(2);
        board.snap = SNAP_WIRED;
        await settle(2000);
        expect(calls('/device/channels')).toHaveLength(3);
        expect((rows()[1] as HTMLElement).textContent).toContain('spinel 1.4.0');
        await settle(2000);
        expect(calls('/device/channels')).toHaveLength(3);
      });
    });

    describe('On a long name', () => {
      it('is shown whole, as text', async () => {
        board.pins = PINS;
        const long = { ...WIRED, label: '<b>'.padEnd(47, 'x') };
        await open(snap([C6, long], { uart_max: 2 }));
        expect((rows()[1] as HTMLElement).textContent).toContain(long.label);
        expect(table().querySelector('b')).toBeNull();
      });
    });
  });
});

function fetchOrder(): string[] {
  return (globalThis.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((c) =>
    String(c[0]),
  );
}
