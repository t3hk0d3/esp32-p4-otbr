import { act, cleanup, fireEvent, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChannelInfo } from '../../../src/api/types';
import {
  C6,
  EZSP,
  NO_RADIO,
  OLLY,
  OLLY_IDLE,
  SLZB,
  SNAP,
  SNAP_HOLDER,
  SNAP_STANDBY,
  SNAP_ZIG,
  SONOFF_STANDBY,
  snap,
} from './fixtures';
import { board, card, dialog, open, rows, settle, setup, writes } from './harness';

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
});
