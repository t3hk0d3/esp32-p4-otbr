import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLiveLog, type LiveLog } from '../../../src/pages/logs/live_log';
import { locked } from '../../../src/state/lock';
import { FakeSocket, settings } from './fixtures';

let log: LiveLog;
let getReply: () => Response;
const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code });
const texts = () => log.lines.value.map((l) => l.text);
const sock = (i = -1) => FakeSocket.all.at(i) as FakeSocket;

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.all = [];
  getReply = () => json(settings());
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => getReply()),
  );
  log = createLiveLog({ WebSocket: FakeSocket as unknown as typeof WebSocket, host: 'board.lan' });
});
afterEach(() => {
  log.disconnect();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('live_log', () => {
  describe('on connect', () => {
    it('opens the socket at the level and says connecting', () => {
      log.connect('debug');
      expect(sock().url).toBe('ws://board.lan/device/logging/ws?level=debug');
      expect(log.state.value).toBe('connecting');
    });
  });

  describe('on open', () => {
    it('is connected and adds the connected notice', async () => {
      log.connect('info');
      sock().open();
      await vi.advanceTimersByTimeAsync(50);
      expect(log.state.value).toBe('connected');
      expect(texts()).toEqual(['# Connected to board.lan at level info. Lines from now on.']);
    });

    it('sends the level picked while connecting', async () => {
      log.connect('info');
      log.setLevel('debug');
      expect(sock().sent).toEqual([]);
      sock().open();
      await vi.advanceTimersByTimeAsync(50);
      expect(sock().sent).toEqual(['{"level":"debug"}']);
      expect(texts()[0]).toContain('at level debug');
    });
  });

  describe('on 200 frames in one tick', () => {
    it('grows the lines once, after FLUSH_MS', async () => {
      log.connect('info');
      sock().open();
      await vi.advanceTimersByTimeAsync(50);
      const seen: number[] = [];
      const stop = log.lines.subscribe((l) => seen.push(l.length));
      for (let i = 0; i < 200; i++) sock().recv(`I (${i}) a: n${i}`);
      expect(log.lines.value).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(50);
      stop();
      expect(log.lines.value).toHaveLength(201);
      expect(seen).toEqual([1, 201]);
    });
  });

  describe('on more than 5000 lines', () => {
    it('drops the oldest', async () => {
      log.connect('info');
      sock().open();
      for (let i = 0; i < 5010; i++) sock().recv(`I (${i}) a: n${i}`);
      await vi.advanceTimersByTimeAsync(50);
      expect(log.lines.value).toHaveLength(5000);
      expect(log.lines.value[0]?.text).toBe('I (10) a: n10');
      expect(log.lines.value.at(-1)?.text).toBe('I (5009) a: n5009');
    });
  });

  describe('on close before open', () => {
    it('says too many viewers when the slots are taken', async () => {
      getReply = () => json({ ...settings(), viewers: 2 });
      log.connect('info');
      sock().drop(1006);
      await vi.advanceTimersByTimeAsync(50);
      expect(texts().at(-1)).toBe(
        '# Refused: too many viewers (2 of 2). Close another live log, then connect again.',
      );
      expect(log.state.value).toBe('disconnected');
    });
    it('says the interface does not serve the device API on a 403', async () => {
      getReply = () => json({ error: 'forbidden' }, 403);
      log.connect('info');
      sock().drop(1006);
      await vi.advanceTimersByTimeAsync(50);
      expect(texts().at(-1)).toBe(
        '# Refused: this network interface does not serve the device API.',
      );
    });
    it('says that a login is needed when the board wants one', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async (path: string) =>
          path === '/auth/state'
            ? json({ enabled: true, authenticated: false, scope: null })
            : json({ error: 'unauthorized' }, 401),
        ),
      );
      log.connect('info');
      sock().drop(1006);
      await vi.advanceTimersByTimeAsync(50);
      expect(texts()).toEqual(['# Refused: the board needs a login. Log in, then connect again.']);
      locked.value = false;
    });
    it('says it could not connect otherwise', async () => {
      log.connect('info');
      sock().drop(1006);
      await vi.advanceTimersByTimeAsync(50);
      expect(texts().at(-1)).toBe('# Could not connect to the live log.');
    });
  });

  describe('on close after open', () => {
    it.each([
      [1013, '# Refused: too many viewers (2 of 2). Close another live log, then connect again.'],
      [1001, '# The board closed the connection (this page did not answer its pings).'],
      [1006, '# Connection lost. Press Connect to continue.'],
    ])('code %i adds its notice and does not reconnect', async (code, text) => {
      log.connect('info');
      sock().open();
      sock().drop(code);
      await vi.advanceTimersByTimeAsync(30000);
      expect(texts().at(-1)).toBe(text);
      expect(FakeSocket.all).toHaveLength(1);
      expect(log.state.value).toBe('disconnected');
    });
  });

  describe('on disconnect', () => {
    it('closes with 1000, adds the notice and keeps the lines', async () => {
      log.connect('info');
      sock().open();
      sock().recv('I (1) zigbee: up');
      log.disconnect();
      await vi.advanceTimersByTimeAsync(50);
      expect(sock().closedWith).toBe(1000);
      expect(texts()).toContain('I (1) zigbee: up');
      expect(texts().at(-1)).toBe('# Disconnected. The board stops sending to this page.');
      expect(log.state.value).toBe('disconnected');
    });
  });

  describe('on events from an old socket', () => {
    it('ignores them', async () => {
      log.connect('info');
      const old = sock();
      old.open();
      log.disconnect();
      log.connect('info');
      old.recv('I (1) a: stale');
      old.drop(1006);
      await vi.advanceTimersByTimeAsync(50);
      expect(texts()).not.toContain('I (1) a: stale');
      expect(log.state.value).toBe('connecting');
    });
  });

  describe('on a level change', () => {
    it('sends it while connected, nothing while disconnected', () => {
      log.setLevel('warning');
      expect(FakeSocket.all).toHaveLength(0);
      log.connect('info');
      sock().open();
      log.setLevel('warning');
      expect(sock().sent).toEqual(['{"level":"warning"}']);
    });
  });

  describe('on a filter', () => {
    it('shows matching lines and every notice, after FILTER_MS', async () => {
      log.connect('info');
      sock().open();
      sock().recv('I (1) zigbee: up');
      sock().recv('I (2) radio: x');
      await vi.advanceTimersByTimeAsync(50);
      log.setFilter('ZIG');
      expect(log.shown.value).toHaveLength(3);
      await vi.advanceTimersByTimeAsync(150);
      expect(log.shown.value.map((l) => l.text)).toEqual([
        '# Connected to board.lan at level info. Lines from now on.',
        'I (1) zigbee: up',
      ]);
    });
  });

  describe('on clear', () => {
    it('empties the lines', async () => {
      log.connect('info');
      sock().open();
      await vi.advanceTimersByTimeAsync(50);
      log.clear();
      expect(log.lines.value).toEqual([]);
    });
  });
});
