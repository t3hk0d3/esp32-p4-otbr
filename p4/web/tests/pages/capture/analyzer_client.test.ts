import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type Analyzer,
  AnalyzerStopped,
  startAnalyzer,
} from '../../../src/pages/capture/analyzer_client';
import type { AnalyzerFiles, WorkerRequest } from '../../../src/pages/capture/analyzer_types';

const FILES: AnalyzerFiles = {
  js: new ArrayBuffer(3),
  wasmGz: new ArrayBuffer(4),
  dataGz: new ArrayBuffer(5),
};
const SETUP = { keyFiles: { zigbee_pc_keys: 'x' }, meshLocalPrefix: null };
type Sent = { code?: string; request: { id: number } & WorkerRequest };

/** The frame's window: keeps what the page sends, and answers when the test says so. */
class FakeWindow {
  sent: Sent[] = [];
  transferred: unknown[] = [];
  postMessage(message: Sent, _target: string, transfer: unknown[] = []) {
    this.sent.push(message);
    this.transferred.push(...transfer);
  }
  get last(): Sent {
    return this.sent.at(-1) as Sent;
  }
  say(data: unknown, source: unknown = this) {
    const event = new MessageEvent('message', { data });
    Object.defineProperty(event, 'source', { value: source });
    window.dispatchEvent(event);
  }
  answer(value: unknown) {
    this.say({ id: this.last.request.id, value });
  }
}

let frameWindow: FakeWindow;
let now = 0;
const frame = () => document.querySelector('iframe');
const settle = () => vi.advanceTimersByTimeAsync(0);
/** Lets the time pass in ticks of a second, as a running page sees it. */
async function pass(seconds: number) {
  for (let i = 0; i < seconds; i++) {
    now += 1000;
    await vi.advanceTimersByTimeAsync(1000);
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  frameWindow = new FakeWindow();
  const create = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
    const element = create(tag);
    if (tag === 'iframe')
      Object.defineProperty(element, 'contentWindow', { value: frameWindow, configurable: true });
    return element;
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const f of document.querySelectorAll('iframe')) f.remove();
});

async function started(): Promise<Analyzer> {
  const starting = startAnalyzer(FILES, SETUP);
  frameWindow.say({ ready: true });
  frameWindow.answer('5.0.0');
  const result = await starting;
  if (!result.ok) throw new Error(result.failure.detail);
  return result.analyzer;
}

/** How a request ended: the value, or the error. */
const outcome = (request: Promise<unknown>) =>
  request.then(
    (value) => ({ value, error: undefined }),
    (error: AnalyzerStopped) => ({ value: undefined, error }),
  );

const ROW = {
  number: 1,
  source: 'a',
  destination: 'b',
  protocol: 'c',
  rssi: 'd',
  info: 'e',
  encrypted: true,
};
const FIELD = {
  label: 'x',
  start: 0,
  length: 1,
  view: 0,
  reference: null,
  filter: 'mle',
  children: [],
};

describe('analyzer_client', () => {
  describe('startAnalyzer', () => {
    describe('On an analyzer that starts', () => {
      it('gives the Wireshark version', async () => {
        expect((await started()).version).toBe('5.0.0');
      });

      it('has a hidden frame that allows only scripts and no connection', async () => {
        await started();
        expect(frame()?.hidden).toBe(true);
        expect(frame()?.getAttribute('sandbox')).toBe('allow-scripts');
        expect(frame()?.getAttribute('srcdoc')).toContain(
          "default-src 'none'; script-src 'unsafe-inline' blob: 'wasm-unsafe-eval' 'unsafe-eval'; worker-src blob:; connect-src 'none'",
        );
      });

      it('sends the worker, the files and the settings once the frame is ready', async () => {
        const starting = startAnalyzer(FILES, SETUP);
        expect(frameWindow.sent).toEqual([]);
        frameWindow.say({ ready: true });
        expect(frameWindow.sent).toHaveLength(1);
        expect(frameWindow.last.code).toContain('loadWiregasm');
        expect(frameWindow.last.request).toMatchObject({ op: 'start', files: FILES, setup: SETUP });
        frameWindow.answer('5.0.0');
        await starting;
      });

      it('leaves the files with the page, for a restart', async () => {
        await started();
        expect(frameWindow.transferred).toEqual([]);
        expect(FILES.wasmGz.byteLength).toBe(4);
      });

      it('puts no key into the frame’s document', async () => {
        const starting = startAnalyzer(FILES, { ...SETUP, keyFiles: { zigbee_pc_keys: 'SECRET' } });
        expect(frame()?.getAttribute('srcdoc')).not.toContain('SECRET');
        frameWindow.say({ ready: true });
        frameWindow.answer('5');
        await starting;
      });
    });

    describe('On an analyzer that does not start', () => {
      it.each([
        [
          'the worker reports it',
          () => frameWindow.say({ id: 1, error: 'no memory' }),
          'no memory',
        ],
        ['the worker fails', () => frameWindow.say({ crash: 'blocked' }), 'blocked'],
      ])(
        'fails as "unsupported" with the reason when %s, and removes the frame',
        async (_, act, reason) => {
          const starting = startAnalyzer(FILES, SETUP);
          frameWindow.say({ ready: true });
          act();
          const result = await starting;
          expect(result).toMatchObject({ ok: false, failure: { kind: 'unsupported' } });
          expect(!result.ok && result.failure.detail).toContain(reason);
          expect(frame()).toBeNull();
        },
      );

      it('fails the same way when nothing is heard for 30 s', async () => {
        const starting = startAnalyzer(FILES, SETUP);
        await pass(31);
        expect(await starting).toMatchObject({ ok: false, failure: { kind: 'unsupported' } });
        expect(frame()).toBeNull();
      });
    });
  });

  describe('append', () => {
    describe('On new whole frames', () => {
      it('sends only those bytes, and keeps the page’s own', async () => {
        const analyzer = await started();
        const all = new Uint8Array([1, 2, 3, 4, 5]);
        const appended = analyzer.append(all.subarray(1, 3));
        const { request } = frameWindow.last;
        const sent = request.op === 'append' ? request.frames : new Uint8Array();
        expect([...sent]).toEqual([2, 3]);
        expect(sent.buffer.byteLength).toBe(2);
        frameWindow.answer(7);
        expect(await appended).toBe(7);
        expect([...all]).toEqual([1, 2, 3, 4, 5]);
      });
    });
  });

  describe('any request', () => {
    describe('On an answer as expected', () => {
      it('gives only the fields the page knows', async () => {
        const analyzer = await started();
        const rows = analyzer.rows('coap', 0, 5);
        frameWindow.answer({ matched: 1, from: 0, rows: [{ ...ROW, extra: 1 }], more: 2 });
        expect(await rows).toEqual({ matched: 1, from: 0, rows: [ROW] });

        const detail = analyzer.frame(1);
        const child = { ...FIELD, reference: 4 };
        frameWindow.answer({
          number: 1,
          views: [{ name: 'raw', bytes: new Uint8Array([9]), more: 1 }],
          fields: [{ ...FIELD, children: [{ ...child, more: 1 }] }],
        });
        expect(await detail).toEqual({
          number: 1,
          views: [{ name: 'raw', bytes: new Uint8Array([9]) }],
          fields: [{ ...FIELD, children: [child] }],
        });

        const check = analyzer.checkFilter('x');
        frameWindow.answer(null);
        expect(await check).toBeNull();
        const origins = analyzer.origins(9);
        frameWindow.answer([1, 9]);
        expect(await origins).toEqual([1, 9]);
      });
    });

    describe('On a second one while one is open', () => {
      it('is refused, and the first one goes on', async () => {
        const analyzer = await started();
        const first = analyzer.origins(3);
        await expect(analyzer.origins(3)).rejects.toThrow('busy');
        frameWindow.answer([]);
        expect(await first).toEqual([]);
      });
    });

    describe('On a crash', () => {
      it.each([
        ['reported by the worker', () => frameWindow.say({ id: 2, error: 'unreachable' })],
        ['of the worker itself', () => frameWindow.say({ crash: 'unreachable' })],
      ])('%s rejects the open request with "crash" and the reason', async (_, act) => {
        const analyzer = await started();
        const request = outcome(analyzer.origins(3));
        act();
        const { error } = await request;
        expect(error).toBeInstanceOf(AnalyzerStopped);
        expect(error).toMatchObject({ cause: 'crash', message: 'unreachable' });
        expect(frame()).toBeNull();
      });

      it('makes later requests fail the same way', async () => {
        const analyzer = await started();
        frameWindow.say({ crash: 'unreachable' });
        expect((await outcome(analyzer.origins(3))).error).toMatchObject({ cause: 'crash' });
      });
    });

    describe('On an answer that is not what was asked for', () => {
      const detail = { number: 1, views: [], fields: [FIELD] };
      it.each<[string, (a: Analyzer) => Promise<unknown>, unknown]>([
        ['a count that is a text', (a) => a.append(new Uint8Array(1)), '4'],
        ['a count below zero', (a) => a.replace(new Uint8Array(1)), -1],
        ['no rows', (a) => a.rows('', 0, 5), { matched: 1, from: 0 }],
        ['too many rows', (a) => a.rows('', 0, 1), { matched: 2, from: 0, rows: [ROW, ROW] }],
        [
          'a row with an element',
          (a) => a.rows('', 0, 5),
          { matched: 1, from: 0, rows: [{ ...ROW, info: { type: 'img' } }] },
        ],
        [
          'a row without a number',
          (a) => a.rows('', 0, 5),
          { matched: 1, from: 0, rows: [{ ...ROW, number: Number.NaN }] },
        ],
        ['a reason that is no text', (a) => a.checkFilter('x'), 7],
        ['an origin after the limit', (a) => a.origins(5), [6]],
        [
          'bytes that are a text',
          (a) => a.frame(1),
          { ...detail, views: [{ name: 'raw', bytes: 'x' }] },
        ],
        [
          'a field with a wrong child',
          (a) => a.frame(1),
          { ...detail, fields: [{ ...FIELD, children: [{ label: 'x' }] }] },
        ],
        ['another frame', (a) => a.frame(2), detail],
        ['nothing', (a) => a.frame(1), undefined],
      ])('%s rejects with "crash"', async (_, ask, value) => {
        const analyzer = await started();
        const request = outcome(ask(analyzer));
        frameWindow.answer(value);
        expect((await request).error).toMatchObject({ cause: 'crash' });
        expect(frame()).toBeNull();
      });
    });

    describe('On no answer for 30 s', () => {
      it('rejects with "silent" and removes the frame', async () => {
        const analyzer = await started();
        let ended = false;
        const request = outcome(analyzer.origins(3)).finally(() => {
          ended = true;
        });
        await pass(29);
        expect(ended).toBe(false);
        await pass(2);
        expect((await request).error).toMatchObject({ cause: 'silent' });
        expect(frame()).toBeNull();
      });
    });

    describe('On timers that stood still with a request open', () => {
      it('waits for the answer', async () => {
        const analyzer = await started();
        const request = analyzer.origins(3);
        await pass(10);
        now += 3_600_000;
        await pass(10);
        frameWindow.answer([2]);
        expect(await request).toEqual([2]);
      });
    });

    describe('On a message from another window or of another request', () => {
      it('ignores it', async () => {
        const analyzer = await started();
        const request = analyzer.origins(3);
        const { id } = frameWindow.last.request;
        frameWindow.say({ id, value: [1] }, window);
        frameWindow.say({ id: id - 1, value: [1] });
        frameWindow.say('hello');
        frameWindow.say(null);
        await settle();
        frameWindow.answer([2]);
        expect(await request).toEqual([2]);
      });
    });
  });

  describe('stop', () => {
    describe('On a running analyzer', () => {
      it('removes the frame, and rejects the open request with "closed"', async () => {
        const urls = vi.spyOn(URL, 'createObjectURL');
        const analyzer = await started();
        const request = outcome(analyzer.origins(3));
        analyzer.stop();
        expect((await request).error).toMatchObject({ cause: 'closed' });
        expect(frame()).toBeNull();
        expect(vi.getTimerCount()).toBe(0);
        expect(urls).not.toHaveBeenCalled();
      });
    });

    describe('On an analyzer that has stopped already', () => {
      it('does nothing', async () => {
        const analyzer = await started();
        frameWindow.say({ crash: 'x' });
        analyzer.stop();
        expect((await outcome(analyzer.origins(1))).error).toMatchObject({ cause: 'crash' });
      });
    });
  });
});
