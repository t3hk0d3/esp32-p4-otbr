import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChannelInfo, DeviceStatus } from '../../../src/api/types';
import { JumperPanel } from '../../../src/pages/radios/jumper_panel';
import { radios } from '../../../src/pages/radios/radios_state';
import { status } from '../../../src/state/board';
import { holdOperation } from '../../../src/state/operation';
import { C6, JUMPER_ON, RUNNING, SNAP_WIRED, snap, WIRED, WIRED_LOCKED } from './fixtures';
import { board, settle, setup, writes } from './harness';

beforeEach(setup);
afterEach(() => {
  act(() => cleanup());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const jumper = (j: NonNullable<DeviceStatus['jumper']>): DeviceStatus => ({
  ...RUNNING,
  jumper: j,
});
const OFF = jumper({ present: false, enabled: false, restart_required: false });
const PENDING_OFF = jumper({ present: false, enabled: false, restart_required: true });
const SEEN = jumper({ present: true, enabled: true, restart_required: false });
const onJumper = (id: string, label: string): ChannelInfo => ({
  ...WIRED,
  id,
  label,
  uart: { port: 2, pins: { tx: 4, rx: 21, rts: null, cts: null, reset: null }, locked: false },
});
const stored = (enabled: boolean, restart = true) => ({
  status: 200,
  body: { enabled, restart_required: restart, disables: [] },
});

async function show(st: DeviceStatus = JUMPER_ON, channels = SNAP_WIRED) {
  board.status = st;
  status.value = { ...st, uptime_s: 100 };
  radios.snap.value = channels;
  render(<JumperPanel />);
  await settle();
}
const sw = () =>
  screen.getByRole('switch', {
    name: "Listen on the maintenance jumper's pins",
  }) as HTMLButtonElement;
const restart = () => screen.queryByRole('button', { name: 'Restart now' }) as HTMLButtonElement;
const line = () => screen.getByTestId('jumper-message');
const ask = (name: string) => screen.getByRole('dialog', { name });
const confirm = (name: string, button: string) =>
  fireEvent.click(within(ask(name)).getByRole('button', { name: button }));

describe('JumperPanel', () => {
  describe('On a status without jumper.enabled', () => {
    it('renders nothing', async () => {
      await show(RUNNING);
      expect(screen.queryByRole('switch')).toBeNull();
      expect(screen.queryByText('Maintenance jumper')).toBeNull();
    });
  });

  describe('On enabled true', () => {
    it('the switch is on', async () => {
      await show();
      expect(sw().getAttribute('aria-checked')).toBe('true');
      expect(restart()).toBeNull();
    });
    it('shows the heading, what the setting does and the link to the guide', async () => {
      await show();
      expect(screen.getByRole('heading', { name: 'Maintenance jumper' })).toBeTruthy();
      expect(
        screen.getByText(
          /On: the board can recover the built-in radio and show its console through the jumper, and GPIO 4, 5 and 22 are kept for it\. Off: wired radios may use those pins\./,
        ),
      ).toBeTruthy();
      const link = screen.getByRole('link', { name: 'Maintenance jumper guide' });
      expect(link.getAttribute('href')).toBe(
        'https://github.com/t3hk0d3/esp32-p4-otbr/blob/master/docs/maintenance-jumper.md#the-setting',
      );
    });
  });

  describe('On enabled false', () => {
    it('the switch is off', async () => {
      await show(OFF);
      expect(sw().getAttribute('aria-checked')).toBe('false');
    });
  });

  describe('On a restart pending', () => {
    it('shows "Applies after a restart." and "Restart now"', async () => {
      await show(PENDING_OFF);
      expect(screen.getByText('Applies after a restart.')).toBeTruthy();
      expect(restart()).not.toBeNull();
    });
  });

  describe('On turning it off', () => {
    it('asks first, with the warning about the wires', async () => {
      await show();
      fireEvent.click(sw());
      expect(ask('Turn the maintenance jumper off?').textContent).toContain(
        'Remove the jumper wires first. With the wires fitted, a wired radio on these pins can disturb the built-in radio.',
      );
      expect(ask('Turn the maintenance jumper off?').textContent).not.toContain('fitted now');
      expect(writes()).toEqual([]);
    });
  });

  describe('On turning it off while the board sees the jumper', () => {
    it('the question says the jumper is fitted now', async () => {
      await show(SEEN);
      fireEvent.click(sw());
      expect(ask('Turn the maintenance jumper off?').textContent).toContain(
        'The board sees the jumper fitted now. Remove the jumper wires first.',
      );
    });
  });

  describe('On a board that has not seen the jumper (present false)', () => {
    it('the switch still shows', async () => {
      await show(JUMPER_ON);
      expect(sw()).toBeTruthy();
    });
  });

  describe('On the confirm', () => {
    it('PUTs {enabled: false}; the line says it applies after a restart', async () => {
      await show();
      board.write = () => {
        board.status = PENDING_OFF;
        return stored(false);
      };
      fireEvent.click(sw());
      confirm('Turn the maintenance jumper off?', 'Turn off');
      await settle();
      expect(writes()).toEqual([['PUT', '/device/radio/jumper', { enabled: false }]]);
      expect(line().textContent).toBe('Saved. It applies after a restart.');
      expect(sw().getAttribute('aria-checked')).toBe('false');
      expect(restart()).not.toBeNull();
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  describe('On Cancel', () => {
    it('sends nothing; the switch stays as it was', async () => {
      await show();
      fireEvent.click(sw());
      confirm('Turn the maintenance jumper off?', 'Cancel');
      await settle();
      expect(writes()).toEqual([]);
      expect(sw().getAttribute('aria-checked')).toBe('true');
    });
  });

  describe('On turning it on with no wired radio on its pins', () => {
    it('PUTs {enabled: true} without a question', async () => {
      await show(OFF, snap([C6, WIRED, WIRED_LOCKED], { uart_max: 2 }));
      board.write = () => stored(true);
      fireEvent.click(sw());
      await settle();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(writes()).toEqual([['PUT', '/device/radio/jumper', { enabled: true }]]);
    });
  });

  describe('On turning it on with wired radios on its pins', () => {
    it('asks first and names each of them', async () => {
      const channels = snap(
        [C6, onJumper('uart-1', 'Hall <b>radio</b>'), onJumper('uart-2', 'Attic')],
        {
          uart_max: 2,
        },
      );
      await show(OFF, channels);
      fireEvent.click(sw());
      const q = ask('Turn the maintenance jumper on?');
      expect(q.textContent).toContain(
        'At the next restart these wired radios are switched off and locked, because they use its pins: Hall <b>radio</b>, Attic.',
      );
      expect(q.querySelector('b')).toBeNull();
      expect(writes()).toEqual([]);
      board.write = () => stored(true);
      confirm('Turn the maintenance jumper on?', 'Turn on');
      await settle();
      expect(writes()).toEqual([['PUT', '/device/radio/jumper', { enabled: true }]]);
    });
  });

  describe('On a refusal or no answer', () => {
    it('shows the text; the switch shows the stored value again', async () => {
      await show(OFF);
      board.write = () => ({ status: 500, body: { error: 'failed', detail: 'nvs' } });
      fireEvent.click(sw());
      await settle();
      expect(line().textContent).toBe('The change failed on the board (nvs).');
      expect(line().querySelector('[data-tone="error"]')).not.toBeNull();
      expect(sw().getAttribute('aria-checked')).toBe('false');
      board.write = () => 'down';
      fireEvent.click(sw());
      await settle();
      expect(line().textContent).toMatch(/^No answer from the board/);
    });
  });

  describe('On "Restart now"', () => {
    it('asks, POSTs /device/reboot and waits for the board', async () => {
      await show(PENDING_OFF);
      board.write = () => ({ status: 200, body: {} });
      board.diag = () => ({ status: 200, body: { uptime_s: 101 } }); // not back yet
      fireEvent.click(restart());
      expect(ask('Restart the board').textContent).toContain(
        'Restart the board now? Thread devices lose the border router for about 20 s.',
      );
      confirm('Restart the board', 'Restart now');
      await settle();
      expect(writes()).toEqual([['POST', '/device/reboot', null]]);
      expect(line().textContent).toBe('Restarting; this page updates when the board is back.');
      board.status = OFF;
      board.diag = () => ({ status: 200, body: { uptime_s: 3 } });
      await settle(2000);
      expect(line().textContent).toBe('Back');
      expect(restart()).toBeNull();
    });
  });

  describe('On another operation running', () => {
    it('the switch and "Restart now" are disabled', async () => {
      await show(PENDING_OFF);
      act(() => {
        holdOperation('Firmware install');
      });
      expect(sw().disabled).toBe(true);
      expect(restart().disabled).toBe(true);
    });
  });
});
