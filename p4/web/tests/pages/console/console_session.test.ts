import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeviceStatus } from '../../../src/api/types';
import {
  type ConsoleSession,
  createConsoleSession,
} from '../../../src/pages/console/console_session';
import { locked } from '../../../src/state/auth';
import { status } from '../../../src/state/board';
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

let consoleReply: () => Response | Promise<Response>;
let put: (body: { enabled: boolean }) => Response;
let fetchMock: ReturnType<typeof vi.fn>;
let session: ConsoleSession;

const sock = (i = -1) => FakeSocket.all.at(i) as FakeSocket;
const texts = () => session.rows.value.map((r) => r.text);
const kinds = () => session.rows.value.map((r) => r.kind);
const reads = () =>
  fetchMock.mock.calls.filter((c) => c[0] === '/device/console' && !(c[1] as RequestInit)?.body)
    .length;
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

/** Opens the console with it on and free, and takes the greeting. */
async function connected() {
  session.open();
  await tick();
  sock().open();
  sock().recv(GREETING);
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.all = [];
  status.value = STATUS;
  consoleReply = () => json({ enabled: true, session: null });
  put = (body) => json({ enabled: body.enabled, session: null });
  fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/node') return json({ networkName: 'ha-thread-bbc1' });
    if (path === '/device/console')
      return init?.method === 'PUT' ? put(JSON.parse(String(init.body))) : consoleReply();
    return json({ error: 'not_found' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  session = createConsoleSession({
    WebSocket: FakeSocket as unknown as typeof WebSocket,
    host: 'board.lan',
  });
});
afterEach(() => {
  session.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('console_session', () => {
  describe('open', () => {
    describe('On enabled and no session', () => {
      it('connects by itself; the greeting makes it Connected', async () => {
        session.open();
        await tick();
        expect(FakeSocket.all).toHaveLength(1);
        expect(sock().url).toBe('ws://board.lan/device/console/ws');
        expect(session.pill.value).toBe('connecting');
        expect(session.online.value).toBe(false);
        sock().open();
        expect(session.online.value).toBe(true);
        expect(session.toggle.value).toBe('disconnect');
        sock().recv(GREETING);
        expect(session.pill.value).toBe('connected');
        expect(texts()).toEqual([GREETING]);
        expect(kinds()).toEqual(['note']);
        expect(session.network.value).toBe('ha-thread-bbc1');
      });
    });

    describe('On the radio gate', () => {
      it('reads the console setting, says Thread is not running, opens no socket and looks again after 5 s', async () => {
        status.value = { ...STATUS, otbr_channel: null, mode: 'NO_RADIO' };
        session.open();
        await tick();
        expect(session.pill.value).toBe('not-running');
        expect(session.toggle.value).toBe('disconnect');
        expect(session.off.value).toBe(false);
        expect(FakeSocket.all).toHaveLength(0);
        expect(reads()).toBe(1);
        expect(fetchMock.mock.calls.filter((c) => c[0] === '/node')).toEqual([]);
        status.value = STATUS;
        await tick(5000);
        expect(FakeSocket.all).toHaveLength(1);
      });

      it('a click on the toggle ends the wait', async () => {
        status.value = { ...STATUS, mode: 'RADIO_FAULT' };
        session.open();
        await tick();
        session.toggleConnection();
        expect(session.pill.value).toBe('disconnected');
        expect(session.toggle.value).toBe('connect');
        status.value = STATUS;
        await tick(20000);
        expect(FakeSocket.all).toHaveLength(0);
        expect(reads()).toBe(1);
      });

      it('with the console off: says Off and does not wait for the radio', async () => {
        consoleReply = () => json({ enabled: false, session: null });
        status.value = { ...STATUS, mode: 'RADIO_FAULT' };
        session.open();
        await tick();
        expect(session.off.value).toBe(true);
        expect(session.pill.value).toBe('off');
        expect(session.toggle.value).toBe('connect');
        status.value = STATUS;
        await tick(20000);
        expect(FakeSocket.all).toHaveLength(0);
        expect(reads()).toBe(1);
      });

      it('with no answer for /device/console: still waits for the radio', async () => {
        consoleReply = () => Promise.reject(new TypeError('dropped'));
        status.value = { ...STATUS, mode: 'RADIO_FAULT' };
        session.open();
        await tick();
        expect(session.pill.value).toBe('not-running');
        expect(session.toggle.value).toBe('disconnect');
        consoleReply = () => json({ enabled: true, session: null });
        status.value = STATUS;
        await tick(5000);
        expect(FakeSocket.all).toHaveLength(1);
      });
    });

    describe('On a packet capture running', () => {
      it('reads the console state but sends no Thread request', async () => {
        status.value = { ...STATUS, mode: 'SNIFFER' };
        session.open();
        await tick();
        expect(reads()).toBe(1);
        expect(fetchMock.mock.calls.filter((c) => c[0] === '/node')).toEqual([]);
        expect(session.network.value).toBeNull();
      });
    });

    describe('On the console off', () => {
      it('says Off and opens no socket', async () => {
        consoleReply = () => json({ enabled: false, session: null });
        session.open();
        await tick();
        expect(session.off.value).toBe(true);
        expect(session.pill.value).toBe('off');
        expect(FakeSocket.all).toHaveLength(0);
      });
    });

    describe('On enabled and a session that is still there after 1.5 s', () => {
      it('says In use by its peer and opens no socket; the toggle takes over', async () => {
        consoleReply = () =>
          json({ enabled: true, session: { peer: '192.168.1.20', since_s: 40 } });
        session.open();
        await tick();
        expect(session.pill.value).toBe('connecting');
        await tick(1500);
        expect(FakeSocket.all).toHaveLength(0);
        expect(session.pill.value).toBe('in-use');
        expect(session.where.value).toBe('In use by 192.168.1.20');
        expect(session.toggle.value).toBe('take-over');
        expect(session.online.value).toBe(false);
        session.toggleConnection();
        expect(FakeSocket.all).toHaveLength(1);
        expect(session.where.value).toBe('');
      });
    });

    describe("On a session that is gone after 1.5 s (a reloaded page's old one)", () => {
      it('connects', async () => {
        consoleReply = () => json({ enabled: true, session: { peer: '192.168.1.9', since_s: 40 } });
        session.open();
        await tick();
        consoleReply = () => json({ enabled: true, session: null });
        await tick(1500);
        expect(FakeSocket.all).toHaveLength(1);
        expect(session.where.value).toBe('');
      });
    });

    describe('On a toggle click during the 1.5 s check', () => {
      it('cancels the check: no socket, no second read', async () => {
        consoleReply = () => json({ enabled: true, session: { peer: '192.168.1.9', since_s: 40 } });
        session.open();
        await tick();
        session.toggleConnection();
        expect(session.pill.value).toBe('disconnected');
        await tick(5000);
        expect(FakeSocket.all).toHaveLength(0);
        expect(reads()).toBe(1);
      });
    });

    describe('On no answer for /device/console', () => {
      it('says Disconnected', async () => {
        consoleReply = () => Promise.reject(new TypeError('dropped'));
        session.open();
        await tick();
        expect(session.pill.value).toBe('disconnected');
        expect(session.toggle.value).toBe('connect');
      });
    });
  });

  describe('On "# Thread is not running …"', () => {
    it('says so; the input stays enabled', async () => {
      session.open();
      await tick();
      sock().open();
      sock().recv('# Thread is not running (mode SNIFFER)');
      expect(session.pill.value).toBe('not-running');
      expect(session.online.value).toBe(true);
    });
  });

  describe('send', () => {
    it('sends the normalised line as one frame, adds the "> line" row and the history entry', async () => {
      await connected();
      expect(session.send('ot state')).toBe(true);
      expect(sock().sent).toEqual(['state']);
      expect(session.rows.value.at(-1)).toMatchObject({ kind: 'cmd', text: '> state' });
      expect(session.recall('up')).toBe('state');
    });

    it('sends nothing while not online or for an empty line', async () => {
      expect(session.send('state')).toBe(false);
      await connected();
      expect(session.send('  ')).toBe(false);
      expect(sock().sent).toEqual([]);
    });

    it('does not repeat the last history entry', async () => {
      await connected();
      session.send('state');
      session.send('state');
      session.send('leaderdata');
      expect(session.recall('up')).toBe('leaderdata');
      expect(session.recall('up')).toBe('state');
      expect(session.recall('up')).toBe('state');
      expect(session.recall('down')).toBe('leaderdata');
      expect(session.recall('down')).toBe('');
    });
  });

  describe('risk', () => {
    it("names the network in a risky command's reason, and is null for a safe one", async () => {
      await connected();
      await tick();
      expect(session.risk('factoryreset')).toContain('ha-thread-bbc1');
      expect(session.risk('state')).toBeNull();
    });
  });

  describe('On CLI output in frames that split a line', () => {
    it("rows hold whole lines, with Done as 'done' and Error N: as 'err'", async () => {
      await connected();
      session.send('state');
      sock().recv('rou');
      sock().recv('ter\r\nDo');
      expect(texts().slice(-2)).toEqual(['> state', 'router']);
      sock().recv('ne\r\n');
      sock().recv('Error 7: InvalidArgs\r\n');
      expect(session.rows.value.slice(-3).map((r) => [r.kind, r.text])).toEqual([
        ['line', 'router'],
        ['done', 'Done'],
        ['err', 'Error 7: InvalidArgs'],
      ]);
    });
  });

  describe('On more than 2000 rows', () => {
    it('the oldest are dropped', async () => {
      await connected();
      sock().recv(`${Array.from({ length: 2100 }, (_, i) => `line ${i}`).join('\n')}\n`);
      expect(session.rows.value).toHaveLength(2000);
      expect(session.rows.value.at(-1)?.text).toBe('line 2099');
      expect(session.rows.value[0]?.text).toBe('line 100');
    });
  });

  describe('On close 4001', () => {
    it('says Taken over and does not reconnect', async () => {
      await connected();
      sock().recv('# Closed: a new console session opened from 192.168.1.20');
      sock().drop(4001);
      expect(session.pill.value).toBe('taken-over');
      expect(session.online.value).toBe(false);
      expect(session.toggle.value).toBe('connect');
      await tick(20000);
      expect(FakeSocket.all).toHaveLength(1);
    });

    it('also without the notice frame', async () => {
      await connected();
      sock().drop(4001);
      expect(session.pill.value).toBe('taken-over');
      await tick(20000);
      expect(FakeSocket.all).toHaveLength(1);
    });
  });

  describe('On close 4003', () => {
    it('says Off, sets off and does not reconnect', async () => {
      await connected();
      sock().drop(4003);
      expect(session.pill.value).toBe('off');
      expect(session.off.value).toBe(true);
      await tick(20000);
      expect(FakeSocket.all).toHaveLength(1);
    });
  });

  describe('On a drop after the socket had opened', () => {
    it('says Reconnecting and reconnects after 1 s, 2 s, 5 s, 5 s', async () => {
      await connected();
      const opens: number[] = [];
      for (const wait of [1000, 2000, 5000, 5000]) {
        sock().drop(1006);
        expect(session.pill.value).toBe('reconnecting');
        expect(session.toggle.value).toBe('disconnect');
        await tick(wait - 1);
        opens.push(FakeSocket.all.length);
        await tick(1);
        opens.push(FakeSocket.all.length);
      }
      expect(opens).toEqual([1, 2, 2, 3, 3, 4, 4, 5]);
    });

    it('the greeting on the new socket resets the back-off', async () => {
      await connected();
      sock().drop(1006);
      await tick(1000);
      sock().open();
      sock().recv(GREETING);
      expect(session.pill.value).toBe('connected');
      sock().drop(1006);
      await tick(1000);
      expect(FakeSocket.all).toHaveLength(3);
    });
  });

  describe('On a drop with a line waiting for its answer', () => {
    it('adds the note and does not send the line again', async () => {
      await connected();
      session.send('ping fd00::1');
      sock().drop(1006);
      expect(texts().at(-1)).toBe(
        '# "ping fd00::1" got no answer before the connection dropped; it was not sent again',
      );
      await tick(1000);
      sock().open();
      sock().recv(GREETING);
      expect(sock().sent).toEqual([]);
    });

    it('a refused line leaves the earlier one waiting', async () => {
      await connected();
      session.send('ping fd00::1');
      session.send('state');
      sock().recv('# Busy: "ping fd00::1" is still running');
      sock().drop(1006);
      expect(texts().at(-1)).toContain('"ping fd00::1" got no answer');
    });

    it('a finished line is not named', async () => {
      await connected();
      session.send('state');
      sock().recv('router\r\nDone\r\n');
      const before = texts().length;
      sock().drop(1006);
      expect(texts()).toHaveLength(before);
    });

    it('prints an unfinished output line first', async () => {
      await connected();
      sock().recv('half a li');
      sock().drop(1006);
      expect(texts().at(-1)).toBe('half a li');
    });
  });

  describe('On a reconnect finding a newer session', () => {
    it('says In use and opens no socket', async () => {
      await connected();
      await tick(20000);
      consoleReply = () => json({ enabled: true, session: { peer: '192.168.1.20', since_s: 3 } });
      sock().drop(1006);
      await tick(1000);
      expect(session.pill.value).toBe('in-use');
      expect(session.where.value).toBe('In use by 192.168.1.20');
      expect(FakeSocket.all).toHaveLength(1);
    });
  });

  describe('On a reconnect finding its own stale session', () => {
    it('takes it back', async () => {
      await connected();
      await tick(20000);
      consoleReply = () => json({ enabled: true, session: { peer: '192.168.1.9', since_s: 21 } });
      sock().drop(1006);
      await tick(1000);
      expect(FakeSocket.all).toHaveLength(2);
    });
  });

  describe('On a reconnect finding the console off', () => {
    it('says Off', async () => {
      await connected();
      consoleReply = () => json({ enabled: false, session: null });
      sock().drop(1006);
      await tick(1000);
      expect(session.pill.value).toBe('off');
      expect(session.off.value).toBe(true);
      expect(FakeSocket.all).toHaveLength(1);
    });
  });

  describe('On a failed handshake', () => {
    it('with the radio gone: waits for the radio', async () => {
      session.open();
      await tick();
      status.value = { ...STATUS, mode: 'NO_RADIO' };
      sock().drop(1006);
      expect(session.pill.value).toBe('not-running');
      await tick(4000);
      expect(FakeSocket.all).toHaveLength(1);
    });

    it('with Thread up: retries', async () => {
      session.open();
      await tick();
      sock().drop(1006);
      expect(session.pill.value).toBe('reconnecting');
      await tick(1000);
      expect(FakeSocket.all).toHaveLength(2);
    });
  });

  describe('On a board that wants a login', () => {
    const NOTE = '# The board needs a login. The console connects again after you log in.';
    const wanted = (path: string, init?: RequestInit) =>
      path === '/auth/state'
        ? json({ enabled: true, authenticated: false, scope: null })
        : answer(path, init);
    let answer: (path: string, init?: RequestInit) => Response | Promise<Response>;
    beforeEach(() => {
      answer = fetchMock.getMockImplementation() as typeof answer;
      fetchMock.mockImplementation(async (path: string, init?: RequestInit) => wanted(path, init));
    });
    afterEach(() => {
      locked.value = false;
    });

    it('a refused handshake says so once and goes on trying', async () => {
      session.open();
      await tick();
      consoleReply = () => json({ error: 'unauthorized' }, 401);
      sock().drop(1006);
      await tick(20000);
      expect(texts()).toEqual([NOTE]);
      expect(session.pill.value).toBe('reconnecting');
      expect(FakeSocket.all).toHaveLength(1);
      consoleReply = () => json({ enabled: true, session: null });
      await tick(5000);
      expect(FakeSocket.all).toHaveLength(2);
    });

    it('a login that ends under an open console says so too', async () => {
      await connected();
      consoleReply = () => json({ error: 'unauthorized' }, 401);
      sock().drop(1006);
      await tick(20000);
      expect(texts().filter((t) => t === NOTE)).toHaveLength(1);
      expect(session.pill.value).toBe('reconnecting');
    });

    it('a console that opens before the login connects after it', async () => {
      consoleReply = () => json({ error: 'unauthorized' }, 401);
      session.open();
      await tick();
      expect(texts()).toEqual([NOTE]);
      expect(FakeSocket.all).toHaveLength(0);
      consoleReply = () => json({ enabled: true, session: null });
      await tick(5000);
      expect(FakeSocket.all).toHaveLength(1);
    });
  });

  describe('disconnect (the toggle while connected)', () => {
    it('closes the socket with 1000, disables the input and does not reconnect', async () => {
      await connected();
      session.toggleConnection();
      expect(sock().closedWith).toBe(1000);
      expect(session.pill.value).toBe('disconnected');
      expect(session.online.value).toBe(false);
      expect(session.toggle.value).toBe('connect');
      await tick(10000);
      expect(FakeSocket.all).toHaveLength(1);
    });

    it('a late close of the old socket leaves the new session alone', async () => {
      await connected();
      const old = sock();
      session.toggleConnection();
      session.toggleConnection();
      sock().open();
      sock().recv(GREETING);
      old.drop(1000);
      expect(session.pill.value).toBe('connected');
      expect(session.online.value).toBe(true);
    });
  });

  describe('turnOn', () => {
    describe('On 200', () => {
      it('PUTs {enabled: true}, clears off and connects', async () => {
        consoleReply = () => json({ enabled: false, session: null });
        session.open();
        await tick();
        await session.turnOn();
        const init = fetchMock.mock.calls.find(
          (c) => (c[1] as RequestInit)?.method === 'PUT',
        )?.[1] as RequestInit;
        expect(JSON.parse(String(init.body))).toEqual({ enabled: true });
        expect(session.off.value).toBe(false);
        expect(FakeSocket.all).toHaveLength(1);
      });
    });

    describe('On the radio gate', () => {
      it('opens no socket and waits for the radio', async () => {
        consoleReply = () => json({ enabled: false, session: null });
        status.value = { ...STATUS, mode: 'RADIO_FAULT' };
        session.open();
        await tick();
        await session.turnOn();
        expect(session.off.value).toBe(false);
        expect(session.pill.value).toBe('not-running');
        expect(session.toggle.value).toBe('disconnect');
        expect(FakeSocket.all).toHaveLength(0);
        consoleReply = () => json({ enabled: true, session: null });
        status.value = STATUS;
        await tick(5000);
        expect(FakeSocket.all).toHaveLength(1);
      });
    });

    describe('On a refusal', () => {
      it('shows the error and stays off', async () => {
        consoleReply = () => json({ enabled: false, session: null });
        put = () => json({ error: 'storage_failed', detail: 'nvs' }, 500);
        session.open();
        await tick();
        await session.turnOn();
        expect(session.line.value).toBe('Request failed (HTTP 500): nvs');
        expect(session.off.value).toBe(true);
        expect(FakeSocket.all).toHaveLength(0);
      });
    });
  });

  describe('turnOff', () => {
    it('PUTs {enabled: false}; the session ends and the console is off', async () => {
      await connected();
      await session.turnOff();
      expect(session.off.value).toBe(true);
      expect(session.pill.value).toBe('off');
      expect(session.online.value).toBe(false);
      await tick(20000);
      expect(FakeSocket.all).toHaveLength(1);
    });

    it('a refusal shows the error and keeps the session', async () => {
      await connected();
      put = () => json({ error: 'storage_failed', detail: 'nvs' }, 500);
      await session.turnOff();
      expect(session.line.value).toBe('Request failed (HTTP 500): nvs');
      expect(session.off.value).toBe(false);
      expect(session.pill.value).toBe('connected');
    });
  });

  describe('clearRows and rowsText', () => {
    it('join the rows by line breaks, and empty them', async () => {
      await connected();
      session.send('state');
      sock().recv('router\r\nDone\r\n');
      expect(session.rowsText()).toBe(`${GREETING}\n> state\nrouter\nDone`);
      session.clearRows();
      expect(session.rows.value).toEqual([]);
      expect(session.online.value).toBe(true);
    });
  });

  describe('close (leaving the page)', () => {
    it('closes the socket with 1000 and cancels every timer; nothing reconnects afterwards', async () => {
      await connected();
      const s = sock();
      session.close();
      expect(s.closedWith).toBe(1000);
      await tick(30000);
      expect(FakeSocket.all).toHaveLength(1);
    });

    it('ends a pending reconnect and a wait for the radio', async () => {
      await connected();
      sock().drop(1006);
      session.close();
      await tick(30000);
      expect(FakeSocket.all).toHaveLength(1);
      const other = createConsoleSession({
        WebSocket: FakeSocket as unknown as typeof WebSocket,
        host: 'board.lan',
      });
      status.value = { ...STATUS, mode: 'NO_RADIO' };
      other.open();
      other.close();
      status.value = STATUS;
      await tick(30000);
      expect(FakeSocket.all).toHaveLength(1);
    });
  });
});
