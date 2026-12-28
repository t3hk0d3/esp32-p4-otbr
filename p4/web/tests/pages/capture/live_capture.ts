// A capture for tests of the live view: the real session and decoding, with a fake analyzer, board and stream.
import { act } from '@testing-library/preact';
import { type Mock, vi } from 'vitest';
import type { DeviceStatus } from '../../../src/api/types';
import { AnalyzerStopped } from '../../../src/pages/capture/analyzer_client';
import type { FrameField } from '../../../src/pages/capture/analyzer_types';
import { resetDecode } from '../../../src/pages/capture/capture_decode';
import {
  loadAnalyzer,
  reportStopped,
  resetSession,
  startCapture,
} from '../../../src/pages/capture/capture_session';
import type { WindowLimits } from '../../../src/pages/capture/frame_window';
import { reachable, status } from '../../../src/state/board';
import { type FakeAnalyzer, fakeAnalyzer, fakeRecord } from './fake_analyzer';

/** The mocks each test file puts in place of the download, the analyzer's start and the stream. */
export type LiveMocks = { loadAnalyzerFiles: Mock; startAnalyzer: Mock; openCapture: Mock };
type Stream = {
  start(header: Uint8Array): void;
  frames(records: Uint8Array[]): void;
  end(how: 'ended' | 'lost'): void;
};

const IDLE = { mode: 'BR_RUNNING', thread: null, sniffer: { active: false } } as DeviceStatus;
const CAPTURING = {
  ...IDLE,
  mode: 'SNIFFER',
  sniffer: { active: true, channel: 15, drops: 0 },
} as DeviceStatus;

export function liveCapture(mocks: LiveMocks) {
  let stream: Stream | null = null;
  let lastId = 0;
  const live = {
    /** The analyzer started last. */
    analyzer: fakeAnalyzer(),
    /** Set on every analyzer that starts. */
    set: {} as Partial<FakeAnalyzer>,
    board: IDLE,
    /** The requests to the board, such as "DELETE /device/sniffer". */
    calls: [] as string[],

    setUp(): void {
      vi.useFakeTimers();
      localStorage.clear();
      live.set = {};
      live.board = IDLE;
      live.calls = [];
      lastId = 0;
      mocks.loadAnalyzerFiles.mockReset().mockResolvedValue({ ok: true, files: {} });
      mocks.startAnalyzer.mockReset().mockImplementation(async () => {
        live.analyzer = Object.assign(fakeAnalyzer(), live.set);
        return { ok: true, analyzer: live.analyzer };
      });
      mocks.openCapture.mockReset().mockImplementation(async (_url: string, on: Stream) => {
        stream = on;
        live.board = CAPTURING;
        return { ok: true };
      });
      vi.stubGlobal('fetch', async (path: string, init: RequestInit = {}) => {
        live.calls.push(`${init.method ?? 'GET'} ${path}`);
        if (path === '/device/status') return new Response(JSON.stringify(live.board));
        return new Response('', { status: path === '/node/dataset/active' ? 204 : 200 });
      });
      status.value = IDLE;
      reachable.value = true;
      resetSession();
      resetDecode();
    },
    tearDown(): void {
      resetSession();
      resetDecode();
      status.value = null;
      delete window.__captureLimits;
      vi.useRealTimers();
      vi.unstubAllGlobals();
    },

    async pass(ms = 0): Promise<void> {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
      // What was drawn can ask the analyzer for more.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
    },
    async begin(limits?: WindowLimits): Promise<void> {
      if (limits) window.__captureLimits = limits;
      await act(async () => {
        await loadAnalyzer();
        await startCapture('15', 600);
        await vi.advanceTimersByTimeAsync(0);
        stream?.start(new Uint8Array(24));
      });
    },
    /** Frames arrive and are decoded. */
    async arrive(count: number, flags = 0): Promise<void> {
      const records = Array.from({ length: count }, () => fakeRecord(++lastId, flags));
      await act(async () => {
        stream?.frames(records);
        await vi.advanceTimersByTimeAsync(1000);
      });
    },
    /** The capture ends; the board then says `sniffer`. */
    async end(how: 'ended' | 'lost' = 'ended', sniffer: object = {}): Promise<void> {
      live.board = { ...IDLE, mode: 'STARTING', sniffer: { active: false, ...sniffer } };
      await act(async () => {
        stream?.end(how);
        await vi.advanceTimersByTimeAsync(0);
      });
    },
    async boardSays(more: Partial<DeviceStatus>): Promise<void> {
      live.board = { ...live.board, ...more };
      await act(async () => {
        status.value = live.board;
      });
    },
    /** The analyzer stops at the next request that starts so, for the first time: it is started again by itself. */
    async stumble(at = 'append'): Promise<void> {
      live.analyzer.stopsAt = (request) => (request.startsWith(at) ? 'crash' : undefined);
      await live.arrive(1);
    },
    /** The same after it was started again by itself as often as it is within a minute: it stays stopped. */
    async crash(at = 'append', cause: 'crash' | 'silent' = 'crash'): Promise<void> {
      for (let i = 0; i < 3; i++) {
        act(() => reportStopped(live.analyzer, new AnalyzerStopped('crash', 'boom'), false));
        await live.pass(1000);
      }
      live.analyzer.stopsAt = (request) => (request.startsWith(at) ? cause : undefined);
      await live.arrive(1);
    },
  };
  return live;
}

/** A ping reply from 0x0400 to 0x0800. */
export const PING_FIELDS: FrameField[] = [
  ['Destination: 0x0800', 'wpan.dst16 == 0x0800'],
  ['Source: 0x0400', 'wpan.src16 == 0x0400'],
  ['Extended Source: 02:00:00:00:00:00:0a:01', 'wpan.src64 == 02:00:00:00:00:00:0a:01'],
  ['Hop Limit: 64', 'ipv6.hlim == 64'],
  ['Type: Echo (ping) reply (129)', 'icmpv6.type == 129'],
  ['Internet Control Message Protocol v6', 'icmpv6'],
].map(([label = '', filter = '']) => ({
  label,
  filter,
  start: 0,
  length: 1,
  view: 0,
  reference: null,
  children: [],
}));

/** What makes the fake analyzer answer about pings, and take the filters made from them. */
export const PINGS: Partial<FakeAnalyzer> = {
  checkFilter: async () => null,
  frame: async (number) => ({
    number,
    views: [{ name: 'Raw', bytes: new Uint8Array(4) }],
    fields: PING_FIELDS,
  }),
};

/** Lengths for scrolling, which happy-dom does not have: `height` for every element that scrolls. */
export function stubScrolling(height: number): () => void {
  const proto = HTMLElement.prototype;
  const tops = new WeakMap<HTMLElement, number>();
  const contentOf = (el: HTMLElement) =>
    [...el.children].reduce(
      (sum, c) => sum + (Number.parseFloat((c as HTMLElement).style.height) || 0),
      0,
    );
  const names = ['clientHeight', 'scrollHeight', 'scrollTop'] as const;
  const before = names.map((name) => Object.getOwnPropertyDescriptor(proto, name));
  const mostOf = (el: HTMLElement) => Math.max(0, el.scrollHeight - el.clientHeight);
  Object.defineProperties(proto, {
    clientHeight: { configurable: true, get: () => height },
    scrollHeight: {
      configurable: true,
      get(this: HTMLElement) {
        return Math.max(height, contentOf(this));
      },
    },
    scrollTop: {
      configurable: true,
      get(this: HTMLElement) {
        return Math.min(tops.get(this) ?? 0, mostOf(this));
      },
      set(this: HTMLElement, top: number) {
        tops.set(this, Math.max(0, Math.min(top, mostOf(this))));
      },
    },
  });
  return () => {
    names.forEach((name, i) => {
      const descriptor = before[i];
      if (descriptor) Object.defineProperty(proto, name, descriptor);
      else delete (proto as unknown as Record<string, unknown>)[name];
    });
  };
}
