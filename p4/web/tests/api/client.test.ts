import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onLostWrite, onUnauthorized, request, requestStream } from '../../src/api/client';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('client', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    onUnauthorized(() => {});
    onLostWrite(async () => false);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  describe('request', () => {
    describe('on a 2xx JSON answer', () => {
      it('returns ok true with the parsed body and the status', async () => {
        vi.stubGlobal(
          'fetch',
          vi.fn().mockResolvedValue(jsonResponse(200, { mode: 'BR_RUNNING' })),
        );
        const r = await request<{ mode: string }>('GET', '/device/status');
        expect(r).toEqual({ ok: true, status: 200, data: { mode: 'BR_RUNNING' } });
      });
    });

    describe('on a 4xx/5xx answer with {error, detail}', () => {
      it('returns ok false with status, error and detail', async () => {
        vi.stubGlobal(
          'fetch',
          vi.fn().mockResolvedValue(jsonResponse(409, { error: 'busy', detail: 'mode SNIFFER' })),
        );
        const r = await request('POST', '/device/topology');
        expect(r).toEqual({ ok: false, status: 409, error: 'busy', detail: 'mode SNIFFER' });
      });
    });

    describe('on a 400 that names the refused field', () => {
      it('carries the field', async () => {
        vi.stubGlobal(
          'fetch',
          vi
            .fn()
            .mockResolvedValue(
              jsonResponse(400, { error: 'invalid_config', field: 'hostname', detail: 'too long' }),
            ),
        );
        const r = await request('PUT', '/device/names', { body: {} });
        expect(r).toEqual({
          ok: false,
          status: 400,
          error: 'invalid_config',
          detail: 'too long',
          field: 'hostname',
        });
      });
    });

    describe('on a 4xx/5xx answer without a JSON body', () => {
      it('returns ok false with error "http_<status>" and detail null', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>', { status: 502 })));
        const r = await request('GET', '/device/status');
        expect(r).toEqual({ ok: false, status: 502, error: 'http_502', detail: null });
      });
    });

    describe('on no answer within timeoutMs', () => {
      it('returns ok false, status 0, error "timeout"', async () => {
        vi.stubGlobal(
          'fetch',
          vi.fn(
            (_url: string, init: RequestInit) =>
              new Promise<Response>((_resolve, reject) => {
                init.signal?.addEventListener('abort', () =>
                  reject(new DOMException('aborted', 'AbortError')),
                );
              }),
          ),
        );
        const pending = request('GET', '/device/status', { timeoutMs: 1000 });
        await vi.advanceTimersByTimeAsync(1000);
        expect(await pending).toEqual({ ok: false, status: 0, error: 'timeout', detail: null });
      });
    });

    describe('on headers without a body before timeoutMs', () => {
      const stalled = (status: number) =>
        vi.fn((_url: string, init: RequestInit) =>
          Promise.resolve({
            ok: status < 400,
            status,
            text: () =>
              new Promise<string>((_resolve, reject) => {
                init.signal?.addEventListener('abort', () =>
                  reject(new DOMException('aborted', 'AbortError')),
                );
              }),
          } as unknown as Response),
        );

      it('returns timeout for a 2xx status', async () => {
        vi.stubGlobal('fetch', stalled(200));
        const pending = request('GET', '/device/status', { timeoutMs: 1000 });
        await vi.advanceTimersByTimeAsync(1000);
        expect(await pending).toEqual({ ok: false, status: 0, error: 'timeout', detail: null });
      });

      it('returns timeout for an error status', async () => {
        vi.stubGlobal('fetch', stalled(503));
        const pending = request('GET', '/device/status', { timeoutMs: 1000 });
        await vi.advanceTimersByTimeAsync(1000);
        expect(await pending).toEqual({ ok: false, status: 0, error: 'timeout', detail: null });
      });
    });

    describe('on a 2xx answer whose body is not JSON', () => {
      it('returns ok false with error "bad_json"', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>', { status: 200 })));
        const r = await request('GET', '/device/status');
        expect(r).toEqual({ ok: false, status: 200, error: 'bad_json', detail: null });
      });
    });

    describe('on a failure body with ErrorMessage and no detail (Thread REST)', () => {
      it('detail is the ErrorMessage', async () => {
        vi.stubGlobal(
          'fetch',
          vi
            .fn()
            .mockResolvedValue(jsonResponse(409, { ErrorCode: 409, ErrorMessage: 'Conflict' })),
        );
        const r = await request('PUT', '/node/state');
        expect(r).toEqual({ ok: false, status: 409, error: 'http_409', detail: 'Conflict' });
      });
    });

    describe('on a failure body with message and no detail (Thread web GUI)', () => {
      it('detail is the message', async () => {
        vi.stubGlobal(
          'fetch',
          vi
            .fn()
            .mockResolvedValue(
              jsonResponse(503, { error: 13, result: 'failed', message: 'radio not available' }),
            ),
        );
        const r = await request('POST', '/ping');
        expect(r).toEqual({
          ok: false,
          status: 503,
          error: 'http_503',
          detail: 'radio not available',
        });
      });
    });

    describe('on a failure body with detail and message', () => {
      it('detail is unchanged', async () => {
        vi.stubGlobal(
          'fetch',
          vi
            .fn()
            .mockResolvedValue(
              jsonResponse(400, { error: 'bad', detail: 'field x', message: 'other' }),
            ),
        );
        const r = await request('PUT', '/device/usb');
        expect(r).toEqual({ ok: false, status: 400, error: 'bad', detail: 'field x' });
      });
    });

    describe('on a 2xx answer with no body', () => {
      it('returns ok true with null data', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
        const r = await request('DELETE', '/device/channels/usb-1');
        expect(r).toEqual({ ok: true, status: 204, data: null });
      });
    });

    describe('on a network failure', () => {
      it('returns ok false, status 0, error "network"', async () => {
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
        const r = await request('GET', '/device/status');
        expect(r).toEqual({ ok: false, status: 0, error: 'network', detail: null });
      });
    });

    describe('on a 401', () => {
      const refused = () => jsonResponse(401, { error: 'unauthorized', detail: 'log in' });

      it('calls the unauthorized hook and returns the failure as today', async () => {
        const hook = vi.fn();
        onUnauthorized(hook);
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(refused()));
        const r = await request('GET', '/device/status');
        expect(hook).toHaveBeenCalledTimes(1);
        expect(r).toEqual({ ok: false, status: 401, error: 'unauthorized', detail: 'log in' });
      });

      it('does not call the hook for POST /auth/login (a wrong password)', async () => {
        const hook = vi.fn();
        onUnauthorized(hook);
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(refused()));
        const r = await request('POST', '/auth/login', { body: { password: 'x' } });
        expect(hook).not.toHaveBeenCalled();
        expect(r).toMatchObject({ ok: false, status: 401 });
      });
    });

    describe('on a 403 (a wrong current password, another scope)', () => {
      it('does not call the unauthorized hook', async () => {
        const hook = vi.fn();
        onUnauthorized(hook);
        vi.stubGlobal(
          'fetch',
          vi.fn().mockResolvedValue(jsonResponse(403, { error: 'wrong_password' })),
        );
        await request('PUT', '/device/auth', { body: {} });
        expect(hook).not.toHaveBeenCalled();
      });
    });

    describe('on a 429 with Retry-After', () => {
      it('carries the seconds to wait', async () => {
        vi.stubGlobal(
          'fetch',
          vi.fn().mockResolvedValue(
            new Response('{"error":"too_many_attempts","detail":"try again in 8 s"}', {
              status: 429,
              headers: { 'Retry-After': '8' },
            }),
          ),
        );
        expect(await request('POST', '/auth/login', { body: {} })).toEqual({
          ok: false,
          status: 429,
          error: 'too_many_attempts',
          detail: 'try again in 8 s',
          retryAfterS: 8,
        });
      });
    });

    describe('on a write that ends in a network failure', () => {
      const lost = () => vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));

      it('returns a 401 when the lost-write hook says that a login is needed', async () => {
        onLostWrite(async () => true);
        vi.stubGlobal('fetch', lost());
        expect(await request('POST', '/device/ota', { raw: new Blob(['x']) })).toEqual({
          ok: false,
          status: 401,
          error: 'unauthorized',
          detail: null,
          lost: true,
        });
      });

      it('returns the network failure when no login is needed', async () => {
        const hook = vi.fn(async () => false);
        onLostWrite(hook);
        vi.stubGlobal('fetch', lost());
        expect(await request('PUT', '/device/names', { body: {} })).toEqual({
          ok: false,
          status: 0,
          error: 'network',
          detail: null,
        });
        expect(hook).toHaveBeenCalledTimes(1);
      });

      it('does not ask for a GET, a timeout, an aborted call or /auth/', async () => {
        const hook = vi.fn(async () => true);
        onLostWrite(hook);
        vi.stubGlobal('fetch', lost());
        await request('GET', '/device/status');
        await request('POST', '/auth/login', { body: {} });
        const aborted = new AbortController();
        aborted.abort();
        await request('PUT', '/device/names', { signal: aborted.signal });
        vi.stubGlobal(
          'fetch',
          vi.fn(
            (_url: string, init: RequestInit) =>
              new Promise<Response>((_resolve, reject) => {
                init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
              }),
          ),
        );
        const pending = request('PUT', '/device/names', { timeoutMs: 1000 });
        await vi.advanceTimersByTimeAsync(1000);
        expect(await pending).toMatchObject({ status: 0, error: 'timeout' });
        expect(hook).not.toHaveBeenCalled();
      });
    });

    describe('on a body', () => {
      it('sends it as JSON with Content-Type application/json', async () => {
        const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, {}));
        vi.stubGlobal('fetch', fetchMock);
        await request('PUT', '/device/time', { body: { enabled: true } });
        const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
        expect(init.method).toBe('PUT');
        expect(init.body).toBe('{"enabled":true}');
        expect(init.headers).toEqual({ 'Content-Type': 'application/json' });
      });
    });

    describe('on a text body (a dataset as hex)', () => {
      it('sends it as text/plain', async () => {
        const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, {}));
        vi.stubGlobal('fetch', fetchMock);
        await request('PUT', '/node/dataset/active', { text: '0e08' });
        const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
        expect(init.body).toBe('0e08');
        expect(init.headers).toEqual({ 'Content-Type': 'text/plain' });
      });
    });

    describe('on as "text" for a dataset', () => {
      it('asks for text/plain', async () => {
        const fetchMock = vi.fn().mockResolvedValue(new Response('0E08', { status: 200 }));
        vi.stubGlobal('fetch', fetchMock);
        const r = await request<string>('GET', '/node/dataset/active', { as: 'text' });
        const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
        expect(init.headers).toEqual({ Accept: 'text/plain' });
        expect(r).toEqual({ ok: true, status: 200, data: '0E08' });
      });

      it('gives an empty text for 204', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
        const r = await request<string>('GET', '/node/dataset/active', { as: 'text' });
        expect(r).toEqual({ ok: true, status: 204, data: '' });
      });
    });

    describe('on a raw body (an upload)', () => {
      it('sends the file itself as application/octet-stream', async () => {
        const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, {}));
        vi.stubGlobal('fetch', fetchMock);
        const file = new File(['abc'], 'otbr.bundle');
        await request('POST', '/device/ota', { raw: file, timeoutMs: 0 });
        const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
        expect(init.body).toBe(file);
        expect(init.headers).toEqual({ 'Content-Type': 'application/octet-stream' });
      });
    });

    describe('on timeoutMs 0', () => {
      it('waits as long as the board holds the request', async () => {
        vi.useFakeTimers();
        let answer: (r: Response) => void = () => {};
        vi.stubGlobal(
          'fetch',
          vi.fn(
            (_path: string, init: RequestInit) =>
              new Promise<Response>((r, reject) => {
                answer = r;
                init.signal?.addEventListener('abort', () =>
                  reject(new DOMException('aborted', 'AbortError')),
                );
              }),
          ),
        );
        let done = false;
        const pending = request('POST', '/device/update', { timeoutMs: 0 }).then((r) => {
          done = true;
          return r;
        });
        await vi.advanceTimersByTimeAsync(600000);
        expect(done).toBe(false);
        answer(jsonResponse(200, { rebooting: true }));
        expect(await pending).toEqual({ ok: true, status: 200, data: { rebooting: true } });
        vi.useRealTimers();
      });
    });

    describe('on as "text"', () => {
      it('returns the body as text', async () => {
        vi.stubGlobal(
          'fetch',
          vi.fn().mockResolvedValue(new Response('I (1) boot', { status: 200 })),
        );
        expect(await request<string>('GET', '/device/radio/log', { as: 'text' })).toEqual({
          ok: true,
          status: 200,
          data: 'I (1) boot',
        });
      });
    });
  });

  describe('requestStream', () => {
    /** Answers with headers and a body that stays open; like fetch, an abort ends the body. */
    function openAnswer() {
      let body!: ReadableStreamDefaultController<Uint8Array>;
      const asked: RequestInit[] = [];
      vi.stubGlobal('fetch', async (_path: string, init: RequestInit) => {
        asked.push(init);
        const stream = new ReadableStream<Uint8Array>({
          start(c) {
            body = c;
          },
        });
        init.signal?.addEventListener('abort', () => body.error(new Error('aborted')));
        return new Response(stream, { status: 200 });
      });
      return { asked, send: (byte: number) => body.enqueue(new Uint8Array([byte])) };
    }

    async function opened(signal?: AbortSignal) {
      const answer = openAnswer();
      const r = await requestStream('/device/sniffer.pcap', { timeoutMs: 1000, signal });
      if (!r.ok) throw new Error(r.error);
      return { ...answer, reader: r.data.getReader() };
    }

    describe('on an answer the board accepts', () => {
      it('hands out the body as it arrives', async () => {
        const { reader, send } = await opened();
        send(1);
        expect((await reader.read()).value).toEqual(new Uint8Array([1]));
        send(2);
        expect((await reader.read()).value).toEqual(new Uint8Array([2]));
      });

      it('does not end it when the timeout passes', async () => {
        const { reader, send, asked } = await opened();
        await vi.advanceTimersByTimeAsync(60_000);
        send(3);
        expect((await reader.read()).value).toEqual(new Uint8Array([3]));
        expect(asked[0]?.signal?.aborted).toBe(false);
      });
    });

    describe('on an abort by the caller after the headers', () => {
      it('ends the body and closes the request', async () => {
        const abort = new AbortController();
        const { reader, asked } = await opened(abort.signal);
        const read = reader.read();
        abort.abort();
        await expect(read).rejects.toThrow('aborted');
        expect(asked[0]?.signal?.aborted).toBe(true);
      });
    });

    describe('on an error answer', () => {
      it('gives the same result as request()', async () => {
        vi.stubGlobal('fetch', async () =>
          jsonResponse(409, { error: 'busy', detail: 'an update' }),
        );
        const r = await requestStream('/device/sniffer.pcap', {});
        expect(r).toEqual(await request('GET', '/device/sniffer.pcap'));
        expect(r).toEqual({ ok: false, status: 409, error: 'busy', detail: 'an update' });
      });
    });

    describe('on a 401', () => {
      it('runs the same hook as request()', async () => {
        const hook = vi.fn();
        onUnauthorized(hook);
        vi.stubGlobal('fetch', async () => jsonResponse(401, { error: 'unauthorized' }));
        expect(await requestStream('/device/sniffer.pcap', {})).toMatchObject({ status: 401 });
        expect(hook).toHaveBeenCalledTimes(1);
      });
    });

    describe('on no answer', () => {
      it('gives the same result as request()', async () => {
        vi.stubGlobal(
          'fetch',
          (_p: string, init: RequestInit) =>
            new Promise((_, reject) => {
              init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
            }),
        );
        const r = requestStream('/device/sniffer.pcap', { timeoutMs: 1000 });
        await vi.advanceTimersByTimeAsync(1001);
        expect(await r).toEqual({ ok: false, status: 0, error: 'timeout', detail: null });
        vi.stubGlobal('fetch', async () => Promise.reject(new TypeError('no route')));
        expect(await requestStream('/device/sniffer.pcap', {})).toEqual({
          ok: false,
          status: 0,
          error: 'network',
          detail: null,
        });
      });
    });
  });
});
