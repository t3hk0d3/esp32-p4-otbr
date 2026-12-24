import { describe, expect, it } from 'vitest';
import { errorMessage } from '../../src/lib/errors';

const fail = (status: number, error: string, detail: string | null) => ({
  ok: false as const,
  status,
  error,
  detail,
});

describe('errors', () => {
  describe('errorMessage', () => {
    describe('on a JSON error body', () => {
      it('shows the detail text', () => {
        expect(errorMessage(fail(400, 'invalid_bundle', 'bad sha'))).toContain('bad sha');
      });
    });

    describe.each([
      [409, 'busy', 'The device is busy: d'],
      [412, 'jumper', 'Not possible without the maintenance jumper: d'],
      [413, 'large', 'Too large: d'],
      [502, 'transfer', 'Transfer failed: d'],
      [503, 'available', 'Not available now: d'],
    ])('on status %i', (status, word, text) => {
      it('explains the status beside the detail', () => {
        const msg = errorMessage(fail(status, 'x', 'd'));
        expect(msg.toLowerCase()).toContain(word);
        expect(msg).toBe(text);
      });
    });

    describe('on a 401', () => {
      it('says that the board needs a login', () => {
        expect(errorMessage(fail(401, 'unauthorized', 'log in or send a valid token'))).toBe(
          'The board needs a login. Log in, then try again.',
        );
      });
    });

    describe('on a 403 bad_host', () => {
      it('says to open the board by its IP address', () => {
        expect(errorMessage(fail(403, 'bad_host', 'while the login is off'))).toContain(
          'open the board by its IP address',
        );
      });
    });

    describe('on a 403 bad_origin', () => {
      it('names the reverse proxies it happens with and what to do, not only another site', () => {
        expect(errorMessage(fail(403, 'bad_origin', 'the request comes from another site'))).toBe(
          "The board refused this because the page was not opened by the board's own address. A reverse proxy that adds HTTPS or changes the host name causes this: new firmware is then always refused, and every other change while the login is on. Open the board directly, by its http:// address.",
        );
      });

      it('another 403 keeps its detail', () => {
        expect(errorMessage(fail(403, 'forbidden', 'scope read cannot admin'))).toBe(
          'Request failed (HTTP 403): scope read cannot admin',
        );
      });
    });

    describe('on a 429', () => {
      it('says how many seconds to wait', () => {
        expect(errorMessage({ ...fail(429, 'too_many_attempts', 'x'), retryAfterS: 8 })).toBe(
          'Too many wrong passwords. Try again in 8 s.',
        );
      });
      it('says to wait when the board names no seconds', () => {
        expect(errorMessage(fail(429, 'too_many_attempts', null))).toBe(
          'Too many wrong passwords. Try again later.',
        );
      });
    });

    describe('on a reply without a JSON body', () => {
      it('still names the HTTP status', () => {
        expect(errorMessage(fail(500, 'http_500', null))).toContain('500');
      });
    });

    describe('on an answer that could not be parsed', () => {
      it('says so', () => {
        expect(errorMessage(fail(200, 'bad_json', null))).toBe(
          'The board sent an answer that could not be read.',
        );
      });
    });

    describe.each(['timeout', 'network'])('on no answer (%s)', (error) => {
      it('says the board did not answer', () => {
        expect(errorMessage(fail(0, error, null))).toBe(
          'No answer from the board (the connection was closed or it is rebooting).',
        );
      });
    });

    describe('on a write whose answer was lost with the login', () => {
      it('does not say that nothing happened', () => {
        expect(errorMessage({ ...fail(401, 'unauthorized', null), lost: true })).toBe(
          'The connection was lost, and the board needs a login. Log in, then check the result before you try again.',
        );
      });
    });

    describe('on a reply with an error code but no detail', () => {
      it('shows the code', () => {
        expect(errorMessage(fail(400, 'invalid_request', null))).toBe(
          'Request failed (HTTP 400): invalid_request',
        );
      });
    });
  });
});
