import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NetworkPage } from '../../../src/pages/network/network_page';
import { auth } from '../../../src/state/auth';
import { network, status } from '../../../src/state/board';
import { viewport } from '../../ui/dialog_stub';
import { CREATED, SECRET } from '../security/fixtures';
import { gui, json, PROPS, SPLIT, STATUS } from './fixtures';
import { board, calls, settle, setUp, tearDown } from './harness';

beforeEach(setUp);
afterEach(() => {
  act(() => cleanup());
  auth.value = null;
  tearDown();
});

async function open() {
  const view = render(<NetworkPage />);
  await settle();
  return view;
}
const section = (name: string) => within(screen.getByRole('region', { name }));
const row = (name: string, label: string) =>
  section(name).getByText(label).nextElementSibling?.textContent;

describe('NetworkPage', () => {
  describe('On load with Thread running', () => {
    it('shows the heading and polls properties and addresses every 10 s', async () => {
      await open();
      expect(screen.getByRole('heading', { level: 1, name: 'Network' })).toBeTruthy();
      expect(calls('/get_properties')).toHaveLength(1);
      expect(calls('/ipaddr')).toHaveLength(1);
      await settle(10000);
      expect(calls('/get_properties')).toHaveLength(2);
    });

    it('shows the Home Assistant URL with Copy, its facts, notes and links', async () => {
      await open();
      const ha = section('Home Assistant');
      expect(ha.getByText('http://192.168.1.117')).toBeTruthy();
      expect(ha.getByRole('button', { name: 'Copy' })).toBeTruthy();
      expect(row('Home Assistant', 'mDNS name')).toBe('esp-otbr-d2cafc.local');
      expect(row('Home Assistant', 'Shown in Home Assistant as')).toBe('esp-otbr-d2cafc');
      expect(row('Home Assistant', 'Announced on')).toBe('Ethernet port');
      expect(ha.getByText(/give it a reservation so the URL stays valid/)).toBeTruthy();
      expect(ha.getByRole('link', { name: 'Home Assistant guide' }).getAttribute('href')).toBe(
        'https://github.com/t3hk0d3/esp32-p4-otbr/blob/master/docs/home-assistant.md',
      );
      expect(ha.getByRole('link', { name: 'Names' }).getAttribute('href')).toBe('/ui/ethernet');
    });

    it('with the login on, says that the address needs a token', async () => {
      auth.value = { enabled: true, authenticated: true, scope: 'admin' };
      await open();
      expect(
        section('Home Assistant').getByText(/The login is on: this address needs a token\./),
      ).toBeTruthy();
    });

    it('Connect Home Assistant opens the token dialog for Thread', async () => {
      auth.value = { enabled: false, authenticated: false, scope: null };
      await open();
      expect(section('Home Assistant').queryByText(/needs a token/)).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Connect Home Assistant' }));
      await settle();
      const thread = screen.getByRole('radio', { name: /^Home Assistant, Thread/ });
      expect((thread as HTMLInputElement).checked).toBe(true);
    });

    describe('with a new token on screen', () => {
      const url = `http://ha:${SECRET}@192.168.1.117`;
      const openToken = async () => {
        auth.value = { enabled: false, authenticated: false, scope: null };
        board.routes['/device/auth/tokens'] = () => json(CREATED, 201);
        await open();
        fireEvent.click(screen.getByRole('button', { name: 'Connect Home Assistant' }));
        await settle();
        fireEvent.click(screen.getByRole('button', { name: 'Create token' }));
        await settle();
        expect(screen.getByText(url)).toBeTruthy();
      };

      it('keeps it while Thread does not run for one poll', async () => {
        await openToken();
        for (const s of [{ ...STATUS, mode: 'STARTING', thread: null }, STATUS]) {
          act(() => {
            status.value = s;
          });
          await settle();
          expect(screen.getByText(url)).toBeTruthy();
        }
        fireEvent.click(screen.getByRole('button', { name: 'Done' }));
        expect(screen.queryByText(url)).toBeNull();
      });

      it('keeps it when the page changes between its phone and its wide layout', async () => {
        const realMatchMedia = window.matchMedia;
        const cross = viewport({ phone: true });
        await openToken();
        for (const phone of [false, true]) {
          act(() => cross(phone));
          await settle();
          expect(screen.queryByRole('navigation', { name: 'On this page' }) === null).toBe(phone);
          expect(screen.getByText(url)).toBeTruthy();
        }
        window.matchMedia = realMatchMedia;
      });
    });

    it('on older firmware there is no Connect button', async () => {
      await open();
      expect(screen.queryByRole('button', { name: 'Connect Home Assistant' })).toBeNull();
    });

    it('the URL field sits in the same panel as the facts under it', async () => {
      await open();
      const ha = section('Home Assistant');
      const field = ha.getByText('URL to enter').parentElement;
      const fact = ha.getByText('mDNS name').parentElement;
      expect(field?.parentElement).toBe(fact?.parentElement);
    });

    it('in split mode uses the Thread backbone address and names its VLAN', async () => {
      network.value = SPLIT;
      await open();
      expect(section('Home Assistant').getByText('http://10.0.20.7')).toBeTruthy();
      expect(row('Home Assistant', 'Announced on')).toBe('Thread backbone (VLAN 20)');
    });

    it('shows the Thread network rows and the identifier rows from /get_properties', async () => {
      await open();
      expect(row('Thread network', 'Name')).toBe('MyHome');
      expect(row('Thread network', 'RLOC16')).toBe('0x7800');
      expect(row('Thread network', 'TX power')).toBe('20 dBm');
      expect(row('Thread network', 'Partition ID')).toBe('1234567');
      expect(row('Identifiers', 'IEEE EUI-64')).toBe('d885acfffef9cb4c');
      expect(row('Identifiers', 'OpenThread')).toBe('openthread-esp32/abc');
      expect(section('Thread network').queryByText(/not part of a Thread network/)).toBeNull();
    });

    it('shows the address table with origin and state chips, and a link to Mesh tools', async () => {
      await open();
      const rows = section('Thread addresses').getAllByRole('row').slice(1);
      expect(rows.map((r) => r.textContent)).toEqual([
        'fdde:ad00:beef:0:0:ff:fe00:fc00/64threadpreferred',
        'fd11:22::1/64slaacdeprecated',
      ]);
      expect(
        section('Thread addresses').getByRole('link', { name: 'Manage' }).getAttribute('href'),
      ).toBe('/ui/thread/tools');
    });
  });

  describe('On a role of disabled or detached', () => {
    it('says the board is not part of a Thread network yet, above the rows', async () => {
      board.routes['/get_properties'] = () => json(gui({ ...PROPS, 'Thread:Role': 'detached' }));
      board.routes['/ipaddr'] = () => json(gui([]));
      await open();
      expect(
        section('Thread network').getByText(
          'This border router is not part of a Thread network yet.',
        ),
      ).toBeTruthy();
      expect(
        section('Thread network')
          .getByRole('link', { name: 'Form or join one' })
          .getAttribute('href'),
      ).toBe('#join');
      expect(row('Thread network', 'Role')).toBe('detached');
      expect(section('Thread addresses').queryAllByRole('row').slice(1)).toEqual([]);
    });
  });

  describe('On PSKc Show and Hide', () => {
    it('shows the value, then eight dots again', async () => {
      await open();
      const ids = section('Identifiers');
      expect(ids.getByText('••••••••')).toBeTruthy();
      expect(ids.queryByText(PROPS['OpenThread:PSKc'] as string)).toBeNull();
      const show = ids.getByRole('button', { name: 'Show' });
      expect(show.getAttribute('aria-pressed')).toBe('false');
      fireEvent.click(show);
      expect(ids.getByText(PROPS['OpenThread:PSKc'] as string)).toBeTruthy();
      const hide = ids.getByRole('button', { name: 'Hide' });
      expect(hide.getAttribute('aria-pressed')).toBe('true');
      fireEvent.click(hide);
      expect(ids.getByText('••••••••')).toBeTruthy();
    });
  });

  describe('On leaving the page and coming back', () => {
    it('the PSKc is hidden again', async () => {
      await open();
      fireEvent.click(section('Identifiers').getByRole('button', { name: 'Show' }));
      act(() => cleanup());
      await open();
      expect(section('Identifiers').getByText('••••••••')).toBeTruthy();
      expect(section('Identifiers').getByRole('button', { name: 'Show' })).toBeTruthy();
    });
  });

  describe('On a gated mode', () => {
    it('shows the gate line and the Leader section, and sends no Thread request', async () => {
      status.value = { ...STATUS, mode: 'SNIFFER', thread: null };
      await open();
      expect(
        screen.getByText(
          /A packet capture is running: the Thread network is stopped until it ends\./,
        ),
      ).toBeTruthy();
      expect(screen.getByRole('region', { name: 'Leader' })).toBeTruthy();
      expect(screen.getByRole('slider')).toBeTruthy();
      expect(screen.queryByRole('region', { name: 'Home Assistant' })).toBeNull();
      await settle(20000);
      expect(calls('/get_properties')).toHaveLength(0);
      expect(calls('/ipaddr')).toHaveLength(0);
      expect(calls('/node')).toHaveLength(0);
      expect(calls('/device/thread').length).toBeGreaterThan(0);
    });
  });

  describe('On Thread stopping while the page is open', () => {
    it('the gate line replaces the sections and the PSKc is hidden', async () => {
      await open();
      fireEvent.click(section('Identifiers').getByRole('button', { name: 'Show' }));
      act(() => {
        status.value = {
          ...STATUS,
          mode: 'RADIO_FAULT',
          fault_reason: 'rcp timeout',
          thread: null,
        };
      });
      await settle();
      expect(screen.getByText(/The radio is not working \(rcp timeout\)/)).toBeTruthy();
      expect(screen.queryByRole('region', { name: 'Identifiers' })).toBeNull();
      act(() => {
        status.value = STATUS;
      });
      await settle(10000);
      expect(section('Identifiers').getByText('••••••••')).toBeTruthy();
    });
  });

  describe('On a failed properties read', () => {
    it('says so and keeps the last values', async () => {
      await open();
      board.routes['/get_properties'] = () => Promise.reject(new TypeError('dropped'));
      await settle(10000);
      expect(
        screen.getByText(/^The Thread network could not be read: No answer from the board/),
      ).toBeTruthy();
      expect(row('Thread network', 'Name')).toBe('MyHome');
    });
  });

  describe('On hostile network name and address text', () => {
    it('renders them as text', async () => {
      board.routes['/get_properties'] = () => json(gui({ ...PROPS, 'Network:Name': '<b>x</b>' }));
      board.routes['/ipaddr'] = () =>
        json(
          gui([{ address: '<img src=x>', prefixLength: 64, origin: '<i>o</i>', preferred: true }]),
        );
      const { container } = await open();
      expect(container.querySelector('b, img, i')).toBeNull();
      expect(row('Thread network', 'Name')).toBe('<b>x</b>');
      expect(section('Thread addresses').getByText('<img src=x>/64')).toBeTruthy();
    });
  });
});
