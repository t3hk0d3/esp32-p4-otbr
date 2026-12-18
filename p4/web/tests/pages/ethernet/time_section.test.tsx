import { act, cleanup, fireEvent, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NET_SPLIT_TRIAL } from './fixtures';
import { board, calls, open, puts, settle, setup } from './harness';
import { NAMES, TIME } from './time_fixtures';

beforeEach(() => {
  setup();
  board.names = NAMES;
  board.time = TIME;
});
afterEach(() => {
  act(() => cleanup());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const time = () => within(screen.getByRole('region', { name: 'Time' }));
const text = () => screen.getByRole('region', { name: 'Time' }).textContent ?? '';
const save = () => time().getByRole('button', { name: 'Save' }) as HTMLButtonElement;
const line = () => screen.getByTestId('tm-message');

describe('TimeSection', () => {
  describe('On load', () => {
    it('shows the status and the form', async () => {
      await open();
      expect(time().getByText('Synced')).toBeTruthy();
      expect(text()).toContain('4 minutes ago');
      expect(text()).toContain('10.0.10.2');
      expect(text()).toContain('answered');
      expect(text()).toContain('from your router (DHCP on Management)');
      expect(time().getByRole('button', { name: 'Automatic' }).getAttribute('aria-pressed')).toBe(
        'true',
      );
      expect(time().queryByLabelText('Custom time server')).toBeNull();
      expect(
        (time().getByLabelText('Set the clock from the network (NTP)') as HTMLInputElement).checked,
      ).toBe(true);
      expect(save().disabled).toBe(true);
    });

    it('the board time ticks each second in the browser time zone', async () => {
      await open();
      const first = new Date(1800000000 * 1000).toLocaleString();
      expect(text()).toContain(first);
      await settle(3000);
      expect(text()).toContain(new Date(1800000003 * 1000).toLocaleString());
    });

    it('a clock not set says so', async () => {
      board.time = { ...TIME, now: null, state: 'waiting', synced_age_s: null };
      await open();
      expect(text()).toContain('Not set');
      expect(time().getByText('Clock not set')).toBeTruthy();
    });
  });

  describe('On Custom', () => {
    it('shows the field and the DHCP hint', async () => {
      await open();
      fireEvent.click(time().getByRole('button', { name: 'Custom server' }));
      expect(time().getByLabelText('Custom time server')).toBeTruthy();
      expect(text()).toContain(
        'Your router offers 10.0.10.1 and 10.0.10.2. Automatic would use them.',
      );
    });

    it('with an empty or invalid server shows the error; Save is disabled', async () => {
      await open();
      fireEvent.click(time().getByRole('button', { name: 'Custom server' }));
      expect(text()).toContain('Enter a server, or choose Automatic.');
      expect(save().disabled).toBe(true);
      fireEvent.input(time().getByLabelText('Custom time server'), { target: { value: 'a b' } });
      expect(text()).toContain('A hostname or an IP address');
      expect(save().disabled).toBe(true);
      expect(puts('/device/time')).toEqual([]);
    });

    it('switching back and forth keeps the typed server', async () => {
      await open();
      fireEvent.click(time().getByRole('button', { name: 'Custom server' }));
      fireEvent.input(time().getByLabelText('Custom time server'), {
        target: { value: 'ntp.home.lan' },
      });
      fireEvent.click(time().getByRole('button', { name: 'Automatic' }));
      fireEvent.click(time().getByRole('button', { name: 'Custom server' }));
      expect((time().getByLabelText('Custom time server') as HTMLInputElement).value).toBe(
        'ntp.home.lan',
      );
    });
  });

  describe('On Automatic with an invalid typed server', () => {
    it('sends server ""', async () => {
      board.write = () => ({ status: 200, body: TIME });
      await open();
      fireEvent.click(time().getByRole('button', { name: 'Custom server' }));
      fireEvent.input(time().getByLabelText('Custom time server'), { target: { value: 'a b' } });
      fireEvent.click(time().getByRole('button', { name: 'Automatic' }));
      fireEvent.click(time().getByLabelText('Set the clock from the network (NTP)'));
      fireEvent.click(save());
      await settle();
      expect(puts('/device/time')).toEqual([{ enabled: false, mode: 'auto', server: '' }]);
    });
  });

  describe('On Save 200', () => {
    it('sends the three fields, says Saved and reads /device/time again after 500 ms; the typed server stays', async () => {
      board.write = () => {
        board.time = { ...TIME, mode: 'custom', server: 'ntp.home.lan' };
        return { status: 200, body: { ...TIME, mode: 'custom', server: '' } };
      };
      await open();
      fireEvent.click(time().getByRole('button', { name: 'Custom server' }));
      fireEvent.input(time().getByLabelText('Custom time server'), {
        target: { value: 'ntp.home.lan' },
      });
      const before = calls('/device/time').length;
      fireEvent.click(save());
      await settle();
      expect(puts('/device/time')).toEqual([
        { enabled: true, mode: 'custom', server: 'ntp.home.lan' },
      ]);
      expect(line().textContent).toBe('Saved.');
      expect(calls('/device/time').length).toBe(before);
      await settle(500);
      expect(calls('/device/time').length).toBe(before + 1);
      expect((time().getByLabelText('Custom time server') as HTMLInputElement).value).toBe(
        'ntp.home.lan',
      );
    });
  });

  describe('On 400 field server', () => {
    it('shows the detail under the field and says so', async () => {
      board.write = () => ({
        status: 400,
        body: { error: 'invalid_config', field: 'server', detail: 'server: not a hostname' },
      });
      await open();
      fireEvent.click(time().getByRole('button', { name: 'Custom server' }));
      fireEvent.input(time().getByLabelText('Custom time server'), {
        target: { value: 'ntp.lan' },
      });
      fireEvent.click(save());
      await settle();
      expect(text()).toContain('server: not a hostname');
      expect(line().textContent).toBe('The board refused the server: see the field above.');
    });
  });

  describe('On a read failure', () => {
    it('says the settings could not be read', async () => {
      board.time = null;
      await open();
      expect(line().textContent).toBe(
        'The time settings could not be read: Not available now: not_started',
      );
    });
  });

  describe('On blocked', () => {
    it('every input and button is disabled', async () => {
      await open(NET_SPLIT_TRIAL);
      for (const el of screen
        .getByRole('region', { name: 'Time' })
        .querySelectorAll('input,button'))
        expect((el as HTMLInputElement).disabled).toBe(true);
    });
  });

  describe('On dhcp_iface naming an interface', () => {
    it("that interface card's Time server row lists the DHCP servers", async () => {
      board.time = { ...TIME, dhcp_iface: 'single' };
      await open();
      const card = screen.getByRole('region', { name: 'Ethernet port' });
      expect(card.textContent).toContain('10.0.10.1, 10.0.10.2 DHCP');
      act(() => cleanup());
      board.time = TIME;
      await open();
      expect(screen.getByRole('region', { name: 'Ethernet port' }).textContent).not.toContain(
        '10.0.10.1, 10.0.10.2',
      );
    });
  });
});
