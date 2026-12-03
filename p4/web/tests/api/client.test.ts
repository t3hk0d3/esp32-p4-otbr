import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { request } from '../../src/api/client';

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

    describe('on a network failure', () => {
      it('returns ok false, status 0, error "network"', async () => {
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
        const r = await request('GET', '/device/status');
        expect(r).toEqual({ ok: false, status: 0, error: 'network', detail: null });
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
  });
});
