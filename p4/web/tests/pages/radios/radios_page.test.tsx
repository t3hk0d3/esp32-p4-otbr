import { act, cleanup, fireEvent, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hrefFor } from '../../../src/shell/nav';
import { holdOperation, operation } from '../../../src/state/operation';
import { C6, EZSP, NO_RADIO, OLLY, RUNNING, SLZB, SNAP, snap } from './fixtures';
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
});

function fetchOrder(): string[] {
  return (globalThis.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((c) =>
    String(c[0]),
  );
}
