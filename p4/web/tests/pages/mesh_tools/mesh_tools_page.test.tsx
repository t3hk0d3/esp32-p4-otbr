import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeviceStatus } from '../../../src/api/types';
import { MeshToolsPage } from '../../../src/pages/mesh_tools/mesh_tools_page';
import { resetTools, toolsState } from '../../../src/pages/mesh_tools/tools_state';
import { bansState, resetBans } from '../../../src/pages/router_bans/bans_state';
import { status } from '../../../src/state/board';
import { resetOperation } from '../../../src/state/operation';
import { stubDialog, viewport } from '../../ui/dialog_stub';
import { IN_FORCE } from '../router_bans/fixtures';

type Route = (init?: RequestInit) => Response | Promise<Response>;
const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code });
const gui = (result: unknown, message = 'OK') => ({ error: 0, result, message });

const STATUS: DeviceStatus = {
  mode: 'BR_RUNNING',
  app: { version: '0.7.0', slot: 0 },
  zigbee_channel: null,
  otbr_channel: 'builtin-c6',
  fault_reason: null,
  thread: {
    role: 'leader',
    network_name: 'MyHome',
    channel: 15,
    pan_id: '0x1234',
    ext_pan_id: 'aa',
  },
};
const ADDRESSES = [
  { address: 'fd11:22::1', prefixLength: 64, origin: 'slaac', preferred: true },
  { address: 'fd00::5', prefixLength: 64, origin: 'manual', preferred: false },
];
const PING = {
  replies: [{ from: 'fd11:22::1', seq: 1, size: 32, rtt: 12, hlim: 64 }],
  statistics: { sent: 1, received: 1, loss_percent: 0, rtt_min: 12, rtt_avg: 12, rtt_max: 12 },
};

const realMatchMedia = window.matchMedia;
let routes: Record<string, Route>;
let commissioner: string;
let fetchMock: ReturnType<typeof vi.fn>;

const calls = (path: string, method = 'GET') =>
  fetchMock.mock.calls.filter(
    (c) => String(c[0]) === path && ((c[1] as RequestInit | undefined)?.method ?? 'GET') === method,
  );
const bodies = (path: string) =>
  calls(path, 'POST').map((c) => JSON.parse(String((c[1] as RequestInit).body)));

async function settle(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}
async function open() {
  const view = render(<MeshToolsPage />);
  await settle();
  return view;
}
const section = (name: string) => within(screen.getByRole('region', { name }));
const type = (el: HTMLElement, value: string) => fireEvent.input(el, { target: { value } });

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  stubDialog();
  resetTools();
  resetBans();
  resetOperation();
  status.value = STATUS;
  commissioner = 'disabled';
  routes = {
    '/node/commissioner/state': (init) => {
      if (init?.method !== 'PUT') return json(commissioner);
      commissioner = JSON.parse(String(init.body)) === 'enable' ? 'active' : 'disabled';
      return json(null);
    },
    '/node/commissioner/joiner': () => json([]),
    '/ipaddr': () => json(gui(ADDRESSES)),
    '/add_ipaddr': () => json(gui({ status: 'ok' })),
    '/delete_ipaddr': () => json(gui({ status: 'ok' })),
    '/add_prefix': () => json(gui('successful')),
    '/delete_prefix': () => json(gui('successful')),
    '/ping': () => json(gui(PING)),
  };
  fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
    const route = routes[path];
    return route ? route(init) : json({ error: 'not_found' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  act(() => cleanup());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
  window.matchMedia = realMatchMedia;
});

describe('MeshToolsPage', () => {
  describe('On load on a network', () => {
    it('reads /ipaddr and the commissioner state once and shows the four sections', async () => {
      await open();
      expect(screen.getByRole('heading', { level: 1, name: 'Mesh tools' })).toBeTruthy();
      for (const name of ['Commission a device', 'Thread addresses', 'On-mesh prefix', 'Ping'])
        expect(screen.getByRole('region', { name })).toBeTruthy();
      expect(calls('/ipaddr')).toHaveLength(1);
      expect(calls('/node/commissioner/state')).toHaveLength(1);
      await settle(20000);
      expect(calls('/ipaddr')).toHaveLength(1);
      expect(calls('/node/commissioner/state')).toHaveLength(1);
    });

    it('shows the addresses with origin and state, and Remove only for a manual one', async () => {
      await open();
      const rows = section('Thread addresses').getAllByRole('row').slice(1);
      expect(rows.map((r) => r.textContent)).toEqual([
        'fd11:22::1/64slaacpreferred',
        'fd00::5/64manualdeprecatedRemove',
      ]);
      expect(section('Commission a device').getByText('Off')).toBeTruthy();
    });
  });

  describe('On a bad PSKd', () => {
    it('shows the problem and sends nothing', async () => {
      await open();
      const c = section('Commission a device');
      type(c.getByLabelText('PSKd (joiner credential)'), 'J01');
      fireEvent.click(c.getByRole('button', { name: 'Start Commissioner' }));
      await settle();
      expect(c.getByText('The PSKd has 6 to 32 characters.')).toBeTruthy();
      expect(calls('/node/commissioner/state', 'PUT')).toHaveLength(0);
    });
  });

  describe('On Start Commissioner with a good PSKd', () => {
    it('starts it, adds the code, empties the field and shows "On" with Stop', async () => {
      await open();
      const c = section('Commission a device');
      const field = c.getByLabelText('PSKd (joiner credential)') as HTMLInputElement;
      type(field, 'j01nme');
      fireEvent.click(c.getByRole('button', { name: 'Start Commissioner' }));
      await settle(1000);
      expect(bodies('/node/commissioner/joiner')).toEqual([
        { pskd: 'J01NME', timeout: 120, joinerId: '*' },
      ]);
      expect(c.getByText(/A device with this code can join for the next 2 minutes\./)).toBeTruthy();
      expect(field.value).toBe('');
      expect(c.getByText('On')).toBeTruthy();
      expect(c.getByRole('button', { name: 'Stop commissioner' })).toBeTruthy();
    });
  });

  describe('On a started commissioner', () => {
    it('polls the state every 5 s; Stop turns it off', async () => {
      commissioner = 'active';
      await open();
      const before = calls('/node/commissioner/state').length;
      await settle(10000);
      expect(calls('/node/commissioner/state').length).toBe(before + 2);
      fireEvent.click(
        section('Commission a device').getByRole('button', { name: 'Stop commissioner' }),
      );
      await settle();
      expect(section('Commission a device').getByText('Off')).toBeTruthy();
      expect(
        section('Commission a device').queryByRole('button', { name: 'Stop commissioner' }),
      ).toBeNull();
    });
  });

  describe('On a refused address list', () => {
    it('shows the reason instead of an empty table', async () => {
      routes['/ipaddr'] = () =>
        json({ error: 13, result: 'failed', message: 'radio not available' }, 503);
      await open();
      expect(
        section('Thread addresses').getByText(
          'The addresses could not be read: The Thread network is not running (radio not available).',
        ),
      ).toBeTruthy();
      expect(section('Thread addresses').queryByText('No addresses')).toBeNull();
    });
  });

  describe('On Refresh', () => {
    it('reads the list again', async () => {
      await open();
      fireEvent.click(section('Thread addresses').getByRole('button', { name: 'Refresh' }));
      await settle();
      expect(calls('/ipaddr')).toHaveLength(2);
    });
  });

  describe('On Add Address', () => {
    it('adds it and reads the list again', async () => {
      await open();
      const a = section('Thread addresses');
      type(a.getByLabelText('IPv6 address'), 'fd00::9');
      fireEvent.click(a.getByRole('button', { name: 'Add Address' }));
      await settle();
      expect(bodies('/add_ipaddr')).toEqual([{ address: 'fd00::9' }]);
      expect(a.getByText('Address added')).toBeTruthy();
      expect(calls('/ipaddr')).toHaveLength(2);
    });
  });

  describe('On Remove in a manual row', () => {
    it('asks first; Cancel sends nothing; confirming removes it', async () => {
      await open();
      fireEvent.click(section('Thread addresses').getByRole('button', { name: 'Remove fd00::5' }));
      const ask = screen.getByRole('dialog', { name: 'Remove the address?' });
      expect(ask.textContent).toContain('Remove the address fd00::5 from the Thread interface?');
      fireEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
      expect(calls('/delete_ipaddr', 'POST')).toHaveLength(0);
      fireEvent.click(section('Thread addresses').getByRole('button', { name: 'Remove fd00::5' }));
      fireEvent.click(
        within(screen.getByRole('dialog', { name: 'Remove the address?' })).getByRole('button', {
          name: 'Remove',
        }),
      );
      await settle();
      expect(bodies('/delete_ipaddr')).toEqual([{ address: 'fd00::5' }]);
    });
  });

  describe('On a prefix that fails the rule', () => {
    it('shows its text and sends nothing', async () => {
      await open();
      const p = section('On-mesh prefix');
      type(p.getByLabelText('Prefix'), 'fd12:3456:789a::/64');
      fireEvent.click(p.getByRole('button', { name: 'Add Prefix' }));
      await settle();
      expect(p.getByText(/^On-mesh prefix: up to four groups/)).toBeTruthy();
      expect(calls('/add_prefix', 'POST')).toHaveLength(0);
    });
  });

  describe('On Add Prefix', () => {
    it('sends the prefix with the default route ticked by default', async () => {
      await open();
      const p = section('On-mesh prefix');
      expect((p.getByLabelText('Default Route') as HTMLInputElement).checked).toBe(true);
      type(p.getByLabelText('Prefix'), 'fd12:3456:789a::');
      fireEvent.click(p.getByRole('button', { name: 'Add Prefix' }));
      await settle();
      expect(bodies('/add_prefix')).toEqual([{ prefix: 'fd12:3456:789a::', defaultRoute: true }]);
      expect(p.getByText('Prefix added')).toBeTruthy();
    });
  });

  describe('On Delete Prefix', () => {
    it('asks first, then deletes', async () => {
      await open();
      const p = section('On-mesh prefix');
      type(p.getByLabelText('Prefix'), 'fd12:3456:789a::');
      fireEvent.click(p.getByRole('button', { name: 'Delete Prefix' }));
      const ask = screen.getByRole('dialog', { name: 'Delete the prefix?' });
      expect(ask.textContent).toContain(
        'Delete the on-mesh prefix fd12:3456:789a:: from the Thread network?',
      );
      expect(calls('/delete_prefix', 'POST')).toHaveLength(0);
      fireEvent.click(within(ask).getByRole('button', { name: 'Delete Prefix' }));
      await settle();
      expect(bodies('/delete_prefix')).toEqual([{ prefix: 'fd12:3456:789a::' }]);
    });

    it('a bad prefix shows the rule without asking', async () => {
      await open();
      const p = section('On-mesh prefix');
      fireEvent.click(p.getByRole('button', { name: 'Delete Prefix' }));
      await settle();
      expect(screen.queryByRole('dialog', { name: 'Delete the prefix?' })).toBeNull();
      expect(p.getByText(/^On-mesh prefix: up to four groups/)).toBeTruthy();
    });
  });

  describe('On Enter in the ping address field', () => {
    it('starts the ping and shows the replies and the summary', async () => {
      await open();
      const p = section('Ping');
      const address = p.getByLabelText('Destination IPv6 Address');
      type(address, 'fd11:22::1');
      fireEvent.submit(address.closest('form') as HTMLFormElement);
      await settle();
      expect(bodies('/ping')).toEqual([{ address: 'fd11:22::1', count: 4, size: 32 }]);
      expect(p.getByText('32 bytes from fd11:22::1: seq=1 hlim=64 time=12ms')).toBeTruthy();
      expect(p.getByText('1 sent, 1 received')).toBeTruthy();
      expect(p.getByText('0.0%')).toBeTruthy();
      expect(p.getByText('12 / 12 / 12 ms')).toBeTruthy();
      expect(p.getByText('Completed')).toBeTruthy();
      expect(p.getByRole('link', { name: 'Topology' }).getAttribute('href')).toBe(
        '/ui/thread/topology',
      );
    });
  });

  describe('On a ping in flight', () => {
    it('the button reads "Pinging..." and is disabled; the other sections stay usable', async () => {
      let release: (r: Response) => void = () => {};
      routes['/ping'] = () => new Promise<Response>((resolve) => (release = resolve));
      await open();
      const p = section('Ping');
      type(p.getByLabelText('Destination IPv6 Address'), 'fd11:22::1');
      fireEvent.click(p.getByRole('button', { name: 'Ping' }));
      await settle();
      const button = p.getByRole('button', { name: 'Pinging...' }) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
      expect(p.getByText('Sending 4 ping(s) to fd11:22::1...')).toBeTruthy();
      expect(
        (section('Thread addresses').getByRole('button', { name: 'Refresh' }) as HTMLButtonElement)
          .disabled,
      ).toBe(false);
      release(json(gui(PING)));
      await settle();
      expect((p.getByRole('button', { name: 'Ping' }) as HTMLButtonElement).disabled).toBe(false);
    });
  });

  describe('On leaving the page during a ping and coming back', () => {
    it('the result is shown when it arrives', async () => {
      let release: (r: Response) => void = () => {};
      routes['/ping'] = () => new Promise<Response>((resolve) => (release = resolve));
      await open();
      type(section('Ping').getByLabelText('Destination IPv6 Address'), 'fd11:22::1');
      fireEvent.click(section('Ping').getByRole('button', { name: 'Ping' }));
      await settle();
      act(() => cleanup());
      await open();
      expect(section('Ping').getByRole('button', { name: 'Pinging...' })).toBeTruthy();
      release(json(gui(PING)));
      await settle();
      expect(section('Ping').getByText('1 sent, 1 received')).toBeTruthy();
    });
  });

  describe('On a dropped ping', () => {
    it('says what it can mean', async () => {
      routes['/ping'] = () => Promise.reject(new TypeError('dropped'));
      await open();
      type(section('Ping').getByLabelText('Destination IPv6 Address'), 'fd11:22::1');
      fireEvent.click(section('Ping').getByRole('button', { name: 'Ping' }));
      await settle();
      expect(section('Ping').getByText(/another ping is running/)).toBeTruthy();
    });
  });

  describe('On the board on a Thread network with the ban route', () => {
    const NAMES = [
      'Commission a device',
      'Thread addresses',
      'On-mesh prefix',
      'Router bans',
      'Ping',
    ];

    beforeEach(() => {
      routes['/device/thread/router_bans'] = () => json(IN_FORCE);
    });

    it('the sections are Commission a device, Thread addresses, On-mesh prefix, Router bans, Ping', async () => {
      viewport({ phone: false });
      await open();
      const index = screen.getByRole('navigation', { name: 'On this page' });
      expect([...index.querySelectorAll('a')].map((a) => a.textContent)).toEqual(NAMES);
      expect(section('Router bans').getByText('2 of 16')).toBeTruthy();
      expect(document.getElementById('router-bans')).not.toBeNull();
    });

    it('the "Router bans" section is marked for attention while it has a result line', async () => {
      viewport({ phone: true });
      await open();
      const toggle = () => screen.getByRole('button', { name: 'Router bans' });
      expect(toggle().getAttribute('aria-expanded')).toBe('false');
      act(() => {
        bansState.line.value = { text: 'Removed.', tone: 'plain' };
      });
      await settle();
      expect(toggle().getAttribute('aria-expanded')).toBe('true');
    });
  });

  describe('On the board not on a Thread network', () => {
    it('the page shows the gate line and no "Router bans" section, and the list is not read', async () => {
      status.value = { ...STATUS, thread: { ...STATUS.thread, role: 'detached' } } as DeviceStatus;
      routes['/device/thread/router_bans'] = () => json(IN_FORCE);
      await open();
      expect(screen.getByText(/not on a Thread network yet/)).toBeTruthy();
      expect(screen.queryByRole('region', { name: 'Router bans' })).toBeNull();
      expect(calls('/device/thread/router_bans')).toHaveLength(0);
    });
  });

  describe('On missing', () => {
    it('the page has no "Router bans" section', async () => {
      viewport({ phone: false });
      await open();
      expect(bansState.missing.value).toBe(true);
      expect(screen.queryByRole('region', { name: 'Router bans' })).toBeNull();
      expect(document.getElementById('router-bans')).toBeNull();
      const index = screen.getByRole('navigation', { name: 'On this page' });
      expect([...index.querySelectorAll('a')].map((a) => a.textContent)).not.toContain(
        'Router bans',
      );
    });
  });

  describe('On missing, on a phone (the section is a closed fold, so it never reads the list itself)', () => {
    it('the page reads the list once and then has no "Router bans" fold', async () => {
      viewport({ phone: true });
      await open();
      await settle();
      expect(calls('/device/thread/router_bans').length).toBeGreaterThan(0);
      expect(bansState.missing.value).toBe(true);
      expect(screen.queryByRole('button', { name: 'Router bans' })).toBeNull();
    });
  });

  describe('On the address /ui/thread/tools#router-bans', () => {
    let scroll: ReturnType<typeof vi.fn>;
    let scrolled: Element[];
    beforeEach(() => {
      routes['/device/thread/router_bans'] = () => json(IN_FORCE);
      scrolled = [];
      scroll = vi.fn(function (this: Element) {
        scrolled.push(this);
      });
      Element.prototype.scrollIntoView =
        scroll as unknown as typeof Element.prototype.scrollIntoView;
      history.replaceState(null, '', '/ui/thread/tools#router-bans');
    });
    afterEach(() => {
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
    });

    it('the section is scrolled into view', async () => {
      viewport({ phone: false });
      await open();
      expect(scrolled.map((el) => el.id)).toEqual(['router-bans']);
    });

    it('on a phone the section is open as well', async () => {
      viewport({ phone: true });
      await open();
      expect(
        screen.getByRole('button', { name: 'Router bans' }).getAttribute('aria-expanded'),
      ).toBe('true');
      expect(scrolled.map((el) => el.id)).toEqual(['router-bans']);
    });
  });

  describe('On the gate (not on a network, capture, fault)', () => {
    it.each([
      [
        { thread: { ...STATUS.thread, role: 'detached' } } as Partial<DeviceStatus>,
        /not on a Thread network yet/,
      ],
      [{ mode: 'SNIFFER', thread: null }, /A packet capture is running/],
      [{ mode: 'RADIO_FAULT', thread: null }, /The radio is not working/],
    ])('shows the gate line and sends nothing', async (change, text) => {
      status.value = { ...STATUS, ...change } as DeviceStatus;
      await open();
      expect(screen.getByText(text)).toBeTruthy();
      expect(screen.queryByRole('region', { name: 'Ping' })).toBeNull();
      expect(screen.queryByRole('region', { name: 'Router bans' })).toBeNull();
      await settle(20000);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('On Thread stopping during a ping', () => {
    it('the gate line replaces the sections; the ping ends with its error line', async () => {
      let fail: (e: Error) => void = () => {};
      routes['/ping'] = () => new Promise<Response>((_res, rej) => (fail = rej));
      await open();
      type(section('Ping').getByLabelText('Destination IPv6 Address'), 'fd11:22::1');
      fireEvent.click(section('Ping').getByRole('button', { name: 'Ping' }));
      await settle();
      act(() => {
        status.value = { ...STATUS, mode: 'SNIFFER', thread: null };
      });
      await settle();
      expect(screen.getByText(/A packet capture is running/)).toBeTruthy();
      expect(screen.queryByRole('region', { name: 'Ping' })).toBeNull();
      fail(new TypeError('dropped'));
      await settle();
      expect(toolsState.pingBusy.value).toBe(false);
      expect(toolsState.pingLine.value.tone).toBe('error');
    });
  });

  describe('On leaving the page', () => {
    it('the PSKd field is emptied', async () => {
      await open();
      type(section('Commission a device').getByLabelText('PSKd (joiner credential)'), 'J01NME');
      act(() => cleanup());
      expect(toolsState.pskd.value).toBe('');
    });
  });

  describe('On hostile address origin text', () => {
    it('renders it as text', async () => {
      routes['/ipaddr'] = () =>
        json(
          gui([{ address: 'fd00::1', prefixLength: 64, origin: '<img src=x>', preferred: true }]),
        );
      const { container } = await open();
      expect(container.querySelector('img')).toBeNull();
      expect(section('Thread addresses').getByText('<img src=x>')).toBeTruthy();
    });
  });
});
