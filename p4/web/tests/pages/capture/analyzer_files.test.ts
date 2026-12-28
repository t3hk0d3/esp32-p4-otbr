// @vitest-environment node
// Node checks the checksum of a blob URL as a browser does, so "refused" is the real check here.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ANALYZER_BASE,
  ANALYZER_FILES,
  loadAnalyzerFiles,
  missingFeature,
} from '../../../src/pages/capture/analyzer_files';

const DIST = fileURLToPath(
  new URL('../../analyzer/node_modules/@goodtools/wiregasm/dist/', import.meta.url),
);
const real = new Map<string, Buffer>(
  ANALYZER_FILES.map((f) => [f.name, readFileSync(DIST + f.name)]),
);
const TOTAL = ANALYZER_FILES.reduce((sum, f) => sum + f.bytes, 0);
const WASM = 'wiregasm.wasm.gz';

type Asked = { name: string; url: string; init: RequestInit };
type Answer = (name: string) => Response | Promise<Response>;
const realFetch = globalThis.fetch;
let asked: Asked[] = [];

/** An answer whose body gives `parts`; with `open` it never ends. */
function body(parts: Uint8Array[], open = false): Response {
  let next = 0;
  return new Response(
    new ReadableStream({
      pull(c) {
        const part = parts[next++];
        if (part) c.enqueue(part);
        else if (!open) c.close();
        else return new Promise(() => {});
      },
    }),
  );
}

const whole: Answer = (name) => {
  const data = new Uint8Array(real.get(name) as Buffer);
  return body([data.subarray(0, 1000), data.subarray(1000)]);
};

/** The CDN, giving `answer`; blob URLs go to the real fetch. A request ends when its signal is aborted. */
function cdn(answer: Answer) {
  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    if (input.startsWith('blob:')) return realFetch(input, init);
    const name = input.slice(input.lastIndexOf('/') + 1);
    asked.push({ name, url: input, init });
    const aborted = new Promise<never>((_, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('gone', 'AbortError')));
    });
    aborted.catch(() => {});
    return Promise.race([answer(name), aborted]);
  });
}

function load(over: Partial<Parameters<typeof loadAnalyzerFiles>[0]> = {}) {
  return loadAnalyzerFiles({
    onProgress: () => {},
    signal: new AbortController().signal,
    fresh: false,
    ...over,
  });
}

beforeEach(() => {
  asked = [];
  vi.stubGlobal('Worker', class {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('analyzer_files', () => {
  describe('ANALYZER_FILES', () => {
    describe('Compared with the npm package 2.1.0', () => {
      it('has the checksum and the size of each of its files', () => {
        expect(ANALYZER_FILES.map((f) => f.name)).toEqual([
          'wiregasm.js',
          WASM,
          'wiregasm.data.gz',
        ]);
        for (const f of ANALYZER_FILES) {
          const data = real.get(f.name) as Buffer;
          expect(createHash('sha256').update(data).digest('base64'), f.name).toBe(f.sha256);
          expect(data.length, f.name).toBe(f.bytes);
        }
      });
    });
  });

  describe('missingFeature', () => {
    describe('On a browser with everything', () => {
      it('is null', async () => {
        expect(await missingFeature(globalThis)).toBeNull();
      });
    });
  });

  describe('loadAnalyzerFiles', () => {
    describe('On a browser that has what the analyzer needs', () => {
      it('requests the three pinned files of version 2.1.0, with no referrer and no credentials', async () => {
        cdn(whole);
        await load();
        expect(ANALYZER_BASE).toBe('https://cdn.jsdelivr.net/npm/@goodtools/wiregasm@2.1.0/dist/');
        expect(asked.map((a) => a.url).sort()).toEqual(
          ANALYZER_FILES.map((f) => ANALYZER_BASE + f.name).sort(),
        );
        for (const { init } of asked)
          expect(init).toMatchObject({
            referrerPolicy: 'no-referrer',
            credentials: 'omit',
            cache: 'default',
          });
      });

      it('reports downloaded and total bytes as data arrives', async () => {
        cdn(whole);
        const seen: [number, number][] = [];
        await load({ onProgress: (done, total) => seen.push([done, total]) });
        expect(seen[0]).toEqual([1000, TOTAL]);
        expect(seen.at(-1)).toEqual([TOTAL, TOTAL]);
        expect(seen.map(([done]) => done)).toEqual(
          seen.map(([done]) => done).sort((a, b) => a - b),
        );
      });

      it('gives the checked files', async () => {
        cdn(whole);
        const r = await load();
        if (!('files' in r)) throw new Error('no files');
        expect(Buffer.from(r.files.js).equals(real.get('wiregasm.js') as Buffer)).toBe(true);
        expect(Buffer.from(r.files.wasmGz).equals(real.get(WASM) as Buffer)).toBe(true);
        expect(Buffer.from(r.files.dataGz).equals(real.get('wiregasm.data.gz') as Buffer)).toBe(
          true,
        );
      });
    });

    describe('On a browser that lacks something', () => {
      it.each([
        ['WebAssembly', 'WebAssembly'],
        ['Worker', 'web workers'],
        ['DecompressionStream', 'gzip decompression'],
      ])(
        'without %s fails as "unsupported", names it, and requests nothing',
        async (name, text) => {
          cdn(whole);
          vi.stubGlobal(name, undefined);
          const r = await load();
          expect(r).toMatchObject({ ok: false, failure: { kind: 'unsupported' } });
          expect('failure' in r && r.failure.detail).toContain(text);
          expect(asked).toEqual([]);
        },
      );

      it('that ignores a wrong checksum fails the same way', async () => {
        vi.stubGlobal('fetch', async (input: string) => {
          if (!input.startsWith('blob:')) asked.push({ name: input, url: input, init: {} });
          return new Response('x');
        });
        const r = await load();
        expect('failure' in r && r.failure.kind).toBe('unsupported');
        expect('failure' in r && r.failure.detail).toContain('checksum');
        expect(asked).toEqual([]);
      });
    });

    describe('On the attempt after a refused file', () => {
      it("asks past the browser's cache", async () => {
        cdn(whole);
        await load({ fresh: true });
        expect(asked.map((a) => a.init.cache)).toEqual(['reload', 'reload', 'reload']);
      });
    });

    describe('On a CDN that cannot be reached', () => {
      it('fails as "unreachable" with the file\'s URL', async () => {
        cdn((name) =>
          name === WASM ? Promise.reject(new TypeError('Failed to fetch')) : whole(name),
        );
        expect(await load()).toEqual({
          ok: false,
          failure: { kind: 'unreachable', detail: `${ANALYZER_BASE}${WASM}: Failed to fetch` },
        });
      });
    });

    describe('On a CDN that answers with an HTTP error', () => {
      it('fails as "unreachable" with the URL and the status', async () => {
        cdn((name) => (name === WASM ? new Response('', { status: 503 }) : whole(name)));
        expect(await load()).toEqual({
          ok: false,
          failure: {
            kind: 'unreachable',
            detail: `${ANALYZER_BASE}${WASM}: HTTP 503`,
            status: 503,
          },
        });
      });
    });

    describe('On no data for 15 s', () => {
      it('fails as "unreachable" with "No data for 15 s" and aborts the other downloads', async () => {
        cdn((name) => body([new Uint8Array(real.get(name) as Buffer).subarray(0, 10)], true));
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        let result: Awaited<ReturnType<typeof load>> | undefined;
        void load().then((r) => {
          result = r;
        });
        // Until the first bytes of all three have been read.
        while (asked.length < 3) await new Promise((r) => setImmediate(r));
        for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
        await vi.advanceTimersByTimeAsync(14_900);
        expect(result).toBeUndefined();
        await vi.advanceTimersByTimeAsync(200);
        for (let i = 0; i < 20 && !result; i++) await new Promise((r) => setImmediate(r));
        expect(result).toMatchObject({ ok: false, failure: { kind: 'unreachable' } });
        expect(result && 'failure' in result && result.failure.detail).toContain(
          'No data for 15 s',
        );
        expect(asked.every((a) => a.init.signal?.aborted)).toBe(true);
      });
    });

    describe('On a file whose checksum differs', () => {
      it('fails as "refused" and names the file', async () => {
        cdn((name) => {
          if (name !== 'wiregasm.js') return whole(name);
          const data = new Uint8Array(real.get(name) as Buffer);
          data[5] = (data[5] ?? 0) ^ 1;
          return body([data]);
        });
        expect(await load()).toEqual({
          ok: false,
          failure: { kind: 'refused', detail: 'wiregasm.js: checksum does not match' },
        });
      });
    });

    describe('On a file longer than it can be', () => {
      it('fails as "refused" without downloading the rest', async () => {
        cdn((name) => {
          if (name !== 'wiregasm.js') return whole(name);
          return body([new Uint8Array(real.get(name) as Buffer), new Uint8Array(1)], true);
        });
        expect(await load()).toMatchObject({
          failure: { kind: 'refused', detail: 'wiregasm.js: checksum does not match' },
        });
      });
    });

    describe('On cancel', () => {
      it('aborts all downloads and reports no error', async () => {
        cdn((name) => body([new Uint8Array(real.get(name) as Buffer).subarray(0, 10)], true));
        const cancel = new AbortController();
        const loading = load({ signal: cancel.signal });
        while (asked.length < 3) await new Promise((r) => setImmediate(r));
        cancel.abort();
        expect(await loading).toEqual({ ok: false, cancelled: true });
        expect(asked.every((a) => a.init.signal?.aborted)).toBe(true);
      });
    });
  });
});
