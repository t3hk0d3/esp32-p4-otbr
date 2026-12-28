import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeviceStatus } from '../../../src/api/types';
import { captureDecode, resetDecode } from '../../../src/pages/capture/capture_decode';
import { CapturePage } from '../../../src/pages/capture/capture_page';
import {
  captureSession,
  type Phase,
  resetSession,
  startCapture,
} from '../../../src/pages/capture/capture_session';
import { hrefFor } from '../../../src/shell/nav';
import { auth } from '../../../src/state/auth';
import { lastAnswerAt, status } from '../../../src/state/board';
import { leave } from '../../../src/state/leave';
import { holdOperation } from '../../../src/state/operation';
import { stubDialog, viewport } from '../../ui/dialog_stub';
import { STATUS } from '../overview/fixtures';

vi.mock('../../../src/pages/capture/capture_session', async (original) => {
  const module = await original<typeof import('../../../src/pages/capture/capture_session')>();
  return { ...module, startCapture: vi.fn(module.startCapture) };
});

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
  resetSession();
  resetDecode();
  viewport();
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
  resetSession();
  resetDecode();
  status.value = null;
  auth.value = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const choose = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const pressed = (name: string) => screen.getByRole('button', { name }).getAttribute('aria-pressed');

describe('capture_page', () => {
  describe('Opened', () => {
    it('requests nothing, from the CDN or the board', async () => {
      await open();
      await settle(20000);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('shows "Load packet analyzer" and no "Start capture"', async () => {
      await open();
      expect(screen.getByRole('heading', { name: 'Packet capture', level: 1 })).toBeTruthy();
      expect(pressed('On this page')).toBe('true');
      expect(pressed('10 min')).toBe('true');
      expect(screen.getByRole('button', { name: 'Load packet analyzer' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Start capture' })).toBeNull();
      expect(screen.queryByRole('link', { name: 'Start capture' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Stop capture' })).toBeNull();
    });

    it("names the Thread network's channel in the empty field", async () => {
      await open({
        ...STATUS,
        thread: { ...STATUS.thread, channel: 15 } as DeviceStatus['thread'],
      });
      expect(screen.getByLabelText('Channel').getAttribute('placeholder')).toBe('auto (15)');
      act(() => {
        status.value = { ...STATUS, thread: null };
      });
      expect(screen.getByLabelText('Channel').getAttribute('placeholder')).toBe('auto');
    });

    it('says what happens to Thread devices', async () => {
      await open();
      expect(
        screen.getByText(
          'The Thread network of this board stops while a capture runs, because the radio only listens. Thread devices may not respond in Home Assistant until it ends. Then they reconnect.',
        ),
      ).toBeTruthy();
    });
  });

  describe('"In a file"', () => {
    it("shows today's download link for the channel and length", async () => {
      await open();
      choose('In a file');
      expect(start().getAttribute('href')).toBe('/device/sniffer.pcap?duration=600');
      expect(start().getAttribute('download')).toBe('sniffer.pcap');
      fireEvent.input(screen.getByLabelText('Channel'), { target: { value: '20' } });
      choose('1 min');
      expect(pressed('1 min')).toBe('true');
      expect(pressed('10 min')).toBe('false');
      expect(start().getAttribute('href')).toBe('/device/sniffer.pcap?channel=20&duration=60');
    });

    it('shows no analyzer box, no keys and no command', async () => {
      await open();
      expect(screen.getByRole('region', { name: 'Keys' })).toBeTruthy();
      choose('In a file');
      expect(screen.queryByTestId('analyzer-box')).toBeNull();
      expect(screen.queryByRole('region', { name: 'Keys' })).toBeNull();
      expect(screen.queryByTestId('capture-command')).toBeNull();
    });
  });

  describe('"In Wireshark"', () => {
    it("shows today's command for the channel and length, once, with its Copy button", async () => {
      await open();
      choose('In Wireshark');
      const text = `curl -N 'http://${location.host}/device/sniffer.pcap?duration=600' | wireshark -k -i -`;
      expect(command().textContent).toContain(text);
      expect(screen.getAllByText(text)).toHaveLength(1);
      expect(screen.getByRole('button', { name: 'Copy' })).toBeTruthy();
      expect(screen.queryByTestId('analyzer-box')).toBeNull();
      expect(screen.queryByRole('link', { name: 'Start capture' })).toBeNull();
      choose('30 s');
      expect(command().textContent).toContain('duration=30');
    });

    it('with the login on, the command has the header and a line says which token', async () => {
      auth.value = { enabled: true, authenticated: true, scope: 'admin' };
      await open();
      choose('In Wireshark');
      expect(command().textContent).toContain("-H 'Authorization: Bearer <token>'");
      expect(screen.getByText(/a token with full control/)).toBeTruthy();
      expect(screen.getByRole('link', { name: 'Security' }).getAttribute('href')).toBe(
        '/ui/security',
      );
    });

    it('replaces the command with a hint for a channel that is not valid', async () => {
      await open();
      choose('In Wireshark');
      fireEvent.input(screen.getByLabelText('Channel'), { target: { value: '30' } });
      expect(command().textContent).toBe(
        'Enter a channel from 11 to 26, or leave it empty, to get the command.',
      );
    });
  });

  describe('Loading failed', () => {
    const fail = () =>
      act(() => {
        captureSession.load.value = {
          state: 'failed',
          failure: { kind: 'unreachable', detail: 'x' },
        };
      });

    it('keeps form and keys usable', async () => {
      await open();
      fail();
      fireEvent.input(screen.getByLabelText('Channel'), { target: { value: '20' } });
      choose('1 min');
      expect((screen.getByLabelText('Channel') as HTMLInputElement).value).toBe('20');
      expect(pressed('1 min')).toBe('true');
      expect(
        (screen.getByRole('button', { name: 'Add Thread key' }) as HTMLButtonElement).disabled,
      ).toBe(false);
    });

    it('"Save to a file instead" switches to "In a file" with the same values, and starts nothing', async () => {
      await open();
      fireEvent.input(screen.getByLabelText('Channel'), { target: { value: '20' } });
      choose('1 min');
      fail();
      fireEvent.click(screen.getByRole('button', { name: 'Save to a file instead' }));
      await settle(7000);
      expect(pressed('In a file')).toBe('true');
      expect(start().getAttribute('href')).toBe('/device/sniffer.pcap?channel=20&duration=60');
      expect(document.activeElement).toBe(start());
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('Analyzer loaded', () => {
    const loaded = (analyzer: 'running' | 'stopped' = 'running') =>
      act(() => {
        captureSession.load.value = { state: 'loaded' };
        captureSession.analyzer.value = analyzer;
      });
    const startButton = () => screen.queryByRole('button', { name: /^Start/ });

    it('offers "Start capture", which starts it with the channel and length', async () => {
      await open();
      loaded();
      fireEvent.input(screen.getByLabelText('Channel'), { target: { value: '20' } });
      choose('1 min');
      fireEvent.click(startButton() as HTMLElement);
      await settle();
      expect(startCapture).toHaveBeenLastCalledWith('20', 60);
    });

    it('says right below "Start capture" what is wrong with the channel, and marks the field', async () => {
      await open();
      loaded();
      const field = screen.getByLabelText('Channel');
      fireEvent.input(field, { target: { value: '30' } });
      expect(field.getAttribute('aria-invalid')).toBeNull();
      fireEvent.click(startButton() as HTMLElement);
      await settle();
      expect(line().textContent).toBe('The channel must be empty or 11 to 26.');
      expect(line().closest('section')).toBe(startButton()?.closest('section'));
      expect(field.getAttribute('aria-invalid')).toBe('true');
      fireEvent.input(field, { target: { value: '20' } });
      expect(field.getAttribute('aria-invalid')).toBeNull();
      expect(line().textContent).toBe('');
    });

    it('has no "Start capture" while the analyzer is stopped', async () => {
      await open();
      loaded('stopped');
      expect(startButton()).toBeNull();
      expect(screen.getByRole('button', { name: 'Restart analyzer' })).toBeTruthy();
    });

    it('says before the start that the page must stay open', async () => {
      await open();
      loaded();
      expect(screen.getByText('Keep this tab open. Closing it ends the capture.')).toBeTruthy();
    });

    it('says on a phone that the screen must stay on too', async () => {
      viewport({ phone: true });
      await open();
      loaded();
      expect(
        screen.getByText(
          'Keep this page open and the screen on. If the phone locks, frames get lost, and Thread can stay off until the time is up.',
        ),
      ).toBeTruthy();
    });

    it('switches the button off while it starts, and says that Thread is stopping', async () => {
      await open();
      loaded();
      routes['/node/dataset/active'] = () => new Promise<Response>(() => {});
      startButton()?.focus();
      fireEvent.click(startButton() as HTMLElement);
      await settle();
      expect(startButton()?.textContent).toBe('Starting…');
      expect(startButton()?.getAttribute('aria-disabled')).toBe('true');
      expect(document.activeElement).toBe(startButton());
      expect(line().textContent).toBe('Starting the capture. Thread is stopping.');
      expect((screen.getByLabelText('Channel') as HTMLInputElement).disabled).toBe(true);
    });

    it('is off while another operation runs', async () => {
      await open();
      loaded();
      const hold = holdOperation('Install');
      await settle();
      fireEvent.click(startButton() as HTMLElement);
      await settle();
      expect(startButton()?.getAttribute('aria-disabled')).toBe('true');
      expect(fetchMock).not.toHaveBeenCalled();
      act(() => hold?.release());
    });
  });

  describe('"1 h"', () => {
    const NOTE =
      'This page keeps at least the newest 20,000 frames, about half an hour on a busy network. To keep every frame, choose "In a file".';
    it('says with "On this page" how many frames the page keeps', async () => {
      await open();
      expect(screen.queryByText(NOTE)).toBeNull();
      choose('1 h');
      expect(screen.getByText(NOTE)).toBeTruthy();
      choose('In a file');
      expect(screen.queryByText(NOTE)).toBeNull();
    });
  });

  describe('On an invalid channel typed', () => {
    it('blocks Start with a message', async () => {
      await open();
      choose('In a file');
      fireEvent.input(screen.getByLabelText('Channel'), { target: { value: '30' } });
      expect(click(start()).defaultPrevented).toBe(true);
      await settle();
      expect(line().textContent).toBe('The channel must be empty or 11 to 26.');
    });
  });

  describe('On Start while startBlock returns text', () => {
    it('prevents the click and shows the text as an error', async () => {
      await open({ ...STATUS, mode: 'RADIO_FAULT' });
      choose('In a file');
      expect(click(start()).defaultPrevented).toBe(true);
      await settle();
      expect(line().textContent).toBe('The border router is not running (RADIO_FAULT).');
    });
  });

  describe('On a valid Start', () => {
    it('lets the download start and says so', async () => {
      await open();
      choose('In a file');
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
      choose('In a file');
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
      choose('In a file');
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
      choose('In a file');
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
      choose('In a file');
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
    it('says that a radio fault ended the last capture', async () => {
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

  describe('leaving is asked', () => {
    const during = (phase: Phase, held: number, unsaved = true) => {
      captureSession.phase.value = phase;
      captureSession.unsaved.value = unsaved;
      captureDecode.counts.value = { ...captureDecode.counts.peek(), held };
    };
    const go = vi.fn();
    const ask = async () => {
      await act(async () => leave(go));
      return screen.queryByRole('dialog');
    };
    beforeEach(() => {
      stubDialog();
      go.mockClear();
    });
    afterEach(() => {
      resetSession();
      resetDecode();
    });

    it.each([
      [
        'capturing',
        4310,
        'Stop the capture?',
        'Leaving this page stops the capture and discards its 4,310 frames.',
      ],
      [
        'capturing',
        1,
        'Stop the capture?',
        'Leaving this page stops the capture and discards its 1 frame.',
      ],
      ['capturing', 0, 'Stop the capture?', 'Leaving this page stops the capture.'],
      ['starting', 0, 'Stop the capture?', 'Leaving this page stops the capture.'],
      ['ended', 4310, 'Leave without saving?', 'The 4,310 frames on this page are not saved.'],
      ['ended', 1, 'Leave without saving?', 'The 1 frame on this page is not saved.'],
    ] as const)('while %s with %i frames says "%s"', async (phase, held, title, text) => {
      during(phase, held, held > 0);
      await open();
      const dialog = (await ask()) as HTMLElement;
      expect(within(dialog).getByRole('heading').textContent).toBe(title);
      expect(within(dialog).getByText(text)).toBeTruthy();
      // The browser gives focus to the first button.
      const names = within(dialog)
        .getAllByRole('button')
        .map((b) => b.textContent);
      expect(names).toEqual(['Stay', ...(held > 0 ? ['Save .pcap'] : []), 'Leave and discard']);
      expect(go).not.toHaveBeenCalled();
    });

    it('"Stay" closes it, "Leave and discard" goes', async () => {
      during('capturing', 5);
      await open();
      await ask();
      fireEvent.click(screen.getByRole('button', { name: 'Stay' }));
      await settle();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(captureSession.phase.value).toBe('capturing');
      await ask();
      fireEvent.click(screen.getByRole('button', { name: 'Leave and discard' }));
      await settle();
      expect(go).toHaveBeenCalledTimes(1);
      expect(captureSession.phase.value).toBe('none');
    });

    it.each([
      ['none', 0, false],
      ['ended', 5, false],
      ['ended', 0, true],
    ] as const)('not while %s with %i frames, unsaved: %s', async (phase, held, unsaved) => {
      during(phase, held, unsaved);
      await open();
      expect(await ask()).toBeNull();
      expect(go).toHaveBeenCalledTimes(1);
    });
  });
});
