import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeviceLogging } from '../../../src/api/types';
import { LogsPage } from '../../../src/pages/logs/logs_page';
import { resetSettings } from '../../../src/pages/logs/settings_store';
import { FakeSocket, settings } from './fixtures';

let board: DeviceLogging;
let getStatus: number;
let fetchMock: ReturnType<typeof vi.fn>;
let clip: string[];

const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code });
const puts = () =>
  fetchMock.mock.calls
    .filter((c) => (c[1] as RequestInit | undefined)?.method === 'PUT')
    .map((c) => JSON.parse(String((c[1] as RequestInit).body)));

async function settle(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function open(r: DeviceLogging = board) {
  board = r;
  render(<LogsPage />);
  await settle();
}

const select = (name: string) => screen.getByRole('combobox', { name }) as HTMLSelectElement;
const options = (el: HTMLSelectElement) => [...el.options].map((o) => o.value);
const sock = () => FakeSocket.all.at(-1) as FakeSocket;
const out = () => screen.getByRole('log', { name: 'Live log' });
const rows = () => [...out().children] as HTMLElement[];

async function connected() {
  fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
  sock().open();
  await settle(50);
}

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  resetSettings();
  FakeSocket.all = [];
  vi.stubGlobal('WebSocket', FakeSocket);
  board = settings();
  getStatus = 200;
  clip = [];
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: async (t: string) => void clip.push(t) },
    configurable: true,
  });
  fetchMock = vi.fn(async (_path: string, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      const body = JSON.parse(String(init.body));
      if (body.components) board = { ...board, components: body.components };
      if (body.channels) {
        const ch = structuredClone(board.channels);
        for (const [n, v] of Object.entries(body.channels)) Object.assign(ch[n as 'uart'], v);
        board = { ...board, channels: ch };
      }
      return json(board);
    }
    return getStatus === 200 ? json(board) : json({ error: 'x' }, getStatus);
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  act(() => cleanup());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('LogsPage', () => {
  describe('On load', () => {
    it('GETs /device/logging once and nothing else', async () => {
      await open();
      await settle(30000);
      expect(fetchMock.mock.calls.map((c) => String(c[0]))).toEqual(['/device/logging']);
    });

    it('folds both cards closed with their summaries', async () => {
      await open();
      const ch = screen.getByRole('button', { name: /Channels/ });
      expect(ch.getAttribute('aria-expanded')).toBe('false');
      expect(ch.textContent).toContain(
        'UART Info · USB-JTAG Off · Syslog Warning → 192.168.1.10:514',
      );
      const cp = screen.getByRole('button', { name: /Components/ });
      expect(cp.getAttribute('aria-expanded')).toBe('false');
      expect(cp.textContent).toContain('everything else Info · ziggurat Debug');
      expect(screen.queryByRole('combobox', { name: 'UART level' })).toBeNull();
    });

    it('a fold opens on click and closes on a second', async () => {
      await open();
      const ch = screen.getByRole('button', { name: /Channels/ });
      fireEvent.click(ch);
      expect(ch.getAttribute('aria-expanded')).toBe('true');
      fireEvent.click(ch);
      expect(ch.getAttribute('aria-expanded')).toBe('false');
    });

    it('shows each channel level, the target and the status', async () => {
      await open();
      fireEvent.click(screen.getByRole('button', { name: /Channels/ }));
      expect(select('UART level').value).toBe('info');
      expect(select('USB-JTAG level').value).toBe('off');
      expect(select('Syslog level').value).toBe('warning');
      expect((screen.getByLabelText('Syslog target') as HTMLInputElement).value).toBe(
        '192.168.1.10',
      );
      for (const t of ['active', 'no host', 'sending']) expect(screen.getByText(t)).toBeTruthy();
    });

    it('starts the live card disconnected without a socket', async () => {
      await open();
      expect(screen.getByText('Disconnected')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Connect' })).toBeTruthy();
      expect(FakeSocket.all).toHaveLength(0);
    });

    it('a 403 says the interface does not serve the device API', async () => {
      getStatus = 403;
      await open();
      expect(screen.getByText(/does not serve the device API/)).toBeTruthy();
    });
  });

  describe('On max_level below verbose', () => {
    it('level menus stop at max_level and the ceiling hint shows', async () => {
      await open({ ...settings(), max_level: 'info' });
      fireEvent.click(screen.getByRole('button', { name: /Channels/ }));
      fireEvent.click(screen.getByRole('button', { name: /Components/ }));
      const upToInfo = ['off', 'error', 'warning', 'info'];
      expect(options(select('UART level'))).toEqual(upToInfo);
      expect(options(select('Level of ziggurat'))).toEqual(upToInfo);
      expect(options(select('Level of the new component'))).toEqual(upToInfo);
      expect(select('Level of the new component').value).toBe('info');
      expect(options(select('Level'))).toEqual(['error', 'warning', 'info']);
      expect(
        screen.getByText('This firmware logs up to Info; Debug and Verbose need a test build.'),
      ).toBeTruthy();
    });

    it('a test build offers every level without the hint', async () => {
      await open();
      fireEvent.click(screen.getByRole('button', { name: /Channels/ }));
      fireEvent.click(screen.getByRole('button', { name: /Components/ }));
      expect(options(select('UART level'))).toHaveLength(6);
      expect(select('Level of the new component').value).toBe('debug');
      expect(screen.queryByText(/This firmware logs up to/)).toBeNull();
    });
  });

  describe('On a channel level change', () => {
    it('PUTs only that field and the summary follows the reply', async () => {
      await open();
      fireEvent.click(screen.getByRole('button', { name: /Channels/ }));
      fireEvent.change(select('USB-JTAG level'), { target: { value: 'error' } });
      await settle();
      expect(puts()).toEqual([{ channels: { jtag: { level: 'error' } } }]);
      expect(screen.getByRole('button', { name: /Channels/ }).textContent).toContain(
        'UART Info · USB-JTAG Error',
      );
    });

    it('a refused PUT names the field and puts the control back', async () => {
      await open();
      fetchMock.mockImplementationOnce(async () =>
        json({ error: 'invalid_request', detail: 'channels.uart.level' }, 400),
      );
      fireEvent.click(screen.getByRole('button', { name: /Channels/ }));
      fireEvent.change(select('UART level'), { target: { value: 'debug' } });
      await settle();
      expect(screen.getByText('Request failed (HTTP 400): channels.uart.level')).toBeTruthy();
      expect(select('UART level').value).toBe('info');
    });
  });

  describe('On the syslog target', () => {
    it('an invalid target is flagged while typing and never sent', async () => {
      await open();
      fireEvent.click(screen.getByRole('button', { name: /Channels/ }));
      const t = screen.getByLabelText('Syslog target') as HTMLInputElement;
      fireEvent.input(t, { target: { value: 'fd00::1:514' } });
      expect(t.getAttribute('aria-invalid')).toBe('true');
      expect(screen.getByText(/Not a host\[:port\]/)).toBeTruthy();
      fireEvent.change(t);
      await settle();
      expect(puts()).toEqual([]);
    });

    it('a valid target is PUT on change with nothing else', async () => {
      await open();
      fireEvent.click(screen.getByRole('button', { name: /Channels/ }));
      const t = screen.getByLabelText('Syslog target') as HTMLInputElement;
      fireEvent.input(t, { target: { value: 'logs.lan:1514' } });
      expect(t.getAttribute('aria-invalid')).toBe('false');
      fireEvent.change(t);
      await settle();
      expect(puts()).toEqual([{ channels: { syslog: { target: 'logs.lan:1514' } } }]);
    });

    it('a refused target snaps back to the board value', async () => {
      await open();
      fetchMock.mockImplementationOnce(async () =>
        json({ error: 'invalid_request', detail: 'channels.syslog.target' }, 400),
      );
      fireEvent.click(screen.getByRole('button', { name: /Channels/ }));
      const t = screen.getByLabelText('Syslog target') as HTMLInputElement;
      fireEvent.input(t, { target: { value: 'logs.lan:1514' } });
      fireEvent.change(t);
      t.blur();
      await settle();
      expect(t.value).toBe('192.168.1.10');
    });

    it('an emptied target is PUT as empty', async () => {
      await open();
      fireEvent.click(screen.getByRole('button', { name: /Channels/ }));
      const t = screen.getByLabelText('Syslog target') as HTMLInputElement;
      fireEvent.input(t, { target: { value: '' } });
      fireEvent.change(t);
      await settle();
      expect(puts()).toEqual([{ channels: { syslog: { target: '' } } }]);
    });
  });

  describe('On components', () => {
    async function openComponents(r?: DeviceLogging) {
      await open(r);
      fireEvent.click(screen.getByRole('button', { name: /Components/ }));
    }

    it('lists the default and each override; suggests the known tags without one', async () => {
      await openComponents();
      expect(select('Level of everything else').value).toBe('info');
      expect(select('Level of ziggurat').value).toBe('debug');
      const list = document.getElementById(
        (screen.getByLabelText('Component to add') as HTMLInputElement).getAttribute('list') ?? '',
      );
      expect([...(list?.querySelectorAll('option') ?? [])].map((o) => o.value)).toEqual([
        'radio_mux',
        'zigbee',
        'OPENTHREAD',
      ]);
    });

    it('changing the default PUTs the whole set', async () => {
      await openComponents();
      fireEvent.change(select('Level of everything else'), { target: { value: 'warning' } });
      await settle();
      expect(puts()).toEqual([{ components: { '*': 'warning', ziggurat: 'debug' } }]);
    });

    it('removing an override PUTs the set without it', async () => {
      await openComponents();
      fireEvent.click(screen.getByRole('button', { name: 'Remove ziggurat' }));
      await settle();
      expect(puts()).toEqual([{ components: { '*': 'info' } }]);
      expect(screen.queryByRole('combobox', { name: 'Level of ziggurat' })).toBeNull();
    });

    it('Add PUTs the tag at the chosen level and clears the field', async () => {
      await openComponents();
      const input = screen.getByLabelText('Component to add') as HTMLInputElement;
      fireEvent.input(input, { target: { value: 'zigbee' } });
      fireEvent.change(select('Level of the new component'), { target: { value: 'error' } });
      fireEvent.click(screen.getByRole('button', { name: 'Add' }));
      await settle();
      expect(puts()).toEqual([{ components: { '*': 'info', ziggurat: 'debug', zigbee: 'error' } }]);
      expect(input.value).toBe('');
    });

    it('Add with an invalid tag says why and sends nothing', async () => {
      await openComponents();
      fireEvent.input(screen.getByLabelText('Component to add'), {
        target: { value: 'has space' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Add' }));
      await settle();
      expect(puts()).toEqual([]);
      expect(
        screen.getByText('A component is the log tag: up to 23 characters, no spaces or quotes.'),
      ).toBeTruthy();
    });

    it('Add over 32 components says why and sends nothing', async () => {
      const components: Record<string, string> = { '*': 'info' };
      for (let i = 0; i < 32; i++) components[`t${i}`] = 'debug';
      await openComponents({ ...settings(), components });
      fireEvent.input(screen.getByLabelText('Component to add'), { target: { value: 'extra' } });
      fireEvent.click(screen.getByRole('button', { name: 'Add' }));
      await settle();
      expect(puts()).toEqual([]);
      expect(screen.getByText('Up to 32 components can have their own level.')).toBeTruthy();
    });
  });

  describe('On the live view', () => {
    it('Connect opens the socket at the chosen level and shows Connected', async () => {
      await open();
      fireEvent.change(select('Level'), { target: { value: 'debug' } });
      await connected();
      expect(sock().url).toBe(`ws://${location.host}/device/logging/ws?level=debug`);
      expect(screen.getByText('Connected')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Disconnect' })).toBeTruthy();
      expect(out().textContent).toContain('# Connected');
    });

    it('lines carry their level; notices are notices', async () => {
      await open();
      await connected();
      sock().recv('E (1) a: x');
      sock().recv('# dropped 3 lines');
      await settle(50);
      expect(rows()[1]?.getAttribute('data-level')).toBe('error');
      expect(rows()[2]?.getAttribute('data-notice')).toBe('true');
    });

    it('a hostile log line renders as text', async () => {
      await open();
      await connected();
      sock().recv('I (1) a: <img src=x onerror=alert(1)>');
      await settle(50);
      expect(out().querySelector('img')).toBeNull();
      expect(out().textContent).toContain('<img src=x onerror=alert(1)>');
    });

    it('the filter shows matching lines and notices; the count says so', async () => {
      await open();
      await connected();
      for (const l of ['I (1) zigbee: up', 'I (2) radio: x', 'I (3) zigbee: down', 'I (4) b: y'])
        sock().recv(l);
      await settle(50);
      fireEvent.input(screen.getByLabelText('Filter lines'), { target: { value: 'ZIG' } });
      await settle(150);
      expect(rows()).toHaveLength(3);
      expect(screen.getByText('3 of 5 lines')).toBeTruthy();
      fireEvent.input(screen.getByLabelText('Filter lines'), { target: { value: '' } });
      await settle(150);
      expect(rows()).toHaveLength(5);
    });

    it('Clear empties the view', async () => {
      await open();
      await connected();
      fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
      await settle();
      expect(rows()).toHaveLength(0);
      expect(screen.getByText('0 lines')).toBeTruthy();
    });

    it('Copy all copies every line, the filter ignored; the button says Copied for 2 s', async () => {
      await open();
      await connected();
      sock().recv('I (1) a: one');
      sock().recv('I (2) b: two');
      await settle(50);
      fireEvent.input(screen.getByLabelText('Filter lines'), { target: { value: 'two' } });
      await settle(150);
      fireEvent.click(screen.getByRole('button', { name: 'Copy all' }));
      await settle();
      expect(clip[0]?.split('\n').slice(1)).toEqual(['I (1) a: one', 'I (2) b: two']);
      expect(screen.getByRole('button', { name: 'Copied' })).toBeTruthy();
      await settle(2000);
      expect(screen.getByRole('button', { name: 'Copy all' })).toBeTruthy();
    });

    it('Pause keeps lines arriving and says paused; Resume goes on', async () => {
      await open();
      await connected();
      fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
      sock().recv('I (1) a: one');
      await settle(50);
      expect(rows()).toHaveLength(2);
      expect(screen.getByText('2 lines · paused')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
      expect(screen.getByText('2 lines')).toBeTruthy();
    });

    it('Disconnect closes the socket and keeps the lines; no reconnect', async () => {
      await open();
      await connected();
      sock().recv('I (1) zigbee: up');
      await settle(50);
      fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
      await settle(10000);
      expect(sock().closedWith).toBe(1000);
      expect(out().textContent).toContain('zigbee: up');
      expect(screen.getByRole('button', { name: 'Connect' })).toBeTruthy();
      expect(FakeSocket.all).toHaveLength(1);
    });

    it('a level change while connected is sent as a text frame', async () => {
      await open();
      await connected();
      fireEvent.change(select('Level'), { target: { value: 'warning' } });
      expect(sock().sent).toEqual(['{"level":"warning"}']);
    });

    it('leaving the page closes the socket', async () => {
      await open();
      await connected();
      act(() => cleanup());
      expect(sock().closedWith).toBe(1000);
    });
  });

  describe('On Fullscreen', () => {
    it('enters and leaves with the button, leaves with Escape, ignores other keys', async () => {
      await open();
      const card = screen.getByRole('region', { name: 'Live' });
      fireEvent.click(screen.getByRole('button', { name: '⛶ Fullscreen' }));
      expect(card.getAttribute('data-fullscreen')).toBe('true');
      fireEvent.click(screen.getByRole('button', { name: 'Exit fullscreen' }));
      expect(card.getAttribute('data-fullscreen')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: '⛶ Fullscreen' }));
      fireEvent.keyDown(document, { key: 'a' });
      expect(card.getAttribute('data-fullscreen')).toBe('true');
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(card.getAttribute('data-fullscreen')).toBeNull();
    });
  });

  describe('On a hostile component tag from the board', () => {
    it('renders as text', async () => {
      await open({ ...settings(), components: { '*': 'info', '<b>x</b>': 'debug' } });
      fireEvent.click(screen.getByRole('button', { name: /Components/ }));
      expect(within(document.body).queryByText('x', { selector: 'b' })).toBeNull();
      expect(screen.getAllByText('<b>x</b>').length).toBeGreaterThan(0);
    });
  });
});
