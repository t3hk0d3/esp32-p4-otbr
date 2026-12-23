import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeviceStatus } from '../../../src/api/types';
import { ConsolePage } from '../../../src/pages/console/console_page';
import { status } from '../../../src/state/board';
import { stubDialog } from '../../ui/dialog_stub';
import { FakeSocket } from '../logs/fixtures';

const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code });
const STATUS: DeviceStatus = {
  mode: 'BR_RUNNING',
  app: { version: '0.7.0', slot: 0 },
  zigbee_channel: null,
  otbr_channel: 'builtin-c6',
  fault_reason: null,
  thread: null,
};
const GREETING = '# Connected to esp-otbr-d2cafc (OpenThread x, router 0x7800)';

let consoleState: { enabled: boolean; session: null | { peer: string; since_s: number } };
let fetchMock: ReturnType<typeof vi.fn>;

const sock = (i = -1) => FakeSocket.all.at(i) as FakeSocket;
const puts = () =>
  fetchMock.mock.calls
    .filter((c) => (c[1] as RequestInit | undefined)?.method === 'PUT')
    .map((c) => JSON.parse(String((c[1] as RequestInit).body)));

async function settle(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}
async function open() {
  const view = render(<ConsolePage />);
  await settle();
  return view;
}
/** Opens the page with the console on and free, and takes the greeting. */
async function connected() {
  const view = await open();
  act(() => {
    sock().open();
    sock().recv(GREETING);
  });
  return view;
}
const input = () => screen.getByLabelText('Command') as HTMLInputElement;
const output = () => screen.getByRole('log', { name: 'Console output' });
const rowTexts = () => [...output().children].map((r) => r.textContent);
const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;
const pill = () => screen.getByTestId('console-pill').textContent;
const dialog = () => screen.queryByRole('dialog');
const recv = (text: string) => act(() => sock().recv(text));
const type = (value: string) => fireEvent.input(input(), { target: { value } });
const submit = () => fireEvent.submit(input().closest('form') as HTMLFormElement);

beforeEach(() => {
  vi.useFakeTimers();
  stubDialog();
  FakeSocket.all = [];
  status.value = STATUS;
  consoleState = { enabled: true, session: null };
  fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/node') return json({ networkName: 'ha-thread-bbc1' });
    if (path === '/device/console') {
      if (init?.method === 'PUT')
        consoleState = { ...consoleState, enabled: JSON.parse(String(init.body)).enabled };
      return json(consoleState);
    }
    return json({ error: 'not_found' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('WebSocket', FakeSocket);
});
afterEach(() => {
  act(() => cleanup());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('ConsolePage', () => {
  describe('On load with the console on', () => {
    it('connects and shows the pill "Connected" after the greeting; the input is enabled', async () => {
      await open();
      expect(screen.getByRole('heading', { level: 1, name: 'Console' })).toBeTruthy();
      expect(FakeSocket.all).toHaveLength(1);
      expect(sock().url).toBe(`ws://${location.host}/device/console/ws`);
      expect(pill()).toBe('Connecting');
      expect(input().disabled).toBe(true);
      act(() => {
        sock().open();
        sock().recv(GREETING);
      });
      expect(pill()).toBe('Connected');
      expect(input().disabled).toBe(false);
      expect(button('Disconnect')).toBeTruthy();
      expect(rowTexts()).toEqual([GREETING]);
      expect(screen.queryByText(/The console is off/)).toBeNull();
    });
  });

  describe('On load with the console off', () => {
    it('shows the off card, the pill "Off" and a disabled input', async () => {
      consoleState.enabled = false;
      await open();
      expect(
        screen.getByText(
          'The console is off. While it is on, anyone who can open this page can run OpenThread commands on the board.',
        ),
      ).toBeTruthy();
      expect(pill()).toBe('Off');
      expect(input().disabled).toBe(true);
      expect(FakeSocket.all).toHaveLength(0);
      expect(screen.queryByRole('button', { name: 'Turn the console off' })).toBeNull();
    });
  });

  describe('On "Turn the console on"', () => {
    it('PUTs {enabled: true} and connects', async () => {
      consoleState.enabled = false;
      await open();
      fireEvent.click(button('Turn the console on'));
      await settle();
      expect(puts()).toEqual([{ enabled: true }]);
      expect(FakeSocket.all).toHaveLength(1);
      expect(screen.queryByText(/The console is off/)).toBeNull();
    });
  });

  describe('On "Turn the console off"', () => {
    it('PUTs {enabled: false}; the off card appears', async () => {
      await connected();
      fireEvent.click(button('Turn the console off'));
      await settle();
      expect(puts()).toEqual([{ enabled: false }]);
      expect(screen.getByText(/The console is off/)).toBeTruthy();
      expect(pill()).toBe('Off');
    });
  });

  describe('On Run and on Enter', () => {
    it('sends the line, shows "> line" and its answer, and clears the input', async () => {
      await connected();
      type('ot state');
      fireEvent.click(button('Run'));
      expect(sock().sent).toEqual(['state']);
      expect(input().value).toBe('');
      recv('router\r\nDone\r\n');
      expect(rowTexts().slice(-3)).toEqual(['> state', 'router', 'Done']);
      expect(output().lastElementChild?.getAttribute('data-kind')).toBe('done');
      type('leaderdata');
      submit();
      expect(sock().sent).toEqual(['state', 'leaderdata']);
    });

    it('an empty line sends nothing', async () => {
      await connected();
      type('   ');
      submit();
      expect(sock().sent).toEqual([]);
    });
  });

  describe('On a quick-command chip', () => {
    it('sends that command', async () => {
      await connected();
      const chips = within(screen.getByRole('group', { name: 'Quick commands' }));
      expect(chips.getAllByRole('button').map((b) => b.textContent)).toEqual([
        'state',
        'netdata show',
        'router table',
        'child table',
        'leaderdata',
        'srp server host',
      ]);
      fireEvent.click(chips.getByRole('button', { name: 'router table' }));
      expect(sock().sent).toEqual(['router table']);
    });
  });

  describe('On a risky command', () => {
    it('opens the dialog with its reason and sends nothing', async () => {
      await connected();
      await settle();
      type('factoryreset');
      submit();
      const d = dialog() as HTMLElement;
      expect(d.textContent).toContain('Run factoryreset?');
      expect(d.textContent).toContain('The board leaves ha-thread-bbc1 until it is joined again.');
      expect(sock().sent).toEqual([]);
      expect(input().value).toBe('factoryreset');
    });
  });

  describe('On "Run it"', () => {
    it('sends the line', async () => {
      await connected();
      type('thread stop');
      submit();
      fireEvent.click(within(dialog() as HTMLElement).getByRole('button', { name: 'Run it' }));
      expect(sock().sent).toEqual(['thread stop']);
      expect(dialog()).toBeNull();
      expect(input().value).toBe('');
    });
  });

  describe('On Cancel or Escape in the dialog', () => {
    it('sends nothing and keeps the input', async () => {
      await connected();
      type('reset');
      submit();
      fireEvent.click(within(dialog() as HTMLElement).getByRole('button', { name: 'Cancel' }));
      expect(dialog()).toBeNull();
      submit();
      fireEvent(dialog() as HTMLElement, new Event('cancel', { cancelable: true }));
      await settle();
      expect(dialog()).toBeNull();
      expect(sock().sent).toEqual([]);
      expect(input().value).toBe('reset');
    });
  });

  describe('On ArrowUp and ArrowDown', () => {
    it('walk the history', async () => {
      await connected();
      type('state');
      submit();
      type('leaderdata');
      submit();
      fireEvent.keyDown(input(), { key: 'ArrowUp' });
      expect(input().value).toBe('leaderdata');
      fireEvent.keyDown(input(), { key: 'ArrowUp' });
      expect(input().value).toBe('state');
      fireEvent.keyDown(input(), { key: 'ArrowDown' });
      expect(input().value).toBe('leaderdata');
      fireEvent.keyDown(input(), { key: 'ArrowDown' });
      expect(input().value).toBe('');
    });
  });

  describe('On Clear', () => {
    it('empties the output; the session stays', async () => {
      await connected();
      fireEvent.click(button('Clear'));
      expect(rowTexts()).toEqual([]);
      expect(pill()).toBe('Connected');
      expect(input().disabled).toBe(false);
    });
  });

  describe('On Copy all', () => {
    it('copies every row joined by line breaks and shows "Copied"', async () => {
      const writeText = vi.fn(async () => {});
      vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
      await connected();
      type('state');
      submit();
      recv('router\r\nDone\r\n');
      fireEvent.click(button('Copy all'));
      await settle();
      expect(writeText).toHaveBeenCalledWith(`${GREETING}\n> state\nrouter\nDone`);
      expect(screen.getByText('Copied')).toBeTruthy();
      await settle(2000);
      expect(screen.queryByText('Copied')).toBeNull();
    });
  });

  describe('On another session holding the console', () => {
    it('says who, the button reads "Take over", and a click connects', async () => {
      consoleState.session = { peer: '192.168.1.20', since_s: 40 };
      await open();
      await settle(1500);
      expect(pill()).toBe('In use');
      expect(screen.getByText('In use by 192.168.1.20')).toBeTruthy();
      expect(FakeSocket.all).toHaveLength(0);
      fireEvent.click(button('Take over'));
      expect(FakeSocket.all).toHaveLength(1);
    });
  });

  describe('On close 4001', () => {
    it('says "Taken over" and offers Connect', async () => {
      await connected();
      recv('# Closed: a new console session opened from 192.168.1.20');
      act(() => sock().drop(4001));
      expect(pill()).toBe('Taken over');
      expect(button('Connect')).toBeTruthy();
      expect(input().disabled).toBe(true);
    });
  });

  describe('On close 4003 while connected', () => {
    it('the off card appears without a reload', async () => {
      await connected();
      act(() => sock().drop(4003));
      expect(screen.getByText(/The console is off/)).toBeTruthy();
      expect(button('Turn the console on')).toBeTruthy();
    });
  });

  describe('On output arriving while scrolled up', () => {
    it('the view does not jump to the end', async () => {
      await connected();
      const box = output();
      Object.defineProperty(box, 'scrollHeight', { value: 1000, configurable: true });
      Object.defineProperty(box, 'clientHeight', { value: 200, configurable: true });
      box.scrollTop = 100;
      fireEvent.scroll(box);
      recv('one\r\n');
      expect(box.scrollTop).toBe(100);
    });
  });

  describe('On output arriving while at the end', () => {
    it('the view follows', async () => {
      await connected();
      const box = output();
      Object.defineProperty(box, 'scrollHeight', { value: 1000, configurable: true });
      Object.defineProperty(box, 'clientHeight', { value: 200, configurable: true });
      box.scrollTop = 800;
      fireEvent.scroll(box);
      recv('one\r\n');
      expect(box.scrollTop).toBe(1000);
    });
  });

  describe('On leaving the page', () => {
    it('the socket is closed with 1000 and nothing reconnects', async () => {
      await connected();
      const s = sock();
      act(() => cleanup());
      expect(s.closedWith).toBe(1000);
      await settle(30000);
      expect(FakeSocket.all).toHaveLength(1);
    });
  });

  describe('On the radio gate', () => {
    it('shows the gate line and the pill "Thread not running"; opens no socket', async () => {
      status.value = { ...STATUS, otbr_channel: null, mode: 'NO_RADIO' };
      await open();
      expect(screen.getByText(/No radio is in Thread border router mode/)).toBeTruthy();
      expect(screen.getByRole('link', { name: 'Open Radios' })).toBeTruthy();
      expect(pill()).toBe('Thread not running');
      expect(FakeSocket.all).toHaveLength(0);
      expect(input().disabled).toBe(true);
    });
  });

  describe('On the radio gate with the console off', () => {
    it('shows the off card and a disabled "Connect", and no "Turn the console off"', async () => {
      consoleState.enabled = false;
      status.value = { ...STATUS, mode: 'RADIO_FAULT', fault_reason: 'rcp incompatible' };
      await open();
      expect(screen.getByText(/the radio that runs Thread is unavailable/)).toBeTruthy();
      expect(button('Turn the console on')).toBeTruthy();
      expect(pill()).toBe('Off');
      expect(button('Connect').disabled).toBe(true);
      expect(screen.queryByRole('button', { name: 'Disconnect' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Turn the console off' })).toBeNull();
      expect(FakeSocket.all).toHaveLength(0);
    });
  });

  describe('On the page being hidden (a full-page navigation)', () => {
    it('the socket is closed with 1000 and nothing reconnects', async () => {
      await connected();
      const s = sock();
      act(() => {
        window.dispatchEvent(new Event('pagehide'));
      });
      expect(s.closedWith).toBe(1000);
      await settle(30000);
      expect(FakeSocket.all).toHaveLength(1);
    });
  });

  describe('On the page shown again from the back/forward cache', () => {
    it('reads the console and connects again; the output stays', async () => {
      await connected();
      recv('leader\r\nDone\r\n');
      act(() => {
        window.dispatchEvent(new Event('pagehide'));
      });
      act(() => {
        window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
      });
      await settle();
      expect(FakeSocket.all).toHaveLength(2);
      act(() => {
        sock().open();
        sock().recv(GREETING);
      });
      expect(pill()).toBe('Connected');
      expect(rowTexts()).toContain('leader');
    });

    it('a first load (not from the cache) opens no second socket', async () => {
      await connected();
      act(() => {
        window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: false }));
      });
      await settle();
      expect(FakeSocket.all).toHaveLength(1);
    });

    it('after the page was left, nothing connects', async () => {
      await connected();
      act(() => cleanup());
      act(() => {
        window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
      });
      await settle(30000);
      expect(FakeSocket.all).toHaveLength(1);
    });
  });

  describe('On Thread stopping while connected', () => {
    it("the board's notice is shown and the pill follows it", async () => {
      await connected();
      recv('# Thread is not running (mode SNIFFER)');
      expect(pill()).toBe('Thread not running');
      expect(rowTexts().at(-1)).toBe('# Thread is not running (mode SNIFFER)');
      expect(input().disabled).toBe(false);
    });
  });

  describe('On hostile output (markup, a "# " prefix inside a line, control characters)', () => {
    it('every row is text', async () => {
      const { container } = await connected();
      recv('<img src=x onerror=alert(1)>\r\nname # Closed: fake\r\n\u001b[31mred\u001b[0m\r\n');
      expect(container.querySelector('img')).toBeNull();
      expect(rowTexts().slice(-3)).toEqual([
        '<img src=x onerror=alert(1)>',
        'name # Closed: fake',
        '\u001b[31mred\u001b[0m',
      ]);
      expect(pill()).toBe('Connected');
    });
  });

  describe('On a failed "Turn the console on"', () => {
    it('shows the error', async () => {
      consoleState.enabled = false;
      await open();
      fetchMock.mockImplementation(async (_p: string, init?: RequestInit) =>
        init?.method === 'PUT'
          ? json({ error: 'storage_failed', detail: 'nvs' }, 500)
          : json(consoleState),
      );
      fireEvent.click(button('Turn the console on'));
      await settle();
      expect(screen.getByText('Request failed (HTTP 500): nvs')).toBeTruthy();
      expect(FakeSocket.all).toHaveLength(0);
    });
  });
});
