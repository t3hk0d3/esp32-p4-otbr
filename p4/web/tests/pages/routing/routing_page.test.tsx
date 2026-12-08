import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeviceRouting, DeviceStatus } from '../../../src/api/types';
import { RoutingPage } from '../../../src/pages/routing/routing_page';
import { resetRouting } from '../../../src/pages/routing/routing_state';
import { status } from '../../../src/state/board';
import { holdOperation, resetOperation } from '../../../src/state/operation';
import { BGP_STATE, PD_STATE, withStatus } from './fixtures';

const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code });
const STATUS: DeviceStatus = {
  mode: 'BR_RUNNING',
  app: { version: '0.7.0', slot: 0 },
  zigbee_channel: null,
  otbr_channel: 'builtin-c6',
  fault_reason: null,
  pd: { state: 'running', prefix: null },
  thread: null,
};

let board: DeviceRouting;
let get: () => Response | Promise<Response>;
let put: (body: Record<string, unknown>) => Response | Promise<Response>;
let fetchMock: ReturnType<typeof vi.fn>;

const calls = (path: string, method = 'GET') =>
  fetchMock.mock.calls.filter(
    (c) => String(c[0]) === path && ((c[1] as RequestInit | undefined)?.method ?? 'GET') === method,
  );
const putBodies = () =>
  calls('/device/routing', 'PUT').map((c) => JSON.parse(String((c[1] as RequestInit).body)));

async function settle(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function open(state: DeviceRouting = BGP_STATE) {
  board = state;
  render(<RoutingPage />);
  await settle();
}

const card = (name: RegExp) => screen.getByRole('button', { name });
const pressed = (name: RegExp) => card(name).getAttribute('aria-pressed');
const inUse = (name: RegExp) => within(card(name)).queryByText('In use now') !== null;
const bar = () => screen.queryByRole('region', { name: 'Unsaved changes' });
const saveLine = () => screen.getByTestId('routing-line');

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  resetRouting();
  resetOperation();
  status.value = STATUS;
  board = BGP_STATE;
  get = () => json(board);
  put = (body) => {
    board = { ...board, ...(body as Partial<DeviceRouting>) };
    return json(board);
  };
  fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
    if (path !== '/device/routing') return json({ error: 'not_found' }, 404);
    return init?.method === 'PUT' ? put(JSON.parse(String(init.body))) : get();
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  act(() => cleanup());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('RoutingPage', () => {
  describe('On load', () => {
    it('polls /device/routing every 5 s and sends no /device/status request', async () => {
      await open();
      expect(calls('/device/routing')).toHaveLength(1);
      await settle(5000);
      expect(calls('/device/routing')).toHaveLength(2);
      expect(calls('/device/status')).toHaveLength(0);
    });

    it('shows the heading, the lead and the stored method pressed and in use', async () => {
      await open();
      expect(screen.getByRole('heading', { level: 1, name: 'Routing' })).toBeTruthy();
      expect(
        screen.getByText(/Changes apply when you press Save: no reboot, no trial\./),
      ).toBeTruthy();
      expect(pressed(/^BGP/)).toBe('true');
      expect(inUse(/^BGP/)).toBe(true);
      expect(pressed(/^DHCPv6 PD/)).toBe('false');
      expect(inUse(/^RIPng/)).toBe(false);
      expect(bar()).toBeNull();
    });

    it("shows the method hint and the two prefix delegation rows from the store's status.pd", async () => {
      await open(PD_STATE);
      expect(screen.getByText('DHCPv6 PD: soliciting, nothing delegated yet.')).toBeTruthy();
      const method = within(
        screen.getByRole('region', { name: 'How your router reaches the mesh' }),
      );
      expect(method.getByText('Client').nextElementSibling?.textContent).toBe('running');
      expect(method.getByText('Delegated prefix').nextElementSibling?.textContent).toBe(
        'None received',
      );
    });

    it('shows the OMR facts and the announced prefixes', async () => {
      await open();
      const omr = within(screen.getByRole('region', { name: 'OMR prefix' }));
      expect(omr.getByText('OMR prefix in use').nextElementSibling?.textContent).toBe(
        '2001:db8:42:100::/64',
      );
      expect(omr.queryByText("This router's prefix")).toBeNull();
      expect(omr.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
        '2001:db8:42:100::/64',
        'fd11:22:33:1::/64',
      ]);
      expect((omr.getByLabelText('Custom prefix (/64)') as HTMLInputElement).value).toBe(
        '2001:db8:42:100::/64',
      );
    });
  });

  describe('On picking another method', () => {
    it('presses that card and shows its area; the "In use now" chip stays on the stored one', async () => {
      await open();
      fireEvent.click(card(/^RIPng/));
      expect(pressed(/^RIPng/)).toBe('true');
      expect(pressed(/^BGP/)).toBe('false');
      expect(inUse(/^BGP/)).toBe(true);
      expect(inUse(/^RIPng/)).toBe(false);
      expect(screen.queryByRole('region', { name: 'BGP' })).toBeNull();
      expect(screen.getByRole('region', { name: 'RIPng' })).toBeTruthy();
      expect(screen.getByText('RIPng starts after you save with RIPng picked.')).toBeTruthy();
    });

    it('shows the action bar "1 unsaved change"; Save sends it and the bar goes', async () => {
      await open();
      fireEvent.click(card(/^RIPng/));
      expect(within(bar() as HTMLElement).getByText('1 unsaved change')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await settle();
      expect(putBodies()).toHaveLength(1);
      expect(putBodies()[0].method).toBe('ripng');
      expect(bar()).toBeNull();
      expect(saveLine().textContent).toBe('Saved. The board uses the new settings now.');
    });
  });

  describe('On typing while a poll answers', () => {
    it('keeps the typed value and the bar', async () => {
      await open();
      fireEvent.input(screen.getByLabelText('Hold time (s)'), { target: { value: '30' } });
      await settle(5000);
      expect(calls('/device/routing')).toHaveLength(2);
      expect((screen.getByLabelText('Hold time (s)') as HTMLInputElement).value).toBe('30');
      expect(within(bar() as HTMLElement).getByText('1 unsaved change')).toBeTruthy();
    });

    it('a prefix typed behind Automatic survives a refresh', async () => {
      await open(PD_STATE);
      fireEvent.click(card(/^Custom/));
      fireEvent.input(screen.getByLabelText('Custom prefix (/64)'), {
        target: { value: '2001:db8:9::/64' },
      });
      fireEvent.click(card(/^Automatic/));
      await settle(5000);
      fireEvent.click(card(/^Custom/));
      expect((screen.getByLabelText('Custom prefix (/64)') as HTMLInputElement).value).toBe(
        '2001:db8:9::/64',
      );
      expect(within(bar() as HTMLElement).getByText('2 unsaved changes')).toBeTruthy();
    });
  });

  describe('On Add peer twice', () => {
    it('shows two peer rows and disables Add peer', async () => {
      await open();
      const add = screen.getByRole('button', { name: 'Add peer' }) as HTMLButtonElement;
      fireEvent.click(add);
      expect(screen.getAllByLabelText('Peer address')).toHaveLength(2);
      expect(add.disabled).toBe(true);
      fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0] as HTMLElement);
      expect(screen.getAllByLabelText('Peer address')).toHaveLength(1);
      expect(add.disabled).toBe(false);
    });
  });

  describe('On the sessions table', () => {
    it('a row shows the address, the state chip, "AS<asn> · iBGP" and the dropped count', async () => {
      await open();
      const row = within(screen.getByRole('table', { name: 'Sessions' })).getAllByRole(
        'row',
      )[1] as HTMLElement;
      expect(row.textContent).toContain('2001:db8:42::1');
      expect(row.textContent).toContain('AS4200000001 · iBGP');
      expect(within(row).getByText('Established')).toBeTruthy();
      expect(row.textContent).toContain('2 h 15 min');
      expect(within(row).getByText('none')).toBeTruthy();
    });
  });

  describe('On own prefix not in use', () => {
    it("shows it with the note that another border router's prefix is preferred", async () => {
      await open(withStatus(PD_STATE, { omr_prefix: 'fd00:2::/64' }));
      const omr = within(screen.getByRole('region', { name: 'OMR prefix' }));
      expect(omr.getByText("This router's prefix").nextElementSibling?.textContent).toBe(
        "fd11:22:33:1::/64 (not in use: another border router's prefix is preferred)",
      );
    });
  });

  describe('On a 400 naming a field', () => {
    it('shows the error at the field and keeps the bar', async () => {
      await open();
      fireEvent.input(screen.getByLabelText('Custom prefix (/64)'), {
        target: { value: 'fe80::/64' },
      });
      put = () => json({ error: 'invalid_request', detail: 'omr.prefix' }, 400);
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await settle();
      expect(screen.getByRole('alert').textContent).toContain('Enter a /64 prefix');
      expect(saveLine().textContent).toBe('');
      expect(bar()).not.toBeNull();
    });
  });

  describe('On Save in flight', () => {
    it('every card, input and peer control is disabled, and enabled again after', async () => {
      await open();
      fireEvent.input(screen.getByLabelText('Hold time (s)'), { target: { value: '30' } });
      let release: (r: Response) => void = () => {};
      put = () => new Promise<Response>((resolve) => (release = resolve));
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await settle();
      const controls = () => [
        screen.getByLabelText('Hold time (s)'),
        screen.getByLabelText('Custom prefix (/64)'),
        screen.getByRole('checkbox'),
        card(/^DHCPv6 PD/),
        card(/^Automatic/),
        screen.getByLabelText('Peer address'),
        screen.getByRole('button', { name: 'Remove' }),
        screen.getByRole('button', { name: 'Add peer' }),
        screen.getByRole('button', { name: 'Save' }),
        screen.getByRole('button', { name: 'Discard changes' }),
      ];
      for (const c of controls()) expect((c as HTMLInputElement).disabled).toBe(true);
      release(json({ error: 'invalid_request', detail: 'omr.mode' }, 400));
      await settle();
      for (const c of controls()) expect((c as HTMLInputElement).disabled).toBe(false);
    });
  });

  describe('On Discard changes', () => {
    it('the draft is the saved settings again and the bar goes', async () => {
      await open();
      fireEvent.click(card(/^RIPng/));
      fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
      expect(pressed(/^BGP/)).toBe('true');
      expect(bar()).toBeNull();
    });
  });

  describe('On GET 503 with the radio gate', () => {
    it('shows the gate line instead of the form', async () => {
      status.value = { ...STATUS, otbr_channel: null, mode: 'NO_RADIO' };
      get = () => json({ error: 'not_started', detail: 'routing is not running' }, 503);
      await open();
      expect(screen.getByText(/No radio is in Thread border router mode/)).toBeTruthy();
      expect(screen.getByRole('link', { name: 'Open Radios' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: /^BGP/ })).toBeNull();
      expect(screen.queryByText(/could not be read/)).toBeNull();
    });
  });

  describe('On a radio fault while /device/routing still answers', () => {
    it('shows the gate line above the form, which stays usable', async () => {
      status.value = { ...STATUS, mode: 'RADIO_FAULT', fault_reason: 'rcp timeout' };
      await open();
      expect(
        screen.getByText(/the radio that runs Thread is unavailable \(rcp timeout\)/),
      ).toBeTruthy();
      expect(pressed(/^BGP/)).toBe('true');
      fireEvent.click(card(/^RIPng/));
      expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
    });
  });

  describe('On GET 503 with the radio gate after a good read', () => {
    it('the form goes away: routing does not run', async () => {
      await open();
      act(() => {
        status.value = { ...STATUS, otbr_channel: null, mode: 'NO_RADIO' };
      });
      get = () => json({ error: 'not_started', detail: 'routing is not running' }, 503);
      await settle(5000);
      expect(screen.getByText(/No radio is in Thread border router mode/)).toBeTruthy();
      expect(screen.queryByRole('button', { name: /^BGP/ })).toBeNull();
      expect(screen.queryByText(/could not be read/)).toBeNull();
    });
  });

  describe('On GET 503 with Thread up', () => {
    it('says the routing state could not be read and keeps the last values', async () => {
      await open();
      get = () => json({ error: 'not_started', detail: 'routing is not running' }, 503);
      await settle(5000);
      expect(
        screen.getByText(
          'The routing state could not be read: Not available now: routing is not running',
        ),
      ).toBeTruthy();
      expect(pressed(/^BGP/)).toBe('true');
    });
  });

  describe('On another operation running', () => {
    it('Save and every control are disabled', async () => {
      await open();
      fireEvent.click(card(/^RIPng/));
      let hold: ReturnType<typeof holdOperation> = null;
      act(() => {
        hold = holdOperation('Firmware install');
      });
      expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(
        true,
      );
      expect((card(/^BGP/) as HTMLButtonElement).disabled).toBe(true);
      act(() => hold?.release());
      expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(
        false,
      );
    });
  });

  describe('On a hostile peer last_error and router_id', () => {
    it('renders them as text', async () => {
      await open(
        withStatus(BGP_STATE, {
          bgp: {
            router_id: '"><img src=x>',
            blocked: null,
            peers: [
              {
                address: '2001:db8:42::1',
                state: 'idle',
                uptime_s: 0,
                last_error: '<script>alert(1)</script>',
                received_dropped: 0,
              },
            ],
          },
        }),
      );
      expect(document.querySelector('main img, img, script')).toBeNull();
      expect(screen.getByText('<script>alert(1)</script>')).toBeTruthy();
      expect((screen.getByLabelText('Router ID (optional)') as HTMLInputElement).placeholder).toBe(
        '"><img src=x> (from IPv4)',
      );
    });
  });
});
