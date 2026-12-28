import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeviceStatus } from '../../../src/api/types';
import { CAPTURE_KEYS } from '../../../src/lib/capture_storage';
import type { Analyzer } from '../../../src/pages/capture/analyzer_client';
import type { AnalyzerSetup } from '../../../src/pages/capture/analyzer_types';
import {
  addNetworkKey,
  cancelLoad,
  currentCapture,
  discard,
  loadAnalyzer,
  newCapture,
  onAnalyzer,
  onCapture,
  onFrames,
  removeNetworkKey,
  reportStopped,
  resetSession,
  restartAnalyzer,
  savePcap,
  captureSession as session,
  startCapture,
  stopCapture,
} from '../../../src/pages/capture/capture_session';
import { reachable, status } from '../../../src/state/board';

const mocks = vi.hoisted(() => ({
  loadAnalyzerFiles: vi.fn(),
  startAnalyzer: vi.fn(),
  openCapture: vi.fn(),
}));
vi.mock('../../../src/pages/capture/analyzer_files', () => ({
  loadAnalyzerFiles: mocks.loadAnalyzerFiles,
}));
vi.mock('../../../src/pages/capture/analyzer_client', async (original) => ({
  ...(await original<object>()),
  startAnalyzer: mocks.startAnalyzer,
}));
vi.mock('../../../src/pages/capture/capture_stream', () => ({ openCapture: mocks.openCapture }));
const { AnalyzerStopped } = await import('../../../src/pages/capture/analyzer_client');

const KEY = '00112233445566778899aabbccddeeff';
const OTHER = 'ffeeddccbbaa99887766554433221100';
/** A dataset with the name "net", this key and the prefix fd11:2233:4455::/64. */
const dataset = (key: string) => `03036e65740510${key}0708fd11223344550000`;
const FILES = { js: new ArrayBuffer(1), wasmGz: new ArrayBuffer(1), dataGz: new ArrayBuffer(1) };
const HEADER = new Uint8Array(24);
const frame = (n: number) => {
  const record = new Uint8Array(17);
  record[8] = 1;
  record[16] = n;
  return record;
};

type FakeAnalyzer = Analyzer & { setup: AnalyzerSetup; stopped: boolean };
/** The analyzers started, oldest first. */
let analyzers: FakeAnalyzer[];
/** How the next starts end: a failure reason, or '' to start. */
let startResults: string[];
/** The captures opened, with what the stream reports to. */
type Opened = {
  url: string;
  on: { start(h: Uint8Array): void; frames(r: Uint8Array[]): void; end(how: string): void };
  signal: AbortSignal;
};
let opened: Opened[];
/** Every call to the board, and what it answers. */
let calls: string[];
let board: {
  dataset: () => Response | Promise<Response>;
  status: () => Response | Promise<Response>;
  stop: () => Response | Promise<Response>;
};

const boardStatus = (over: Partial<DeviceStatus> = {}) =>
  ({ mode: 'BR_RUNNING', thread: null, ...over }) as DeviceStatus;
const capturing = boardStatus({ mode: 'SNIFFER', sniffer: { active: true, channel: 15 } });
const json = (value: unknown, code = 200) => new Response(JSON.stringify(value), { status: code });
const settle = () => vi.advanceTimersByTimeAsync(0);
const add = (hex: string, kind: 'thread' | 'zigbee' = 'thread', remember = false) =>
  addNetworkKey({ kind, text: hex, name: '', remember });
const running = () => analyzers.filter((a) => !a.stopped);

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  analyzers = [];
  startResults = [];
  opened = [];
  calls = [];
  board = {
    dataset: () => new Response(dataset(KEY)),
    status: () => json(status.peek() ?? boardStatus()),
    stop: () => json({}),
  };
  vi.stubGlobal('fetch', async (path: string, init: RequestInit = {}) => {
    calls.push(`${init.method ?? 'GET'} ${path}`);
    if (path === '/node/dataset/active') return board.dataset();
    if (path === '/device/status') return board.status();
    if (path === '/device/sniffer') return board.stop();
    throw new Error(`not expected: ${path}`);
  });
  mocks.loadAnalyzerFiles.mockReset().mockResolvedValue({ ok: true, files: FILES });
  mocks.startAnalyzer.mockReset().mockImplementation(async (_: unknown, setup: AnalyzerSetup) => {
    const failure = startResults.shift();
    if (failure) return { ok: false, failure: { kind: 'unsupported', detail: failure } };
    const analyzer = {
      setup,
      version: '5',
      stopped: false,
      stop() {
        analyzer.stopped = true;
      },
    } as FakeAnalyzer;
    analyzers.push(analyzer);
    return { ok: true, analyzer };
  });
  mocks.openCapture
    .mockReset()
    .mockImplementation(async (url: string, on: Opened['on'], signal: AbortSignal) => {
      calls.push(`CAPTURE ${url}`);
      opened.push({ url, on, signal });
      return { ok: true };
    });
  status.value = boardStatus();
  reachable.value = true;
  resetSession();
});
afterEach(() => {
  resetSession();
  onFrames(() => {});
  onAnalyzer(() => {});
  onCapture(() => {});
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (window as { __captureLimits?: unknown }).__captureLimits;
});

/** A running capture with its first frames. */
async function capture(frames = 3): Promise<Opened> {
  await loadAnalyzer();
  board.status = () => json(capturing);
  await startCapture('', 60);
  const stream = opened.at(-1) as Opened;
  stream.on.start(HEADER);
  if (frames > 0) stream.on.frames(Array.from({ length: frames }, (_, i) => frame(i + 1)));
  await settle();
  return stream;
}

describe('capture_session', () => {
  describe('loadAnalyzer', () => {
    describe('On files that load and an analyzer that starts', () => {
      it('goes through "loading" and "starting" to "loaded"', async () => {
        const seen: unknown[] = [];
        const stop = session.load.subscribe((load) => seen.push(load));
        mocks.loadAnalyzerFiles.mockImplementation(
          async (opts: { onProgress(done: number, total: number): void }) => {
            opts.onProgress(5, 10);
            return { ok: true, files: FILES };
          },
        );
        await loadAnalyzer();
        stop();
        expect(seen).toEqual([
          { state: 'idle' },
          { state: 'loading', done: 0, total: 0 },
          { state: 'loading', done: 5, total: 10 },
          { state: 'starting' },
          { state: 'loaded' },
        ]);
        expect(session.analyzer.value).toBe('running');
      });

      it("starts no capture, and reads the board's network", async () => {
        await loadAnalyzer();
        expect(calls).toEqual(['GET /node/dataset/active']);
        expect(analyzers[0]?.setup).toEqual({
          keyFiles: {
            ieee802154_keys: expect.stringContaining('00:11:22:33'),
            zigbee_pc_keys: expect.stringContaining('join key'),
          },
          meshLocalPrefix: 'fd11:2233:4455::/64',
        });
      });
    });

    describe('On files that do not load', () => {
      it('becomes "failed" with the kind, and sends no capture request', async () => {
        const failure = { kind: 'unreachable', detail: 'x' };
        mocks.loadAnalyzerFiles.mockResolvedValue({ ok: false, failure });
        await loadAnalyzer();
        expect(session.load.value).toEqual({ state: 'failed', failure });
        expect(opened).toEqual([]);
        expect(mocks.startAnalyzer).not.toHaveBeenCalled();
      });
    });

    describe('On an analyzer that does not start', () => {
      it('becomes "failed", and not "stopped"', async () => {
        startResults = ['blocked'];
        await loadAnalyzer();
        expect(session.load.value).toEqual({
          state: 'failed',
          failure: { kind: 'unsupported', detail: 'blocked' },
        });
        expect(session.analyzer.value).toBe('none');
      });
    });

    describe('On another press after a failure', () => {
      it.each([
        ['refused', true],
        ['unreachable', false],
      ])('after "%s" goes past the browser cache: %s', async (kind, fresh) => {
        mocks.loadAnalyzerFiles.mockResolvedValueOnce({ ok: false, failure: { kind, detail: '' } });
        await loadAnalyzer();
        await loadAnalyzer();
        expect(mocks.loadAnalyzerFiles.mock.calls.map(([o]) => o.fresh)).toEqual([false, fresh]);
        expect(session.load.value).toEqual({ state: 'loaded' });
      });
    });

    describe('On two presses', () => {
      it('downloads once', async () => {
        await Promise.all([loadAnalyzer(), loadAnalyzer()]);
        await loadAnalyzer();
        expect(mocks.loadAnalyzerFiles).toHaveBeenCalledTimes(1);
      });
    });

    describe('On a cancel', () => {
      it('goes back to "idle" and aborts the download', async () => {
        let signal: AbortSignal | undefined;
        mocks.loadAnalyzerFiles.mockImplementation(
          (opts: { signal: AbortSignal }) =>
            new Promise((resolve) => {
              signal = opts.signal;
              signal.addEventListener('abort', () => resolve({ ok: false, cancelled: true }));
            }),
        );
        const loading = loadAnalyzer();
        cancelLoad();
        await loading;
        expect(signal?.aborted).toBe(true);
        expect(session.load.value).toEqual({ state: 'idle' });
      });

      it('while the analyzer starts leaves none running', async () => {
        let start!: () => void;
        const starts = mocks.startAnalyzer.getMockImplementation() as (...a: unknown[]) => unknown;
        mocks.startAnalyzer.mockImplementationOnce(async (...args: unknown[]) => {
          await new Promise<void>((resolve) => {
            start = resolve;
          });
          return starts(...args);
        });
        const loading = loadAnalyzer();
        await settle();
        expect(session.load.value).toEqual({ state: 'starting' });
        cancelLoad();
        start();
        await loading;
        expect(session.load.value).toEqual({ state: 'idle' });
        expect(running()).toEqual([]);
        await loadAnalyzer();
        expect(session.load.value).toEqual({ state: 'loaded' });
        expect(running()).toHaveLength(1);
      });
    });
  });

  describe("board's network", () => {
    const read = async (answer: () => Response | Promise<Response>) => {
      board.dataset = answer;
      await loadAnalyzer();
      return session.boardNetwork.value;
    };

    it('is known with name, key and prefix on a dataset with a key', async () => {
      expect(session.boardNetwork.value).toEqual({ state: 'unread' });
      expect(await read(() => new Response(`${dataset(KEY)}\n`))).toEqual({
        state: 'known',
        name: 'net',
        key: KEY,
        meshLocalPrefix: 'fd11:2233:4455::/64',
      });
    });

    it('is "none" on an empty answer', async () => {
      expect(await read(() => new Response(null, { status: 204 }))).toEqual({ state: 'none' });
    });

    it.each<[string, () => Response | Promise<Response>]>([
      ['an error', () => json({ error: 'x' }, 503)],
      ['no answer', () => Promise.reject(new TypeError('gone'))],
      ['a dataset that cannot be read', () => new Response('hello')],
    ])('is "unreadable" on %s', async (_, answer) => {
      expect(await read(answer)).toEqual({ state: 'unreadable' });
    });

    it('stays known when a later read fails', async () => {
      await loadAnalyzer();
      board.dataset = () => json({ error: 'busy' }, 503);
      await startCapture('', 60);
      expect(session.boardNetwork.value).toMatchObject({ state: 'known', key: KEY });
      expect(analyzers).toHaveLength(1);
    });
  });

  describe('startCapture', () => {
    describe('On a running analyzer', () => {
      it("reads the board's network before the capture request", async () => {
        await loadAnalyzer();
        calls = [];
        await startCapture('15', 600);
        expect(calls.slice(0, 2)).toEqual([
          'GET /node/dataset/active',
          'CAPTURE /device/sniffer.pcap?channel=15&duration=600',
        ]);
        expect(session.channel.value).toBe('15');
        expect(session.duration.value).toBe(600);
      });

      it('restarts the analyzer when the key has changed, and only then', async () => {
        await loadAnalyzer();
        await startCapture('', 60);
        expect(analyzers).toHaveLength(1);
        discard();
        board.dataset = () => new Response(dataset(OTHER));
        await startCapture('', 60);
        expect(analyzers).toHaveLength(2);
        expect(running()).toHaveLength(1);
        expect(running()[0]?.setup.keyFiles.ieee802154_keys).toContain('ff:ee:dd');
      });

      it('goes through "starting" to "capturing"', async () => {
        await loadAnalyzer();
        const start = startCapture('', 60);
        expect(session.phase.value).toBe('starting');
        expect(session.line.value).toEqual({
          text: 'Starting the capture. Thread is stopping.',
          error: false,
        });
        await start;
        expect(session.phase.value).toBe('capturing');
        expect(session.startedAt.value).toBe(performance.now());
        expect(session.line.value).toBeNull();
      });
    });

    describe("On a board's network that cannot be read, or on none", () => {
      it.each([503, 204])('starts the capture (HTTP %i)', async (code) => {
        board.dataset = () => new Response(null, { status: code });
        await loadAnalyzer();
        await startCapture('', 60);
        expect(session.phase.value).toBe('capturing');
      });
    });

    describe('On a stopped analyzer', () => {
      /** The real one removes itself before its request fails. */
      const crash = () => {
        const analyzer = running()[0] as FakeAnalyzer;
        analyzer.stopped = true;
        reportStopped(analyzer, new AnalyzerStopped('crash', 'boom'), true);
      };

      it('restarts it first', async () => {
        await loadAnalyzer();
        crash();
        await startCapture('', 60);
        expect(running()).toHaveLength(1);
        expect(session.analyzer.value).toBe('running');
        expect(opened).toHaveLength(1);
      });

      it('sends no capture request when that fails', async () => {
        await loadAnalyzer();
        crash();
        startResults = ['no memory'];
        await startCapture('', 60);
        expect(opened).toEqual([]);
        expect(session.phase.value).toBe('none');
        expect(session.analyzer.value).toBe('stopped');
      });
    });

    describe('On a board that refuses', () => {
      it("shows errorMessage()'s text and goes back to the form", async () => {
        await loadAnalyzer();
        mocks.openCapture.mockResolvedValue({
          ok: false,
          status: 409,
          error: 'busy',
          detail: 'an update runs',
        });
        await startCapture('', 60);
        expect(session.line.value).toEqual({
          text: 'The device is busy: an update runs',
          error: true,
        });
        expect(session.phase.value).toBe('none');
      });
    });

    describe('On no answer within 10 s', () => {
      it('reads the status again and says that the board did not answer', async () => {
        await loadAnalyzer();
        mocks.openCapture.mockResolvedValue({
          ok: false,
          status: 0,
          error: 'timeout',
          detail: null,
        });
        calls = [];
        await startCapture('', 60);
        expect(calls).toContain('GET /device/status');
        expect(session.line.value?.text).toContain('No answer from the board');
        expect(session.phase.value).toBe('none');
      });
    });

    describe('On a channel or a board that cannot capture', () => {
      const refused = async (channel: string, mode: string) => {
        await loadAnalyzer();
        status.value = boardStatus({ mode });
        await startCapture(channel, 60);
        expect(opened).toEqual([]);
        expect(session.phase.value).toBe('none');
        expect(session.line.value?.error).toBe(true);
        return session.line.value?.text;
      };

      it('says so', async () => {
        expect(await refused('27', 'BR_RUNNING')).toBe('The channel must be empty or 11 to 26.');
        expect(await refused('', 'NO_RADIO')).toBe('The border router is not running (NO_RADIO).');
        expect(await refused('', 'SNIFFER')).toBe('A capture is already running.');
      });

      it('says that Thread is still starting after a capture, and only then', async () => {
        const starting = boardStatus({ mode: 'STARTING', sniffer: { active: false } });
        board.status = () => json(starting);
        expect(await refused('', 'STARTING')).toBe('The border router is not running (STARTING).');
        status.value = boardStatus();
        const stream = await capture();
        board.status = () => json(starting);
        stream.on.end('ended');
        await settle();
        newCapture();
        await startCapture('', 60);
        expect(opened).toHaveLength(1);
        expect(session.line.value).toEqual({
          text: 'Thread is still starting after the last capture. Try again in a few seconds.',
          error: true,
        });
      });

      it('asks the board again when the last status is old', async () => {
        await loadAnalyzer();
        status.value = boardStatus({ mode: 'STARTING' });
        board.status = () => json(boardStatus());
        await startCapture('', 60);
        expect(opened).toHaveLength(1);
      });
    });

    describe('On a start after an earlier capture', () => {
      it('starts window, counts and "unsaved" over', async () => {
        const stream = await capture();
        stream.on.end('ended');
        await settle();
        expect(session.unsaved.value).toBe(true);
        status.value = boardStatus();
        await startCapture('', 60);
        expect(session.unsaved.value).toBe(false);
        expect(session.end.value).toBeNull();
        expect(currentCapture()).toBeNull();
        opened.at(-1)?.on.start(HEADER);
        expect(currentCapture()?.window.received).toBe(0);
      });
    });

    describe('On a second press', () => {
      it('starts one capture', async () => {
        await loadAnalyzer();
        await Promise.all([startCapture('', 60), startCapture('', 60)]);
        await startCapture('', 60);
        expect(opened).toHaveLength(1);
      });
    });

    describe('On limits set by a test', () => {
      it('uses them', async () => {
        (window as { __captureLimits?: unknown }).__captureLimits = {
          keep: 1,
          trimAt: 3,
          stoppedMax: 9,
        };
        await capture(3);
        expect(currentCapture()?.window.needsTrim).toBe(true);
      });

      it('uses the defaults without them', async () => {
        await capture(3);
        expect(currentCapture()?.window.needsTrim).toBe(false);
      });
    });
  });

  describe('connection watch', () => {
    const idle = (over = {}) => boardStatus({ sniffer: { active: false, ...over } });

    describe('On a quiet channel while the board answers', () => {
      it('goes on', async () => {
        await capture(0);
        for (let i = 0; i < 10; i++) {
          await vi.advanceTimersByTimeAsync(5000);
          status.value = { ...capturing };
        }
        expect(session.phase.value).toBe('capturing');
      });
    });

    describe('On a board that stops answering', () => {
      it('ends as "connection" and closes the request', async () => {
        const stream = await capture();
        await vi.advanceTimersByTimeAsync(10_000);
        reachable.value = false;
        await settle();
        expect(session.phase.value).toBe('ended');
        expect(session.end.value).toBe('connection');
        expect(stream.signal.aborted).toBe(true);
        expect(currentCapture()?.window.held).toBe(3);
      });

      it('goes on while frames arrive, until none came for 10 s', async () => {
        const stream = await capture();
        reachable.value = false;
        for (let i = 0; i < 6; i++) {
          await vi.advanceTimersByTimeAsync(4000);
          stream.on.frames([frame(1)]);
        }
        expect(session.phase.value).toBe('capturing');
        await vi.advanceTimersByTimeAsync(9900);
        expect(session.phase.value).toBe('capturing');
        await vi.advanceTimersByTimeAsync(200);
        expect(session.end.value).toBe('connection');
      });

      it('goes on when it answers again', async () => {
        await capture();
        reachable.value = false;
        await vi.advanceTimersByTimeAsync(5000);
        reachable.value = true;
        await vi.advanceTimersByTimeAsync(20_000);
        expect(session.phase.value).toBe('capturing');
      });
    });

    describe('On a status without a capture while the stream stays open', () => {
      it.each([
        [false, 'connection'],
        [true, 'radio_fault'],
      ])('ends after 3 s (radio fault: %s) as "%s"', async (fault, reason) => {
        const stream = await capture();
        board.status = () => json(idle({ ended_by_fault: fault }));
        status.value = idle({ ended_by_fault: fault });
        await vi.advanceTimersByTimeAsync(2900);
        expect(session.phase.value).toBe('capturing');
        await vi.advanceTimersByTimeAsync(200);
        expect(session.end.value).toBe(reason);
        expect(stream.signal.aborted).toBe(true);
      });

      it('takes what still arrives, until nothing came for 3 s', async () => {
        const stream = await capture();
        board.status = () => json(idle());
        status.value = idle();
        for (let i = 0; i < 5; i++) {
          await vi.advanceTimersByTimeAsync(2000);
          stream.on.frames([frame(1)]);
        }
        expect(session.phase.value).toBe('capturing');
        await vi.advanceTimersByTimeAsync(3100);
        expect(session.end.value).toBe('connection');
        expect(currentCapture()?.window.held).toBe(8);
      });

      it('goes on when a status asked for after the start says that it runs', async () => {
        await capture();
        status.value = idle();
        await vi.advanceTimersByTimeAsync(6000);
        expect(session.phase.value).toBe('capturing');
      });

      it('leaves the reason to the stream when it ends in time', async () => {
        const stream = await capture();
        board.status = () => json(idle());
        status.value = idle();
        await vi.advanceTimersByTimeAsync(1000);
        stream.on.end('ended');
        await vi.advanceTimersByTimeAsync(5000);
        expect(session.end.value).toBe('finished');
      });
    });

    describe('On a length that has passed by 15 s', () => {
      it('ends as "connection"', async () => {
        await capture();
        await vi.advanceTimersByTimeAsync(74_000);
        expect(session.phase.value).toBe('capturing');
        await vi.advanceTimersByTimeAsync(1500);
        expect(session.end.value).toBe('connection');
      });
    });
  });

  describe('stopCapture', () => {
    describe('On a running capture', () => {
      it('asks the board to stop and keeps the frames', async () => {
        const stream = await capture();
        await stopCapture();
        expect(calls).toContain('DELETE /device/sniffer');
        expect(stream.signal.aborted).toBe(false);
        stream.on.end('ended');
        await settle();
        expect(session.end.value).toBe('finished');
        expect(currentCapture()?.window.held).toBe(3);
      });

      it('is finished also when the stream does not end by itself', async () => {
        await capture();
        await stopCapture();
        board.status = () => json(boardStatus({ sniffer: { active: false } }));
        status.value = boardStatus({ sniffer: { active: false } });
        await vi.advanceTimersByTimeAsync(3500);
        expect(session.end.value).toBe('finished');
      });
    });

    describe('On a board that does not answer', () => {
      it("closes the page's own request and says so", async () => {
        const stream = await capture();
        board.stop = () => Promise.reject(new TypeError('gone'));
        await stopCapture();
        expect(stream.signal.aborted).toBe(true);
        expect(session.phase.value).toBe('ended');
        expect(session.end.value).toBe('finished');
        expect(session.line.value).toEqual({
          text: 'The board did not answer, so this page closed the capture itself. The board ends it when it notices.',
          error: false,
        });
      });
    });

    describe('On a board that refuses to stop', () => {
      it('closes the request too, with the reason of the board', async () => {
        const stream = await capture();
        board.stop = () => json({ error: 'internal' }, 500);
        await stopCapture();
        expect(stream.signal.aborted).toBe(true);
        expect(session.line.value?.text).toContain('HTTP 500');
      });
    });

    describe('On a capture somebody else runs', () => {
      it('stops it and says so', async () => {
        await stopCapture();
        expect(calls).toContain('DELETE /device/sniffer');
        expect(session.line.value).toEqual({ text: 'Capture stopped.', error: false });
        expect(session.phase.value).toBe('none');
      });
    });
  });

  describe('end', () => {
    const end = async (answers: (() => Response | Promise<Response>)[], how = 'ended') => {
      const stream = await capture();
      board.status = () => (answers.shift() ?? (() => json(boardStatus())))();
      stream.on.end(how);
      await settle();
    };
    const fault = () => json(boardStatus({ sniffer: { active: false, ended_by_fault: true } }));
    const gone = () => Promise.reject(new TypeError('gone'));

    it('is "finished" when the board closed the stream', async () => {
      await end([]);
      expect(session.phase.value).toBe('ended');
      expect(session.end.value).toBe('finished');
    });

    it('is "radio fault" when the status read afterwards names one', async () => {
      await end([fault]);
      expect(session.end.value).toBe('radio_fault');
    });

    it('asks once more when the status cannot be read', async () => {
      await end([gone, fault]);
      expect(session.end.value).toBe('radio_fault');
    });

    it('is "finished" when it cannot be read, whatever the last status said', async () => {
      const stream = await capture();
      status.value = boardStatus({ sniffer: { active: true, ended_by_fault: true } });
      board.status = gone;
      stream.on.end('ended');
      await settle();
      expect(session.end.value).toBe('finished');
    });

    it('is "connection" when the connection was lost, and keeps the frames', async () => {
      await end([fault], 'lost');
      expect(session.end.value).toBe('connection');
      expect(currentCapture()?.window.held).toBe(3);
    });

    it('keeps when it was', async () => {
      const stream = await capture();
      await vi.advanceTimersByTimeAsync(9000);
      stream.on.end('ended');
      await vi.advanceTimersByTimeAsync(5000);
      const { startedAt, endedAt } = session;
      expect((endedAt.value ?? 0) - (startedAt.value ?? 0)).toBe(9000);
      newCapture();
      expect(endedAt.value).toBeNull();
    });

    it('keeps the number of dropped frames, with those of the last seconds', async () => {
      const dropped = (drops: number, active: boolean) =>
        boardStatus({ mode: active ? 'SNIFFER' : 'BR_RUNNING', sniffer: { active, drops } });
      const stream = await capture();
      status.value = dropped(3, true);
      expect(session.drops.value).toBe(3);
      board.status = () => json(dropped(5, false));
      stream.on.end('ended');
      await settle();
      expect(session.drops.value).toBe(5);
      // Somebody else's capture counts anew.
      status.value = dropped(1, true);
      expect(session.drops.value).toBe(5);
      newCapture();
      expect(session.drops.value).toBe(0);
    });
  });

  describe('addNetworkKey, removeNetworkKey', () => {
    describe('On a key that is wrong or already there', () => {
      it('gives the problem and changes nothing', async () => {
        await loadAnalyzer();
        expect(add('12')).toBe('This key has 2 hex digits. It needs 32.');
        expect(add(KEY)).toBe("This is this board's own key. It is always used.");
        await settle();
        expect(session.keys.value).toEqual([]);
        expect(analyzers).toHaveLength(1);
      });
    });

    describe('On a key during a capture', () => {
      it('restarts the analyzer with the new keys, and not the capture', async () => {
        const stream = await capture();
        const seen: string[] = [];
        const stop = session.analyzer.subscribe((a) => seen.push(a));
        expect(add(OTHER)).toBe('');
        await settle();
        stop();
        expect(seen).toEqual(['running', 'restarting', 'running']);
        expect(running()).toHaveLength(1);
        expect(running()[0]?.setup.keyFiles.ieee802154_keys).toContain('ff:ee:dd');
        expect(stream.signal.aborted).toBe(false);
        expect(opened).toHaveLength(1);

        removeNetworkKey(session.keys.value[0]?.id as string);
        await settle();
        expect(running()[0]?.setup.keyFiles.ieee802154_keys).not.toContain('ff:ee:dd');
      });
    });

    describe('On two keys in a row, and on a key while the analyzer starts', () => {
      it('leaves one analyzer, with all keys', async () => {
        const loading = loadAnalyzer();
        await settle();
        add(OTHER);
        await loading;
        add('11'.repeat(16));
        add('22'.repeat(16), 'zigbee');
        await settle();
        expect(running()).toHaveLength(1);
        const files = (running()[0] as FakeAnalyzer).setup.keyFiles;
        expect(files.ieee802154_keys?.trim().split('\n')).toHaveLength(3);
        expect(files.zigbee_pc_keys).toContain('22:22');
      });
    });

    describe('On an analyzer that is not loaded', () => {
      it('only changes the list', async () => {
        expect(add(OTHER)).toBe('');
        await settle();
        expect(session.keys.value).toMatchObject([{ kind: 'thread', hex: OTHER }]);
        expect(mocks.startAnalyzer).not.toHaveBeenCalled();
      });
    });

    describe('On a key to remember', () => {
      it('is there again after a reload, and gone after it was removed', () => {
        add(OTHER, 'zigbee', true);
        add(KEY);
        resetSession();
        expect(session.keys.value).toMatchObject([{ kind: 'zigbee', hex: OTHER }]);
        removeNetworkKey(session.keys.value[0]?.id as string);
        expect(localStorage.getItem(CAPTURE_KEYS)).toBeNull();
      });
    });
  });

  describe('restartAnalyzer', () => {
    describe('On an analyzer that does not start', () => {
      it('stays "stopped" with the reason', async () => {
        await loadAnalyzer();
        reportStopped(running()[0] as Analyzer, new AnalyzerStopped('silent', 'no answer'), true);
        expect(session.stopped.value).toEqual({ cause: 'silent', reason: 'no answer' });
        startResults = ['no memory'];
        await restartAnalyzer();
        expect(session.analyzer.value).toBe('stopped');
        expect(session.stopped.value).toEqual({ cause: 'crash', reason: 'no memory' });
        await restartAnalyzer();
        expect(session.analyzer.value).toBe('running');
        expect(session.stopped.value).toBeNull();
      });
    });

    describe('On an analyzer that stops by itself', () => {
      const stop = async () => {
        const analyzer = running()[0] as FakeAnalyzer;
        analyzer.stopped = true;
        reportStopped(analyzer, new AnalyzerStopped('crash', 'boom'), false);
        const { value } = session.analyzer;
        await settle();
        return value;
      };

      it('starts it again without being asked, and the capture goes on', async () => {
        await capture(1);
        expect(await stop()).toBe('restarting');
        expect(session.analyzer.value).toBe('running');
        expect(session.stopped.value).toBeNull();
        expect(running()).toHaveLength(1);
        expect(session.phase.value).toBe('capturing');
        expect(opened).toHaveLength(1);
      });

      it('does so three times within a minute, and then leaves it stopped', async () => {
        await loadAnalyzer();
        for (let i = 0; i < 3; i++) expect(await stop()).toBe('restarting');
        expect(await stop()).toBe('stopped');
        expect(session.analyzer.value).toBe('stopped');
        expect(session.stopped.value).toEqual({ cause: 'crash', reason: 'boom' });
      });

      it('does so again after a minute', async () => {
        await loadAnalyzer();
        for (let i = 0; i < 3; i++) await stop();
        await vi.advanceTimersByTimeAsync(60_001);
        expect(await stop()).toBe('restarting');
      });

      it('leaves it stopped when it does not start', async () => {
        await loadAnalyzer();
        startResults = ['no memory'];
        await stop();
        expect(session.analyzer.value).toBe('stopped');
        expect(session.stopped.value).toEqual({ cause: 'crash', reason: 'no memory' });
      });

      it('leaves it stopped when the typed filter did it', async () => {
        await loadAnalyzer();
        reportStopped(running()[0] as Analyzer, new AnalyzerStopped('crash', 'boom'), true);
        await settle();
        expect(session.analyzer.value).toBe('stopped');
      });
    });

    describe('On an error of an analyzer that was replaced', () => {
      it('ignores it', async () => {
        await loadAnalyzer();
        const old = running()[0] as Analyzer;
        await restartAnalyzer();
        reportStopped(old, new AnalyzerStopped('closed', 'closed'), false);
        reportStopped(old, new AnalyzerStopped('crash', 'boom'), false);
        expect(session.analyzer.value).toBe('running');
      });
    });
  });

  describe('hooks', () => {
    it('tell about frames, analyzers and captures', async () => {
      const told: string[] = [];
      onFrames(() => told.push('frames'));
      onAnalyzer((analyzer) => told.push(analyzer ? 'analyzer' : 'no analyzer'));
      onCapture(() => told.push(currentCapture() ? 'capture' : 'no capture'));
      const stream = await capture(1);
      expect(told).toEqual(['no analyzer', 'analyzer', 'no capture', 'capture', 'frames']);
      told.length = 0;
      add(OTHER);
      await settle();
      reportStopped(running()[0] as Analyzer, new AnalyzerStopped('crash', 'x'), true);
      stream.on.end('ended');
      newCapture();
      expect(told).toEqual(['no analyzer', 'analyzer', 'no analyzer', 'no capture']);
    });

    it('a stopped analyzer lets frames leave only at its own limit', async () => {
      (window as { __captureLimits?: unknown }).__captureLimits = {
        keep: 2,
        trimAt: 3,
        stoppedMax: 6,
      };
      const stream = await capture(3);
      expect(currentCapture()?.window.held).toBe(3);
      reportStopped(running()[0] as Analyzer, new AnalyzerStopped('crash', 'x'), true);
      stream.on.frames([frame(4), frame(5)]);
      expect(currentCapture()?.window.held).toBe(5);
      stream.on.frames([frame(6)]);
      expect(currentCapture()?.window.held).toBe(2);
    });
  });

  describe('savePcap', () => {
    it("gives a file with the window's frames, and nothing is unsaved until another arrives", async () => {
      const stream = await capture(2);
      const saved: { name: string; blob: Blob }[] = [];
      let blob!: Blob;
      vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => {
        blob = b as Blob;
        return 'blob:x';
      });
      const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
        this: HTMLAnchorElement,
      ) {
        saved.push({ name: this.download, blob });
      });
      expect(session.unsaved.value).toBe(true);
      savePcap();
      expect(saved[0]?.name).toBe('sniffer.pcap');
      expect(new Uint8Array(await blob.arrayBuffer())).toEqual(
        currentCapture()?.window.savedFile(),
      );
      expect(session.unsaved.value).toBe(false);
      stream.on.frames([frame(3)]);
      expect(session.unsaved.value).toBe(true);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(revoke).toHaveBeenCalledWith('blob:x');
      vi.restoreAllMocks();
    });
  });

  describe('newCapture', () => {
    it('drops the frames and goes back to the form, with everything else kept', async () => {
      const stream = await capture();
      add(OTHER);
      stream.on.end('ended');
      await settle();
      session.channel.value = '15';
      newCapture();
      expect(currentCapture()).toBeNull();
      expect(session.phase.value).toBe('none');
      expect(session.unsaved.value).toBe(false);
      expect(session.channel.value).toBe('15');
      expect(session.duration.value).toBe(60);
      expect(session.keys.value).toHaveLength(1);
      expect(session.analyzer.value).toBe('running');
    });

    it('does nothing while a capture runs', async () => {
      await capture();
      newCapture();
      expect(session.phase.value).toBe('capturing');
    });
  });

  describe('discard', () => {
    it('closes a running capture, drops its frames and keeps the analyzer', async () => {
      const stream = await capture();
      discard();
      expect(stream.signal.aborted).toBe(true);
      expect(currentCapture()).toBeNull();
      expect(session.phase.value).toBe('none');
      expect(session.unsaved.value).toBe(false);
      expect(session.analyzer.value).toBe('running');
      expect(session.load.value).toEqual({ state: 'loaded' });
    });

    it('closes one that is starting, and ignores its answer', async () => {
      await loadAnalyzer();
      let answer!: (r: unknown) => void;
      let signal!: AbortSignal;
      mocks.openCapture.mockImplementation((_u: string, _on: unknown, s: AbortSignal) => {
        signal = s;
        return new Promise((resolve) => {
          answer = resolve;
        });
      });
      const start = startCapture('', 60);
      await settle();
      discard();
      expect(signal.aborted).toBe(true);
      answer({ ok: true });
      await start;
      expect(session.phase.value).toBe('none');
      expect(session.line.value).toBeNull();
    });

    it('starts nothing when it comes before the request', async () => {
      await loadAnalyzer();
      const start = startCapture('', 60);
      discard();
      await start;
      expect(opened).toEqual([]);
      expect(session.phase.value).toBe('none');
    });
  });
});
