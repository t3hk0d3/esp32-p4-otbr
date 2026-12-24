import { act, cleanup, fireEvent, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NET_SPLIT_TRIAL, NETWORK } from './fixtures';
import { board, calls, open, puts, settle, setup } from './harness';
import { NAMES, TIME } from './time_fixtures';

let assign: ReturnType<typeof vi.fn>;

beforeEach(() => {
  setup();
  board.names = NAMES;
  board.time = TIME;
  assign = vi.fn();
});
afterEach(() => {
  act(() => cleanup());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const mdns = () => within(screen.getByRole('region', { name: 'mDNS' }));
const host = () => within(screen.getByRole('region', { name: 'Hostname' }));
const input = (w: ReturnType<typeof mdns>, label: string) =>
  w.getByLabelText(label) as HTMLInputElement;
const button = (w: ReturnType<typeof mdns>, name: string) =>
  w.getByRole('button', { name }) as HTMLButtonElement;
const type = (w: ReturnType<typeof mdns>, label: string, value: string) =>
  fireEvent.input(input(w, label), { target: { value } });

describe('NamesSection', () => {
  describe('On load', () => {
    it('fills the form; Save and Discard are disabled; hints name the defaults', async () => {
      await open();
      expect(input(mdns(), 'Hostname').value).toBe('kitchen');
      expect(input(mdns(), 'Same as hostname').checked).toBe(true);
      expect(input(mdns(), 'Name in Home Assistant').disabled).toBe(true);
      expect(input(mdns(), 'Name in Home Assistant').value).toBe('kitchen');
      expect(input(mdns(), 'Advertise the web UI (_http._tcp)').checked).toBe(false);
      expect(input(host(), 'DHCP client name').value).toBe('');
      expect(button(mdns(), 'Save').disabled).toBe(true);
      expect(button(mdns(), 'Discard').disabled).toBe(true);
      expect(button(host(), 'Save').disabled).toBe(true);
      expect(screen.getByRole('region', { name: 'mDNS' }).textContent).toContain('esp-otbr-a1b2c3');
      expect(screen.getByRole('region', { name: 'Hostname' }).textContent).toContain(
        'default esp-otbr.',
      );
      expect(mdns().getByText('Announced')).toBeTruthy();
    });
  });

  describe('On edits', () => {
    it('an edit enables Save and Discard; the HA name follows', async () => {
      await open();
      type(mdns(), 'Hostname', 'garage');
      expect(button(mdns(), 'Save').disabled).toBe(false);
      expect(button(mdns(), 'Discard').disabled).toBe(false);
      expect(input(mdns(), 'Name in Home Assistant').value).toBe('garage');
      expect(button(host(), 'Save').disabled).toBe(true);
    });

    it('an invalid field shows its error and blocks Save', async () => {
      await open();
      type(mdns(), 'Hostname', 'a.b');
      expect(screen.getByRole('region', { name: 'mDNS' }).textContent).toContain(
        'Only letters, digits and hyphens are allowed.',
      );
      expect(button(mdns(), 'Save').disabled).toBe(true);
      type(host(), 'DHCP client name', 'bad.name');
      expect(button(host(), 'Save').disabled).toBe(true);
    });

    it('unticking follows enables the HA input, prefilled', async () => {
      await open();
      fireEvent.click(input(mdns(), 'Same as hostname'));
      expect(input(mdns(), 'Name in Home Assistant').disabled).toBe(false);
      expect(input(mdns(), 'Name in Home Assistant').value).toBe('kitchen');
      expect(button(mdns(), 'Save').disabled).toBe(false);
    });

    it('Discard goes back to the saved names', async () => {
      await open();
      type(mdns(), 'Hostname', 'garage');
      fireEvent.click(input(mdns(), 'Advertise the web UI (_http._tcp)'));
      fireEvent.click(button(mdns(), 'Discard'));
      expect(input(mdns(), 'Hostname').value).toBe('kitchen');
      expect(input(mdns(), 'Advertise the web UI (_http._tcp)').checked).toBe(false);
      expect(button(mdns(), 'Save').disabled).toBe(true);
    });
  });

  describe('On a poll while a field is dirty', () => {
    it('the form is not overwritten', async () => {
      await open();
      type(mdns(), 'Hostname', 'garage');
      await settle(10000);
      expect(calls('/device/names').length).toBeGreaterThan(1);
      expect(input(mdns(), 'Hostname').value).toBe('garage');
    });
  });

  describe('On a good read after a failed one (a login in between)', () => {
    it('takes the read error away and keeps the edit', async () => {
      await open();
      type(mdns(), 'Hostname', 'garage');
      board.names = null;
      await settle(10000);
      expect(mdns().getByText(/The names could not be read/)).toBeTruthy();
      board.names = NAMES;
      await settle(30000);
      expect(mdns().queryByText(/The names could not be read/)).toBeNull();
      expect(input(mdns(), 'Hostname').value).toBe('garage');
    });
  });

  describe('On two networks without the advert', () => {
    it('greys out the web UI advert and explains the hostname', async () => {
      board.names = { ...NAMES, mode: 'split', http_advert_available: false };
      await open();
      expect(input(mdns(), 'Advertise the web UI (_http._tcp)').disabled).toBe(true);
      const text = screen.getByRole('region', { name: 'mDNS' }).textContent ?? '';
      expect(text).toContain(
        'Not available: the web UI is advertised only when the network with the Thread backbone also carries Admin.',
      );
      expect(text).toContain(
        'With two networks this name resolves on a network with Thread backbone or Thread management; on any other network open this page by its IP address.',
      );
    });
  });

  describe('On a name conflict', () => {
    it('shows Renamed and the banner; Save is enabled with the unchanged form', async () => {
      board.names = { ...NAMES, hostname_live: 'kitchen-2' };
      board.write = () => ({ status: 200, body: { ...NAMES, applied: true } });
      await open();
      expect(mdns().getByText('Renamed')).toBeTruthy();
      expect(screen.getByRole('region', { name: 'mDNS' }).textContent).toContain(
        'Another device on the network already uses kitchen.local, so the board answers as kitchen-2.local.',
      );
      expect(button(mdns(), 'Save').disabled).toBe(false);
      expect(button(mdns(), 'Discard').disabled).toBe(true);
      fireEvent.click(button(mdns(), 'Save'));
      await settle();
      expect(puts('/device/names')[0]?.hostname).toBe('kitchen');
    });
  });

  describe('On Save 200', () => {
    it('PUTs the five fields, says Saved and reads the names again after 2 s', async () => {
      board.write = () => ({
        status: 200,
        body: { ...NAMES, hostname: 'garage', hostname_live: 'garage', applied: true },
      });
      await open();
      type(mdns(), 'Hostname', 'Garage.local');
      const before = calls('/device/names').length;
      fireEvent.click(button(mdns(), 'Save'));
      await settle();
      expect(puts('/device/names')).toEqual([
        {
          hostname: 'Garage',
          ha_name_follows_hostname: true,
          ha_name: '',
          http_advert: false,
          dhcp_name: '',
        },
      ]);
      expect(screen.getByTestId('nm-message').textContent).toBe('Saved.');
      await settle(1900);
      expect(calls('/device/names').length).toBe(before);
      await settle(200);
      expect(calls('/device/names').length).toBe(before + 1);
      expect(assign).not.toHaveBeenCalled();
    });

    it('a Hostname save sends only its field and keeps the mDNS edits', async () => {
      board.write = () => ({ status: 200, body: { ...NAMES, dhcp_name: 'router', applied: true } });
      await open();
      type(mdns(), 'Hostname', 'garage');
      type(host(), 'DHCP client name', 'router');
      fireEvent.click(button(host(), 'Save'));
      await settle(2500);
      expect(puts('/device/names')[0]).toMatchObject({ hostname: 'kitchen', dhcp_name: 'router' });
      expect(input(mdns(), 'Hostname').value).toBe('garage');
      expect(button(mdns(), 'Save').disabled).toBe(false);
    });
  });

  describe('On a hostname change while the page was opened at the old live name', () => {
    it('says it moves and navigates to the new .local address', async () => {
      vi.stubGlobal('location', {
        ...window.location,
        protocol: 'http:',
        hostname: 'kitchen.local',
        host: 'kitchen.local',
        port: '',
        pathname: '/ui/ethernet',
        search: '',
        assign,
      });
      board.write = () => ({
        status: 200,
        body: { ...NAMES, hostname: 'garage', hostname_live: 'garage', applied: true },
      });
      await open();
      board.names = { ...NAMES, hostname: 'garage', hostname_live: 'garage-2' };
      type(mdns(), 'Hostname', 'garage');
      fireEvent.click(button(mdns(), 'Save'));
      await settle(2500);
      expect(screen.getByTestId('nm-message').textContent).toBe(
        'Saved. Moving to http://garage-2.local/ui/ethernet ...',
      );
      expect(assign).toHaveBeenCalledWith('http://garage-2.local/ui/ethernet');
    });
  });

  describe('On 400 with a field', () => {
    it('shows the detail under that field and says so', async () => {
      board.write = () => ({
        status: 400,
        body: { error: 'invalid_config', field: 'ha_name', detail: 'ha_name: is not valid UTF-8' },
      });
      await open();
      fireEvent.click(input(mdns(), 'Same as hostname'));
      type(mdns(), 'Name in Home Assistant', 'Kitchen');
      fireEvent.click(button(mdns(), 'Save'));
      await settle();
      expect(screen.getByRole('region', { name: 'mDNS' }).textContent).toContain(
        'ha_name: is not valid UTF-8',
      );
      expect(screen.getByTestId('nm-message').textContent).toBe(
        'The board refused the name: see the field above.',
      );
      expect(button(mdns(), 'Save').disabled).toBe(false);
    });
  });

  describe('On 200 with applied false', () => {
    it('shows the detail as an error', async () => {
      board.write = () => ({
        status: 200,
        body: {
          ...NAMES,
          dhcp_name: 'router',
          applied: false,
          detail: 'DHCP name not applied: ESP_FAIL; it applies at the next boot',
        },
      });
      await open();
      type(host(), 'DHCP client name', 'router');
      fireEvent.click(button(host(), 'Save'));
      await settle();
      expect(screen.getByTestId('hn-message').textContent).toBe(
        'Saved, but not everything took effect yet: DHCP name not applied: ESP_FAIL; it applies at the next boot',
      );
    });
  });

  describe('On blocked', () => {
    it('every input and button is disabled', async () => {
      await open(NET_SPLIT_TRIAL);
      for (const el of [
        ...screen.getByRole('region', { name: 'mDNS' }).querySelectorAll('input,button'),
        ...screen.getByRole('region', { name: 'Hostname' }).querySelectorAll('input,button'),
      ])
        expect((el as HTMLInputElement).disabled).toBe(true);
      void NETWORK;
    });
  });

  describe('On hostile text', () => {
    it('renders as text', async () => {
      board.names = { ...NAMES, hostname_live: '<b>x</b>' };
      await open();
      expect(screen.getByRole('region', { name: 'mDNS' }).querySelector('b')).toBeNull();
    });
  });
});
