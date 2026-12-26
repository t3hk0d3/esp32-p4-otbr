import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeviceZigbee } from '../../../src/api/types';
import { ZHA_DO_NOT_ADD } from '../../../src/lib/pairing';
import { ZigbeePage } from '../../../src/pages/zigbee/zigbee_page';
import { auth } from '../../../src/state/auth';
import { network, status, zigbee, zigbeeError } from '../../../src/state/board';
import { stubDialog } from '../../ui/dialog_stub';
import { CREATED, json, SECRET } from '../security/fixtures';
import { RUNNING, STATUS, zb } from './fixtures';

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  status.value = STATUS;
  zigbee.value = RUNNING;
  zigbeeError.value = '';
  network.value = null;
  fetchMock = vi.fn(async () => new Response('{}'));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  act(() => cleanup());
  auth.value = null;
  vi.unstubAllGlobals();
});

const panel = (name: string) => within(screen.getByRole('region', { name }));
const NOT_ACTIVE = 'Zigbee is not active: no radio runs the Zigbee coordinator.';

describe('ZigbeePage', () => {
  describe('On zigbee_channel null', () => {
    it('shows the not-active text and a link to Radios, and sends nothing', () => {
      status.value = { ...STATUS, zigbee_channel: null };
      zigbee.value = null;
      render(<ZigbeePage />);
      expect(screen.getByText(NOT_ACTIVE, { exact: false })).toBeTruthy();
      expect(
        screen
          .getByRole('link', { name: 'Set a radio to Zigbee on the Radios page' })
          .getAttribute('href'),
      ).toBe('/ui/radios');
      expect(screen.queryByRole('region', { name: 'Client' })).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('On a channel set and no answer yet', () => {
    it('shows the not-active text until the first answer', () => {
      zigbee.value = null;
      render(<ZigbeePage />);
      expect(screen.getByText(NOT_ACTIVE, { exact: false })).toBeTruthy();
      act(() => {
        zigbee.value = RUNNING;
      });
      expect(screen.queryByText(NOT_ACTIVE, { exact: false })).toBeNull();
      expect(screen.getByRole('region', { name: 'Client' })).toBeTruthy();
    });
  });

  describe('On a running coordinator with a client', () => {
    it('shows the heading, the state title and line and the facts', () => {
      render(<ZigbeePage />);
      expect(screen.getByRole('heading', { level: 1, name: 'Coordinator' })).toBeTruthy();
      const state = panel('Coordinator running');
      expect(
        state.getByText('Channel 15 on the ESP32-C6 (built-in). ZHA is connected.'),
      ).toBeTruthy();
      expect(state.getByText('ESP32-C6 (built-in)')).toBeTruthy();
      expect(state.getByText('Radio resets')).toBeTruthy();
    });

    it('with no network carrying Zigbee, shows no path and says to use the Ethernet page', () => {
      network.value = {
        interfaces: [{ name: 'eth', vlan: 0, ipv4: '192.168.1.7', roles: ['admin'] }],
      };
      render(<ZigbeePage />);
      const connect = panel('Connect Home Assistant');
      expect(
        connect.getByText(
          'No network carries Zigbee. Give one the Zigbee role on the Ethernet page.',
        ),
      ).toBeTruthy();
      expect(connect.queryByRole('button', { name: 'Copy' })).toBeNull();
    });

    it('shows the ws:// path of location.host with a Copy button and the notes', () => {
      render(<ZigbeePage />);
      const connect = panel('Connect Home Assistant');
      expect(connect.getByText(`ws://${location.host}/zigbee`)).toBeTruthy();
      expect(connect.getByRole('button', { name: 'Copy' })).toBeTruthy();
      expect(connect.getByText('Ziggurat')).toBeTruthy();
      expect(
        connect.getByText(
          'One client at a time; a new connection takes over. No login: anyone on your network can reach it.',
        ),
      ).toBeTruthy();
    });

    it('with the login on, says that the address needs a token instead of "No login"', () => {
      auth.value = { enabled: true, authenticated: true, scope: 'admin' };
      render(<ZigbeePage />);
      const connect = panel('Connect Home Assistant');
      expect(connect.queryByText(/No login/)).toBeNull();
      expect(connect.getByText(/The login is on: this address needs a token\./)).toBeTruthy();
    });

    // An existing ZHA that is added again resets this board's Zigbee network.
    describe('the text on how to connect ZHA', () => {
      const cardText = () =>
        screen.getByRole('region', { name: 'Connect Home Assistant' }).textContent ?? '';
      const button = () => screen.queryByRole('button', { name: 'Connect Home Assistant' });

      it.each([
        ['off', { enabled: false, authenticated: false, scope: null }],
        ['on', { enabled: true, authenticated: true, scope: 'admin' as const }],
        ['not known', null],
      ])('login %s: tells who has ZHA already not to add it again', (_name, login) => {
        auth.value = login;
        render(<ZigbeePage />);
        expect(cardText()).toContain(`ZHA already uses this board? ${ZHA_DO_NOT_ADD}`);
        expect(cardText()).not.toMatch(/(^|[.:] ?|Assistant)Add /);
      });

      it('login off: the plain path is for a ZHA that is not set up yet; the button is for one with a token', () => {
        auth.value = { enabled: false, authenticated: false, scope: null };
        render(<ZigbeePage />);
        expect(cardText()).toMatch(
          /If ZHA is not set up yet, add Zigbee Home Automation .* and enter this path:/,
        );
        expect(cardText()).toContain('Before you turn the login on, give ZHA a path with a token');
        expect(button()).not.toBeNull();
      });

      it('login on: does not send anybody to the plain path, but to the button', () => {
        auth.value = { enabled: true, authenticated: true, scope: 'admin' };
        render(<ZigbeePage />);
        expect(cardText()).not.toContain('enter this path');
        expect(cardText()).toContain('ZHA needs a path with a token');
        expect(button()).not.toBeNull();
      });

      it('login not known: names no button, for there is none', () => {
        render(<ZigbeePage />);
        expect(cardText()).toContain('enter this path:');
        expect(cardText()).not.toContain('button');
        expect(button()).toBeNull();
      });

      it('without an address to give: no steps', () => {
        network.value = {
          interfaces: [{ name: 'eth', vlan: 0, ipv4: '192.168.1.7', roles: ['admin'] }],
        };
        auth.value = { enabled: false, authenticated: false, scope: null };
        render(<ZigbeePage />);
        expect(cardText()).not.toContain('this path');
        expect(cardText()).not.toContain('a path with a token');
      });
    });

    it('Connect Home Assistant opens the token dialog for ZHA', async () => {
      stubDialog();
      auth.value = { enabled: false, authenticated: false, scope: null };
      render(<ZigbeePage />);
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Connect Home Assistant' }));
      });
      const zha = screen.getByRole('radio', { name: /^Home Assistant, Zigbee/ });
      expect((zha as HTMLInputElement).checked).toBe(true);
    });

    it('a token on screen stays while the Zigbee state is missing for one poll (a radio restart)', async () => {
      stubDialog();
      auth.value = { enabled: false, authenticated: false, scope: null };
      fetchMock.mockImplementation(async (_path: string, init?: RequestInit) =>
        init?.method === 'POST' ? json(CREATED, 201) : json({}),
      );
      render(<ZigbeePage />);
      for (const name of ['Connect Home Assistant', 'Create token'])
        await act(async () => {
          fireEvent.click(screen.getByRole('button', { name }));
          await new Promise((r) => setTimeout(r, 0));
        });
      const path = `ws://zha:${SECRET}@${location.host}/zigbee`;
      expect(screen.getByText(path)).toBeTruthy();
      for (const state of [null, RUNNING]) {
        act(() => {
          zigbee.value = state;
        });
        expect(screen.getByText(path)).toBeTruthy();
      }
      fireEvent.click(screen.getByRole('button', { name: 'Done' }));
      expect(screen.queryByText(path)).toBeNull();
    });

    it('on older firmware there is no Connect button', () => {
      render(<ZigbeePage />);
      expect(screen.queryByRole('button', { name: 'Connect Home Assistant' })).toBeNull();
    });

    it('shows every card with its values', () => {
      render(<ZigbeePage />);
      expect(panel('Client').getByText('connected')).toBeTruthy();
      expect(panel('Client').getByText('192.168.1.20')).toBeTruthy();
      expect(panel('Network').getByText('0x28f4')).toBeTruthy();
      expect(
        panel('Network').getByText('Devices, pairing and the extended PAN ID are in ZHA.'),
      ).toBeTruthy();
      expect(panel('Radio traffic').getByText('Not acknowledged')).toBeTruthy();
      expect(panel('Memory').getByText('184 KB')).toBeTruthy();
      expect(panel('Memory').getByText('in use by the coordinator, peak 231 KB')).toBeTruthy();
      expect(panel('Firmware').getByText('spinel 1.2 efr32')).toBeTruthy();
    });

    it('shows no same-channel warning while the channels differ', () => {
      render(<ZigbeePage />);
      expect(screen.queryByText(/Thread and Zigbee both use channel/)).toBeNull();
    });
  });

  describe('On no_radio with a reason', () => {
    it('shows the state and the reason line', () => {
      zigbee.value = zb({ state: 'no_radio', reason: 'radio reinit: firmware push' });
      render(<ZigbeePage />);
      expect(panel('No radio').getByText('Reason: radio reinit: firmware push')).toBeTruthy();
    });
  });

  describe('On radio null', () => {
    it('the Network card shows dashes', () => {
      zigbee.value = zb({ radio: null });
      render(<ZigbeePage />);
      const rows = screen.getByRole('region', { name: 'Network' }).querySelectorAll('[data-value]');
      expect([...rows].map((r) => r.textContent)).toEqual(['-', '-', '-', '-', '-']);
    });
  });

  describe('On Thread and Zigbee on the same channel', () => {
    it('shows the warning text and a link to Radios', () => {
      status.value = { ...STATUS, thread: STATUS.thread && { ...STATUS.thread, channel: 15 } };
      render(<ZigbeePage />);
      const warning = screen.getByText(
        /Thread and Zigbee both use channel 15\. They share the air/,
      );
      expect(warning.textContent).toContain('move one of them to another channel.');
      expect(within(warning).getByRole('link', { name: 'Radios' }).getAttribute('href')).toBe(
        '/ui/radios',
      );
    });
  });

  describe('On a failed read', () => {
    it('shows the error line and keeps the last values', () => {
      zigbeeError.value = 'Request failed (HTTP 500): out of memory';
      render(<ZigbeePage />);
      expect(screen.getByText('Request failed (HTTP 500): out of memory')).toBeTruthy();
      expect(panel('Client').getByText('192.168.1.20')).toBeTruthy();
    });
  });

  describe('On a body without counters or heap', () => {
    it('renders dashes and does not throw', () => {
      zigbee.value = {
        ...RUNNING,
        counters: undefined,
        heap: undefined,
      } as unknown as DeviceZigbee;
      render(<ZigbeePage />);
      expect(panel('Memory').getByText('-')).toBeTruthy();
      expect(panel('Radio traffic').getAllByText('-').length).toBe(7);
    });
  });

  describe('On hostile client address, reason and firmware text', () => {
    it('renders them as text', () => {
      zigbee.value = zb({
        state: 'no_radio',
        reason: '<img src=x onerror=alert(1)>',
        firmware: '<b>fw</b>',
        client: { address: '<script>alert(2)</script>', since: 1 },
      });
      const { container } = render(<ZigbeePage />);
      expect(container.querySelector('img, b, script')).toBeNull();
      expect(screen.getByText('Reason: <img src=x onerror=alert(1)>')).toBeTruthy();
      expect(panel('Firmware').getByText('<b>fw</b>')).toBeTruthy();
      expect(panel('Client').getByText('<script>alert(2)</script>')).toBeTruthy();
    });
  });
});
