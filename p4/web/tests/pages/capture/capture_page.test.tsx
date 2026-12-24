import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeviceStatus } from '../../../src/api/types';
import { CapturePage } from '../../../src/pages/capture/capture_page';
import { captureState } from '../../../src/pages/capture/capture_state';
import { hrefFor } from '../../../src/shell/nav';
import { auth } from '../../../src/state/auth';
import { lastAnswerAt, status } from '../../../src/state/board';
import { holdOperation } from '../../../src/state/operation';
import { STATUS } from '../overview/fixtures';

const ACTIVE: DeviceStatus = {
  ...STATUS,
  mode: 'SNIFFER',
  sniffer: {
    active: true,
    ended_by_fault: false,
    channel: 15,
    frames: 1284,
    drops: 2,
    elapsed_s: 42,
    duration_s: 60,
  },
};

type Route = (init?: RequestInit) => Response | Promise<Response>;
const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code });
let routes: Record<string, Route>;
let fetchMock: ReturnType<typeof vi.fn>;
let board: DeviceStatus;

const calls = (path: string, method = 'GET') =>
  fetchMock.mock.calls.filter(
    (c) => String(c[0]) === path && ((c[1] as RequestInit | undefined)?.method ?? 'GET') === method,
  );

async function settle(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function open(s: DeviceStatus | null = STATUS) {
  status.value = s;
  lastAnswerAt.value = performance.now(); // the store's answer just arrived
  if (s) board = s;
  render(<CapturePage />);
  await settle();
}

const start = () => screen.getByRole('link', { name: 'Start capture' }) as HTMLAnchorElement;
const line = () => screen.getByTestId('capture-message');
const command = () => {
  const box = screen.getByTestId('capture-command');
  return box.querySelector('code') ?? box;
};
const click = (el: Element) => {
  const ev = new MouseEvent('click', { bubbles: true, cancelable: true });
  el.dispatchEvent(ev);
  return ev;
};

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  captureState.line.value = { text: '', tone: 'plain' };
  captureState.startedAt.value = null;
  board = STATUS;
  routes = {
    '/device/status': () => json(board),
    '/device/sniffer': () => json({}),
  };
  fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
    const route = routes[path];
    return route ? route(init) : json({ error: 'not_found' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  act(() => cleanup());
  status.value = null;
  auth.value = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('CapturePage', () => {
  describe('On status idle', () => {
    it('shows the idle card with 1 min chosen and the capture URL as the link', async () => {
      await open();
      expect(screen.getByRole('heading', { name: 'Packet capture', level: 1 })).toBeTruthy();
      expect(screen.getByRole('button', { name: '1 min' }).getAttribute('aria-pressed')).toBe(
        'true',
      );
      expect(start().getAttribute('href')).toBe('/device/sniffer.pcap?duration=60');
      expect(start().getAttribute('download')).toBe('sniffer.pcap');
      expect(command().textContent).toBe(
        `curl -N 'http://${location.host}/device/sniffer.pcap?duration=60' | wireshark -k -i -`,
      );
      expect(screen.queryByRole('button', { name: 'Stop capture' })).toBeNull();
    });

    it('shows the Wireshark command once, with its Copy button', async () => {
      await open();
      const text = `curl -N 'http://${location.host}/device/sniffer.pcap?duration=60' | wireshark -k -i -`;
      expect(screen.getAllByText(text)).toHaveLength(1);
      expect(screen.getByRole('button', { name: 'Copy' })).toBeTruthy();
    });

    it('with the login on, the command has the header and a line says which token', async () => {
      auth.value = { enabled: true, authenticated: true, scope: 'admin' };
      await open();
      expect(command().textContent).toContain("-H 'Authorization: Bearer <token>'");
      expect(screen.getByText(/a token with full control/)).toBeTruthy();
      expect(screen.getByRole('link', { name: 'Security' }).getAttribute('href')).toBe(
        '/ui/security',
      );
    });

    it('a length choice updates the link and the command', async () => {
      await open();
      fireEvent.click(screen.getByRole('button', { name: '10 min' }));
      expect(screen.getByRole('button', { name: '10 min' }).getAttribute('aria-pressed')).toBe(
        'true',
      );
      expect(screen.getByRole('button', { name: '1 min' }).getAttribute('aria-pressed')).toBe(
        'false',
      );
      expect(start().getAttribute('href')).toBe('/device/sniffer.pcap?duration=600');
      expect(command().textContent).toContain('duration=600');
    });

    it('a typed channel goes into the link', async () => {
      await open();
      fireEvent.input(screen.getByLabelText('Channel'), { target: { value: '20' } });
      expect(start().getAttribute('href')).toBe('/device/sniffer.pcap?channel=20&duration=60');
    });

    it('sends nothing but the store refresh it needs (no polling of its own)', async () => {
      await open();
      await settle(20000);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('On an invalid channel typed', () => {
    it('replaces the command with a hint and blocks Start with a message', async () => {
      await open();
      const ch = screen.getByLabelText('Channel');
      fireEvent.input(ch, { target: { value: '15' } });
      expect(command().textContent).toContain('channel=15');
      fireEvent.input(ch, { target: { value: '30' } });
      expect(command().textContent).toBe(
        'Enter a channel from 11 to 26, or leave it empty, to get the command.',
      );
      expect(click(start()).defaultPrevented).toBe(true);
      await settle();
      expect(line().textContent).toBe('The channel must be empty or 11 to 26.');
    });
  });

  describe('On Start while startBlock returns text', () => {
    it('prevents the click and shows the text as an error', async () => {
      await open({ ...STATUS, mode: 'RADIO_FAULT' });
      expect(click(start()).defaultPrevented).toBe(true);
      await settle();
      expect(line().textContent).toBe('The border router is not running (RADIO_FAULT).');
    });
  });

  describe('On a valid Start', () => {
    it('lets the download start and says so', async () => {
      await open();
      fireEvent.input(screen.getByLabelText('Channel'), { target: { value: '20' } });
      fireEvent.click(screen.getByRole('button', { name: '10 min' }));
      const ev = click(start());
      expect(ev.defaultPrevented).toBe(false);
      expect(start().getAttribute('href')).toBe('/device/sniffer.pcap?channel=20&duration=600');
      await settle();
      expect(line().textContent).toBe(
        'Starting the capture: your browser saves sniffer.pcap as the frames arrive.',
      );
    });

    it('refreshes the store 1.5 s and 5.5 s later', async () => {
      await open();
      click(start());
      await settle(1400);
      expect(calls('/device/status')).toHaveLength(0);
      await settle(100);
      expect(calls('/device/status')).toHaveLength(1);
      await settle(4000);
      expect(calls('/device/status')).toHaveLength(2);
    });
  });

  describe('On sniffer.active seen within 5 s of Start', () => {
    it('says the capture runs', async () => {
      await open();
      click(start());
      board = ACTIVE;
      await settle(7000);
      expect(line().textContent).toBe(
        'Capture running: your browser saves sniffer.pcap as the frames arrive.',
      );
    });
  });

  describe('On no active capture 5 s after Start', () => {
    it('says the board did not start it', async () => {
      await open();
      click(start());
      await settle(7000);
      expect(line().textContent).toBe(
        'The board did not start the capture (it may be busy, or it has no Thread network to take the channel from). The downloaded file holds its answer.',
      );
      expect(line().querySelector('[data-tone="error"]')).not.toBeNull();
    });
  });

  describe('On status SNIFFER', () => {
    it('shows the running card', async () => {
      await open(ACTIVE);
      const card = screen.getByRole('region', { name: 'Capturing on channel 15' });
      expect(within(card).getByText('0:18')).toBeTruthy();
      expect(within(card).getByText('1284')).toBeTruthy();
      expect(within(card).getByText('2')).toBeTruthy();
      expect(screen.queryByRole('link', { name: 'Start capture' })).toBeNull();
    });

    it('counts the time left down each second between store answers', async () => {
      await open(ACTIVE);
      await settle(3000);
      expect(screen.getByText('0:15')).toBeTruthy();
    });

    it('blocks Start while a capture runs', async () => {
      await open(STATUS);
      act(() => {
        status.value = { ...STATUS, mode: 'SNIFFER' };
      });
      expect(click(start()).defaultPrevented).toBe(true);
      await settle();
      expect(line().textContent).toContain('already running');
    });
  });

  describe('On Stop', () => {
    it('DELETEs /device/sniffer, says so and refreshes the store', async () => {
      await open(ACTIVE);
      board = STATUS;
      fireEvent.click(screen.getByRole('button', { name: 'Stop capture' }));
      await settle();
      expect(calls('/device/sniffer', 'DELETE')).toHaveLength(1);
      expect(line().textContent).toBe('Capture stopped.');
      expect(calls('/device/status')).toHaveLength(1);
    });

    it('shows errorMessage on a refusal', async () => {
      routes['/device/sniffer'] = () => json({ error: 'not_found' }, 404);
      await open(ACTIVE);
      fireEvent.click(screen.getByRole('button', { name: 'Stop capture' }));
      await settle();
      expect(line().textContent).toBe('Request failed (HTTP 404): not_found');
    });

    it('is disabled while another operation runs', async () => {
      await open(ACTIVE);
      const hold = holdOperation('Install');
      await settle();
      expect(
        (screen.getByRole('button', { name: 'Stop capture' }) as HTMLButtonElement).disabled,
      ).toBe(true);
      act(() => hold?.release());
    });
  });

  describe('On ended_by_fault while idle', () => {
    it('says the last capture was ended by a radio fault', async () => {
      await open({ ...STATUS, sniffer: { active: false, ended_by_fault: true } });
      expect(screen.getByText('The last capture was ended by a radio fault.')).toBeTruthy();
    });
  });

  describe('On the radio in fault or Thread stopped', () => {
    it('shows the Thread notice with a link to Radios', async () => {
      await open({ ...STATUS, mode: 'RADIO_FAULT', fault_reason: 'radio unplugged' });
      expect(
        screen.getByText(
          /No radio in OTBR mode: the radio that runs Thread is unavailable \(radio unplugged\)\./,
        ),
      ).toBeTruthy();
      expect(screen.getByRole('link', { name: 'Open Radios' }).getAttribute('href')).toBe(
        hrefFor('radios'),
      );
    });
  });
});
