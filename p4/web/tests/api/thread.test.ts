import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiResult } from '../../src/api/client';
import { guiRequest, threadErrorMessage } from '../../src/api/thread';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
type Failure = Extract<ApiResult<unknown>, { ok: false }>;
const fail = (status: number, detail: string | null, error = `http_${status}`): Failure => ({
  ok: false,
  status,
  error,
  detail,
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('api/thread', () => {
  describe('guiRequest', () => {
    describe('On HTTP 200 with error 0', () => {
      it('resolves ok with data = result', async () => {
        vi.stubGlobal(
          'fetch',
          vi
            .fn()
            .mockResolvedValue(
              json(200, { error: 0, result: [{ address: 'fd00::1' }], message: 'OK' }),
            ),
        );
        expect(await guiRequest('GET', '/ipaddr')).toEqual({
          ok: true,
          status: 200,
          data: [{ address: 'fd00::1' }],
        });
      });
    });

    describe('On HTTP 200 with error 7', () => {
      it("resolves not ok with status 200, error 'ot_7' and detail = message", async () => {
        vi.stubGlobal(
          'fetch',
          vi
            .fn()
            .mockResolvedValue(
              json(200, { error: 7, result: 'failed', message: 'Add Prefix: Failure' }),
            ),
        );
        expect(await guiRequest('POST', '/add_prefix', { body: { prefix: 'x' } })).toEqual({
          ok: false,
          status: 200,
          error: 'ot_7',
          detail: 'Add Prefix: Failure',
        });
      });
    });

    describe("On HTTP 200 with an error and OpenThread's reason in the result", () => {
      it('adds the reason to the detail', async () => {
        vi.stubGlobal(
          'fetch',
          vi.fn().mockResolvedValue(
            json(200, {
              error: 1,
              result: { status: 'error', message: 'InvalidArgs' },
              message: 'Failed to add address',
            }),
          ),
        );
        expect(await guiRequest('POST', '/add_ipaddr', { body: { address: 'x' } })).toEqual({
          ok: false,
          status: 200,
          error: 'ot_1',
          detail: 'Failed to add address: InvalidArgs',
        });
      });
    });

    describe('On HTTP 200 with a body that is no envelope', () => {
      it('resolves not ok with bad_json', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(200, ['x'])));
        expect(await guiRequest('GET', '/ipaddr')).toEqual({
          ok: false,
          status: 200,
          error: 'bad_json',
          detail: null,
        });
      });
    });

    describe('On HTTP 409 with the envelope', () => {
      it('resolves not ok with status 409 and detail = message', async () => {
        vi.stubGlobal(
          'fetch',
          vi
            .fn()
            .mockResolvedValue(
              json(409, { error: 13, result: 'failed', message: 'sniffer active' }),
            ),
        );
        expect(await guiRequest('POST', '/ping', { body: {} })).toEqual({
          ok: false,
          status: 409,
          error: 'http_409',
          detail: 'sniffer active',
        });
      });
    });

    describe('On no answer', () => {
      it('resolves not ok with status 0', async () => {
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('dropped')));
        const r = await guiRequest('POST', '/ping', { body: {} });
        expect(r.ok).toBe(false);
        expect(r.status).toBe(0);
      });
    });

    describe('On a body and a timeout', () => {
      it('passes them to the request', async () => {
        const fetchMock = vi
          .fn()
          .mockResolvedValue(json(200, { error: 0, result: 'successful', message: '' }));
        vi.stubGlobal('fetch', fetchMock);
        await guiRequest('POST', '/form_network', { body: { channel: 26 }, timeoutMs: 10000 });
        const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
        expect(init.method).toBe('POST');
        expect(init.body).toBe('{"channel":26}');
      });
    });
  });

  describe('threadErrorMessage', () => {
    describe('On 403', () => {
      it('says this network does not carry Thread management and where to give it the role', () => {
        expect(
          threadErrorMessage(
            fail(403, 'this service is not available on this interface', 'forbidden'),
          ),
        ).toBe(
          'Thread changes are refused here. This network does not carry Thread management: give it that role on the Ethernet page.',
        );
      });
    });

    describe('On 409', () => {
      it('says the board is busy, with the reason', () => {
        expect(threadErrorMessage(fail(409, 'sniffer active'))).toBe(
          'The board is busy (sniffer active).',
        );
      });

      it('says the board is busy without a reason', () => {
        expect(threadErrorMessage(fail(409, null))).toBe('The board is busy.');
      });
    });

    describe('On 503', () => {
      it('says Thread is not running, with the reason', () => {
        expect(threadErrorMessage(fail(503, 'radio not available'))).toBe(
          'The Thread network is not running (radio not available).',
        );
      });

      it('says Thread is not running without a reason', () => {
        expect(threadErrorMessage(fail(503, null))).toBe('The Thread network is not running.');
      });
    });

    describe('On status 200 (an OpenThread error)', () => {
      it('is the message', () => {
        expect(threadErrorMessage(fail(200, 'Add Prefix: Failure', 'ot_7'))).toBe(
          'Add Prefix: Failure',
        );
      });

      it('has a fallback without a message', () => {
        expect(threadErrorMessage(fail(200, null, 'ot_1'))).toBe('The board refused the request.');
      });
    });

    describe('On anything else', () => {
      it('is errorMessage', () => {
        expect(threadErrorMessage(fail(0, null, 'network'))).toBe(
          'No answer from the board (the connection was closed or it is rebooting).',
        );
        expect(threadErrorMessage(fail(500, 'boom'))).toBe('Request failed (HTTP 500): boom');
      });
    });
  });
});
