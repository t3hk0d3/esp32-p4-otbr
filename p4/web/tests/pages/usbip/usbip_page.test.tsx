import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onLostWrite } from '../../../src/api/client';
import type { DeviceUsbip } from '../../../src/api/types';
import { UsbipPage } from '../../../src/pages/usbip/usbip_page';
import { usbipState } from '../../../src/pages/usbip/usbip_state';
import { hrefFor } from '../../../src/shell/nav';
import { status } from '../../../src/state/board';
import { holdOperation, operation } from '../../../src/state/operation';
import { STATUS } from '../overview/fixtures';
import {
  ATTACHED,
  BLOCKED,
  EVIL,
  EXPORTABLE,
  HUB,
  NO_DEVICE,
  NOW_S,
  OFF,
  PENDING_OFF,
  START_FAILED,
  UNSUPPORTED,
} from './fixtures';

type Route = (init?: RequestInit) => Response | Promise<Response>;
const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code });

let routes: Record<string, Route>;
let fetchMock: ReturnType<typeof vi.fn>;
let current: DeviceUsbip;

const calls = (path: string, method = 'GET') =>
  fetchMock.mock.calls.filter(
    (c) => String(c[0]) === path && ((c[1] as RequestInit | undefined)?.method ?? 'GET') === method,
  );
const putBodies = () =>
  calls('/device/usbip', 'PUT').map((c) => JSON.parse(String((c[1] as RequestInit).body)));

async function settle(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function open(s: DeviceUsbip = OFF) {
  current = s;
  render(<UsbipPage />);
  await settle();
}

const sw = () => screen.getByRole('switch', { name: 'Export the USB port' });
const save = () =>
  screen.queryByRole('button', { name: 'Save and Reboot' }) as HTMLButtonElement | null;
const line = () => screen.getByTestId('usbip-message');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW_S * 1000);
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  usbipState.status.value = null;
  usbipState.stale.value = '';
  usbipState.line.value = { text: '', tone: 'plain' };
  usbipState.refused.value = null;
  usbipState.saving.value = null;
  status.value = { ...STATUS, uptime_s: 100 };
  current = OFF;
  routes = {
    '/device/usbip': (init) => (init?.method === 'PUT' ? json({ reboot: false }) : json(current)),
    '/device/status': () => json(status.value),
    '/device/network': () => json({}),
    '/device/diag': () => json({ uptime_s: 100 }),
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
});

describe('UsbipPage', () => {
  describe('On load', () => {
    it('polls /device/usbip at once and every 3 s', async () => {
      await open();
      expect(calls('/device/usbip')).toHaveLength(1);
      await settle(3000);
      expect(calls('/device/usbip')).toHaveLength(2);
    });

    it('shows the chip, the switch and its text', async () => {
      await open(ATTACHED);
      expect(screen.getByRole('heading', { name: 'USB/IP', level: 1 })).toBeTruthy();
      expect(screen.getByTestId('usbip-chip').textContent).toBe('Attached');
      expect(sw().getAttribute('aria-checked')).toBe('true');
      expect(
        screen.getByText(/Whatever you plug into the USB-A port is offered on TCP 3240/),
      ).toBeTruthy();
    });

    it('follows the board on the next poll', async () => {
      await open(EXPORTABLE);
      expect(screen.getByTestId('usbip-chip').textContent).toBe('Ready to attach');
      current = ATTACHED;
      await settle(3000);
      expect(screen.getByTestId('usbip-chip').textContent).toBe('Attached');
    });

    it('off hides the cards and the switch is off', async () => {
      await open(OFF);
      expect(sw().getAttribute('aria-checked')).toBe('false');
      for (const name of ['Device on the port', 'Client', 'Since boot', 'How to attach'])
        expect(screen.queryByRole('region', { name })).toBeNull();
    });
  });

  describe('On the notes', () => {
    it('blocked explains why Thread wins, links Radios and hides the reboot note', async () => {
      await open({ ...BLOCKED, pending_reboot: true });
      const note = screen.getByText(/did not start at boot: usb-10c4-ea60-abc123 runs otbr/);
      expect(note).toBeTruthy();
      expect(screen.getByRole('link', { name: 'Open Radios' }).getAttribute('href')).toBe(
        hrefFor('radios'),
      );
      expect(screen.queryByText(/has not rebooted yet/)).toBeNull();
    });

    it('a failed start says why and to reboot', async () => {
      await open(START_FAILED);
      expect(
        screen.getByText('USB/IP failed to start: ESP_ERR_NO_MEM. Reboot the board to try again.'),
      ).toBeTruthy();
      expect(screen.queryByText(/did not start at boot/)).toBeNull();
    });

    it('a pending reboot is said, and goes once the board follows', async () => {
      await open(PENDING_OFF);
      expect(
        screen.getByText(/USB\/IP was turned off but the board has not rebooted yet/),
      ).toBeTruthy();
      expect(screen.getByText(/Turns off at the next reboot/)).toBeTruthy();
      current = ATTACHED;
      await settle(3000);
      expect(screen.queryByText(/has not rebooted yet/)).toBeNull();
    });

    it('the security note names the interface', async () => {
      await open(OFF);
      expect(screen.getByText(/anyone on the management network can take the device/)).toBeTruthy();
      current = { ...OFF, interface: 'single' };
      await settle(3000);
      expect(screen.getByText(/anyone on the Ethernet network can take the device/)).toBeTruthy();
    });
  });

  describe('On the cards', () => {
    it('the device card lists product, maker, ids, speed and bus id', async () => {
      await open(EXPORTABLE);
      const card = screen.getByRole('region', { name: 'Device on the port' });
      expect(within(card).getByText('CP2102N USB to UART Bridge Controller')).toBeTruthy();
      expect(within(card).getByText('Silicon Labs')).toBeTruthy();
      for (const t of [
        '10c4:ea60',
        'abc123',
        'full (12 Mbit/s)',
        '1-1',
        '1 interface · 2 endpoints',
      ])
        expect(within(card).getByText(t)).toBeTruthy();
    });

    it('an unsupported device shows the reason; no client', async () => {
      await open(UNSUPPORTED);
      expect(screen.getByText(/Hubs are not supported/)).toBeTruthy();
      expect(
        within(screen.getByRole('region', { name: 'Client' })).getByText('No client.'),
      ).toBeTruthy();
    });

    it('no device says nothing is plugged in', async () => {
      await open(NO_DEVICE);
      expect(screen.getByText('Nothing is plugged into the USB-A port.')).toBeTruthy();
    });

    it('the client card shows the address and since, with Kick', async () => {
      await open(ATTACHED);
      const card = screen.getByRole('region', { name: 'Client' });
      expect(within(card).getByText('192.168.10.20')).toBeTruthy();
      expect(within(card).getByText('2 h 14 min')).toBeTruthy();
      expect(within(card).getByRole('button', { name: 'Kick' })).toBeTruthy();
    });

    it('since 0 reads unknown', async () => {
      await open({ ...ATTACHED, client: { addr: '192.168.10.20:1', since: 0 } });
      expect(
        within(screen.getByRole('region', { name: 'Client' })).getByText('unknown'),
      ).toBeTruthy();
    });

    it('no client hides Kick', async () => {
      await open(EXPORTABLE);
      const card = screen.getByRole('region', { name: 'Client' });
      expect(within(card).getByText('No computer has attached it yet.')).toBeTruthy();
      expect(within(card).queryByRole('button', { name: 'Kick' })).toBeNull();
    });

    it('the counters card shows the four figures', async () => {
      await open(EXPORTABLE);
      const card = screen.getByRole('region', { name: 'Since boot' });
      expect(card.textContent).toContain('1 refused');
      expect(card.textContent).toContain('11 950');
      expect(card.textContent).toContain('2 errors · 48 cancelled');
      expect(card.textContent).toContain('to device 64 KB');
      expect(card.textContent).toContain('peak 16 KB of 408 KB (reads 256 KB)');
    });

    it('the attach card has the commands, Linux first, and switches system', async () => {
      await open(EXPORTABLE);
      const card = screen.getByRole('region', { name: 'How to attach' });
      expect(card.textContent).toContain('sudo usbip attach -r localhost -b 1-1');
      expect(card.textContent).not.toContain('usbip-win2');
      fireEvent.click(within(card).getByRole('button', { name: 'Windows' }));
      expect(card.textContent).toContain('usbip-win2');
      expect(card.textContent).not.toContain('sudo modprobe');
      fireEvent.click(within(card).getByRole('button', { name: 'Linux' }));
      expect(card.textContent).toContain('sudo modprobe vhci-hcd');
    });
  });

  describe('On a read failure', () => {
    it('says so with the error and keeps the last state', async () => {
      await open(ATTACHED);
      routes['/device/usbip'] = () => json({ error: 'not_started' }, 503);
      await settle(3000);
      expect(
        screen.getByText(/The USB\/IP status could not be read: Not available now/),
      ).toBeTruthy();
      expect(screen.getByTestId('usbip-chip').textContent).toBe('Attached');
      routes['/device/usbip'] = () => json(ATTACHED);
      await settle(60000);
      expect(screen.queryByText(/could not be read/)).toBeNull();
    });
  });

  describe('On a switch click', () => {
    it('stages the change and shows the Save row; sends nothing', async () => {
      await open(OFF);
      fireEvent.click(sw());
      expect(sw().getAttribute('aria-checked')).toBe('true');
      expect(save()).not.toBeNull();
      expect(screen.getByText(/Not saved yet. Save and Reboot restarts the board/)).toBeTruthy();
      expect(calls('/device/usbip', 'PUT')).toHaveLength(0);
    });

    it('a second click unstages', async () => {
      await open(OFF);
      fireEvent.click(sw());
      fireEvent.click(sw());
      expect(save()).toBeNull();
      expect(sw().getAttribute('aria-checked')).toBe('false');
      expect(calls('/device/usbip', 'PUT')).toHaveLength(0);
    });

    it('a poll keeps the staged value', async () => {
      await open(OFF);
      fireEvent.click(sw());
      await settle(10000);
      expect(sw().getAttribute('aria-checked')).toBe('true');
      expect(save()).not.toBeNull();
    });

    it('turning off names what the attached computer loses', async () => {
      await open(ATTACHED);
      fireEvent.click(sw());
      expect(screen.getByText(/loses it/)).toBeTruthy();
    });
  });

  describe('On Save and Reboot answered {reboot:true}', () => {
    it('says it reboots, holds the lock through the wait and ends with Back', async () => {
      routes['/device/usbip'] = (init) =>
        init?.method === 'PUT' ? json({ reboot: true }) : json(current);
      let probes = 0;
      routes['/device/diag'] = () => {
        probes += 1;
        if (probes === 2) throw new Error('down');
        return json({ uptime_s: probes === 1 ? 101 : 3 });
      };
      await open(OFF);
      fireEvent.click(sw());
      fireEvent.click(save() as HTMLButtonElement);
      await settle();
      expect(putBodies()).toEqual([{ enabled: true }]);
      expect(line().textContent).toBe(
        'Saved. The board is rebooting (about 30 s); this page updates when it is back.',
      );
      expect(operation.value).not.toBeNull();
      expect(save()).toBeNull();
      expect((sw() as HTMLButtonElement).disabled).toBe(true);
      const statusBefore = calls('/device/status').length;
      await settle(20000);
      expect(line().textContent).toBe('Back');
      expect(operation.value).toBeNull();
      expect(calls('/device/status').length).toBeGreaterThan(statusBefore);
      expect((sw() as HTMLButtonElement).disabled).toBe(false);
    });

    it('the switch shows the saved value, without the stored-state text, until the board is back', async () => {
      routes['/device/usbip'] = (init) =>
        init?.method === 'PUT' ? json({ reboot: true }) : json(current);
      let probes = 0;
      routes['/device/diag'] = () => {
        probes += 1;
        if (probes === 2) throw new Error('down');
        return json({ uptime_s: probes === 1 ? 101 : 3 });
      };
      await open(OFF);
      fireEvent.click(sw());
      fireEvent.click(save() as HTMLButtonElement);
      await settle();
      expect(sw().getAttribute('aria-checked')).toBe('true');
      expect(screen.queryByText('Off. The USB port belongs to the Radios page.')).toBeNull();
      current = NO_DEVICE;
      await settle(20000);
      expect(line().textContent).toBe('Back');
      expect(sw().getAttribute('aria-checked')).toBe('true');
      expect(screen.getByText(/^On\. Whatever you plug into the USB-A port/)).toBeTruthy();
    });
  });

  describe('On Save answered {reboot:false}', () => {
    it('unstages and reads the state again; no wait', async () => {
      await open(OFF);
      fireEvent.click(sw());
      const before = calls('/device/usbip').length;
      current = PENDING_OFF;
      fireEvent.click(save() as HTMLButtonElement);
      await settle();
      expect(save()).toBeNull();
      expect(calls('/device/usbip').length).toBeGreaterThan(before);
      expect(calls('/device/diag')).toHaveLength(0);
      expect(operation.value).toBeNull();
    });
  });

  describe('On Save answered 409 usb_channel_in_use', () => {
    it('unstages and shows the refused box with the detail and a link to Radios', async () => {
      const detail = 'usb-10c4-ea60-abc123 runs otbr: move it or switch it off first';
      routes['/device/usbip'] = (init) =>
        init?.method === 'PUT' ? json({ error: 'usb_channel_in_use', detail }, 409) : json(current);
      await open(OFF);
      fireEvent.click(sw());
      fireEvent.click(save() as HTMLButtonElement);
      await settle();
      const box = screen.getByTestId('usbip-refused');
      expect(box.textContent).toContain(detail);
      expect(within(box).getByRole('link', { name: 'Radios page' }).getAttribute('href')).toBe(
        hrefFor('radios'),
      );
      expect(sw().getAttribute('aria-checked')).toBe('false');
      expect((sw() as HTMLButtonElement).disabled).toBe(false);
    });

    it('goes away on the next try', async () => {
      let refuse = true;
      routes['/device/usbip'] = (init) =>
        init?.method === 'PUT'
          ? refuse
            ? json({ error: 'usb_channel_in_use', detail: 'x' }, 409)
            : json({ reboot: false })
          : json(current);
      await open(OFF);
      fireEvent.click(sw());
      fireEvent.click(save() as HTMLButtonElement);
      await settle();
      refuse = false;
      fireEvent.click(sw());
      fireEvent.click(save() as HTMLButtonElement);
      await settle();
      expect(screen.queryByTestId('usbip-refused')).toBeNull();
    });
  });

  describe('On Save answered another error', () => {
    it('unstages and shows errorMessage in the line', async () => {
      routes['/device/usbip'] = (init) =>
        init?.method === 'PUT'
          ? json({ error: 'busy', detail: 'an update runs' }, 409)
          : json(current);
      await open(OFF);
      fireEvent.click(sw());
      fireEvent.click(save() as HTMLButtonElement);
      await settle();
      expect(line().textContent).toBe('The device is busy: an update runs');
      expect(screen.queryByTestId('usbip-refused')).toBeNull();
      expect(save()).toBeNull();
    });
  });

  describe('On Save with an answer lost with the login', () => {
    it('says the board may be rebooting', async () => {
      onLostWrite(async () => true);
      routes['/device/usbip'] = (init) => {
        if (init?.method === 'PUT') throw new Error('down');
        return json(current);
      };
      await open(OFF);
      fireEvent.click(sw());
      fireEvent.click(save() as HTMLButtonElement);
      await settle();
      onLostWrite(async () => false);
      expect(line().textContent).toContain('the board needs a login');
      expect(line().textContent).toContain('If the board accepted the change it is rebooting');
    });
  });

  describe('On Save with no answer', () => {
    it('says the board may be rebooting', async () => {
      routes['/device/usbip'] = (init) => {
        if (init?.method === 'PUT') throw new Error('down');
        return json(current);
      };
      await open(OFF);
      fireEvent.click(sw());
      fireEvent.click(save() as HTMLButtonElement);
      await settle();
      expect(line().textContent).toContain(
        ' If the board accepted the change it is rebooting: reload this page in a minute.',
      );
      expect(line().textContent).toContain('No answer from the board');
    });
  });

  describe('On Kick', () => {
    it('PUTs {kick:true} without asking, then reads again', async () => {
      await open(ATTACHED);
      const before = calls('/device/usbip').length;
      fireEvent.click(screen.getByRole('button', { name: 'Kick' }));
      await settle();
      expect(putBodies()).toEqual([{ kick: true }]);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(calls('/device/usbip').length).toBeGreaterThan(before);
    });

    it('shows an error in the line', async () => {
      routes['/device/usbip'] = (init) =>
        init?.method === 'PUT'
          ? json({ error: 'busy', detail: 'an update runs' }, 409)
          : json(current);
      await open(ATTACHED);
      fireEvent.click(screen.getByRole('button', { name: 'Kick' }));
      await settle();
      expect(line().textContent).toContain('an update runs');
    });
  });

  describe('On another operation running', () => {
    it('switch, Save and Kick are disabled', async () => {
      await open(ATTACHED);
      fireEvent.click(sw());
      const hold = holdOperation('Install');
      await settle();
      expect((sw() as HTMLButtonElement).disabled).toBe(true);
      expect((save() as HTMLButtonElement).disabled).toBe(true);
      expect((screen.getByRole('button', { name: 'Kick' }) as HTMLButtonElement).disabled).toBe(
        true,
      );
      act(() => hold?.release());
    });
  });

  describe('On leaving the page during the reboot wait and coming back', () => {
    it('the waiting line is still shown and the controls stay disabled', async () => {
      routes['/device/usbip'] = (init) =>
        init?.method === 'PUT' ? json({ reboot: true }) : json(current);
      await open(OFF);
      fireEvent.click(sw());
      fireEvent.click(save() as HTMLButtonElement);
      await settle();
      act(() => cleanup());
      await settle(1000);
      await open(OFF);
      expect(line().textContent).toContain('The board is rebooting');
      expect((sw() as HTMLButtonElement).disabled).toBe(true);
      expect(sw().getAttribute('aria-checked')).toBe('true');
      await settle(200000);
    });
  });

  describe('On hostile text from the board', () => {
    it('renders it as text', async () => {
      await open({
        ...UNSUPPORTED,
        reason: EVIL,
        device: { ...HUB, product: EVIL, manufacturer: EVIL, serial: EVIL },
      });
      expect(document.querySelector('img')).toBeNull();
      expect(screen.getAllByText(EVIL).length).toBeGreaterThanOrEqual(3);
    });

    it('a hostile blocked reason stays text', async () => {
      await open({ ...BLOCKED, reason: EVIL });
      expect(document.querySelector('img')).toBeNull();
      expect(screen.getByText(new RegExp(EVIL.replace(/[()]/g, '\\$&')))).toBeTruthy();
    });
  });
});
