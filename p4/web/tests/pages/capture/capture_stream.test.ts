// @vitest-environment node
// A real server and Node's fetch: broken connections and aborts are what a browser sees.
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openCapture } from '../../../src/pages/capture/capture_stream';
import { captureFile, join } from './real_analyzer';

const { header, records } = captureFile('thread');
const [first, second, third] = records as [Uint8Array, Uint8Array, Uint8Array];

let server: Server;
let url: string;
let answer: (response: ServerResponse) => void;
let clientGone: Promise<void> | undefined;

beforeEach(async () => {
  answer = () => {};
  clientGone = undefined;
  server = createServer((_, response) => {
    clientGone = new Promise((resolve) => response.on('close', resolve));
    answer(response);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/device/sniffer.pcap`;
});
afterEach(() => {
  vi.useRealTimers();
  server.closeAllConnections();
  server.close();
});

/** Opens the capture and writes down what it reports. */
function listen() {
  const told: unknown[] = [];
  const abort = new AbortController();
  const opening = openCapture(
    url,
    {
      start: (bytes) => told.push(['start', bytes]),
      frames: (list) => told.push(...list.map((record) => ['frame', record])),
      end: (how) => told.push(['end', how]),
    },
    abort.signal,
  );
  const until = (count: number) => vi.waitFor(() => expect(told.length).toBe(count));
  return { told, opening, until, close: () => abort.abort() };
}

describe('capture_stream', () => {
  describe('openCapture', () => {
    describe('On a board that accepts', () => {
      it('reports the header before any frame, and the frames as they arrive', async () => {
        let board!: ServerResponse;
        answer = (response) => {
          board = response;
          response.write(join(header, first));
        };
        const { told, opening, until } = listen();
        expect(await opening).toMatchObject({ ok: true });
        await until(2);
        expect(told).toEqual([
          ['start', header],
          ['frame', first],
        ]);
        board.write(second);
        await until(3);
        expect(told[2]).toEqual(['frame', second]);
      });
    });

    describe('On a board that refuses', () => {
      it("gives the board's error", async () => {
        answer = (response) => {
          response.statusCode = 409;
          response.end('{"error":"busy","detail":"an update"}');
        };
        const { told, opening } = listen();
        expect(await opening).toEqual({
          ok: false,
          status: 409,
          error: 'busy',
          detail: 'an update',
        });
        expect(told).toEqual([]);
      });
    });

    describe('On a page that gives up before the answer', () => {
      it('closes the request', async () => {
        const { told, opening, close } = listen();
        await vi.waitFor(() => expect(clientGone).toBeDefined());
        close();
        expect(await opening).toMatchObject({ ok: false, status: 0 });
        await clientGone;
        expect(told).toEqual([]);
      });
    });

    describe('On no answer within 10 s', () => {
      it('gives "timeout"', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        const { opening } = listen();
        let ended = false;
        void opening.then(() => {
          ended = true;
        });
        await vi.advanceTimersByTimeAsync(9_900);
        expect(ended).toBe(false);
        await vi.advanceTimersByTimeAsync(200);
        expect(await opening).toMatchObject({ ok: false, status: 0, error: 'timeout' });
      });
    });
  });

  describe('end of the stream', () => {
    describe('On a stream closed by the board', () => {
      it('reports "ended"', async () => {
        answer = (response) => response.end(join(header, first));
        const { told, until } = listen();
        await until(3);
        expect(told[2]).toEqual(['end', 'ended']);
      });
    });

    describe('On a broken connection', () => {
      it('reports "lost" after the frames before it', async () => {
        answer = (response) => {
          response.write(join(header, first, second.subarray(0, 20)), () =>
            setTimeout(() => response.destroy(), 20),
          );
        };
        const { told, until } = listen();
        await until(3);
        expect(told.slice(1)).toEqual([
          ['frame', first],
          ['end', 'lost'],
        ]);
      });
    });

    describe('On a record that cannot be right', () => {
      it('reports "lost" after the frames before it, and closes the request', async () => {
        answer = (response) => {
          response.write(join(header, first, second, new Uint8Array(16).fill(255), third));
        };
        const { told, until } = listen();
        await until(4);
        expect(told.slice(1)).toEqual([
          ['frame', first],
          ['frame', second],
          ['end', 'lost'],
        ]);
        await clientGone;
      });
    });

    describe('On a stream closed by the page', () => {
      it('aborts the request and reports nothing more', async () => {
        answer = (response) => response.write(join(header, first));
        const { told, until, close } = listen();
        await until(2);
        close();
        await clientGone;
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(told).toHaveLength(2);
      });
    });
  });
});
