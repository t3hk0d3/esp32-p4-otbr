import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { waitForRole } from '../../../src/pages/network/attach_watch';
import { locked } from '../../../src/state/lock';

const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code });
let answer: () => Response | Promise<Response>;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers();
  answer = () => json('detached');
  fetchMock = vi.fn(async () => answer());
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  locked.value = false;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('attach_watch', () => {
  describe('waitForRole', () => {
    describe('On role router at the second read', () => {
      it("resolves 'router', reports each role and stops reading", async () => {
        const ticks: string[] = [];
        const done = waitForRole(60000, (role) => ticks.push(role), new AbortController().signal);
        await vi.advanceTimersByTimeAsync(2000);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock.mock.calls[0]?.[0]).toBe('/node/state');
        answer = () => json('router');
        await vi.advanceTimersByTimeAsync(2000);
        expect(await done).toBe('router');
        expect(ticks).toEqual(['detached', 'router']);
        await vi.advanceTimersByTimeAsync(10000);
        expect(fetchMock).toHaveBeenCalledTimes(2);
      });
    });

    describe('On child and on leader', () => {
      it.each(['child', 'leader'] as const)('resolves %s', async (role) => {
        answer = () => json(role);
        const done = waitForRole(60000, () => {}, new AbortController().signal);
        await vi.advanceTimersByTimeAsync(2000);
        expect(await done).toBe(role);
      });
    });

    describe('On no attached role within maxMs', () => {
      it("resolves 'timeout' and stops reading", async () => {
        const done = waitForRole(6000, () => {}, new AbortController().signal);
        await vi.advanceTimersByTimeAsync(6000);
        expect(await done).toBe('timeout');
        const reads = fetchMock.mock.calls.length;
        await vi.advanceTimersByTimeAsync(10000);
        expect(fetchMock).toHaveBeenCalledTimes(reads);
      });
    });

    describe('On a session that ends during the wait', () => {
      it('the time while locked does not count, and the role is read at once after the login', async () => {
        const ticks: string[] = [];
        const ended = vi.fn();
        void waitForRole(6000, (role) => ticks.push(role), new AbortController().signal).then(
          ended,
        );
        answer = () => json({ error: 'unauthorized' }, 401);
        await vi.advanceTimersByTimeAsync(2000);
        locked.value = true;
        await vi.advanceTimersByTimeAsync(60000);
        expect(ended).not.toHaveBeenCalled();
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(ticks).toEqual([]);
        answer = () => json('router');
        locked.value = false;
        await vi.advanceTimersByTimeAsync(0);
        expect(ended).toHaveBeenCalledWith('router');
      });

      it('still times out with the time that was left', async () => {
        const ended = vi.fn();
        void waitForRole(6000, () => {}, new AbortController().signal).then(ended);
        await vi.advanceTimersByTimeAsync(3000);
        locked.value = true;
        await vi.advanceTimersByTimeAsync(60000);
        locked.value = false;
        await vi.advanceTimersByTimeAsync(2900);
        expect(ended).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(200);
        expect(ended).toHaveBeenCalledWith('timeout');
      });
    });

    describe('On a refused read', () => {
      it('counts as not attached and goes on', async () => {
        answer = () => json({ ErrorMessage: 'x' }, 503);
        const ticks: string[] = [];
        const done = waitForRole(4000, (role) => ticks.push(role), new AbortController().signal);
        await vi.advanceTimersByTimeAsync(4000);
        expect(await done).toBe('timeout');
        expect(ticks[0]).toBe('');
      });
    });

    describe('On a slow read', () => {
      it('does not start a second request meanwhile', async () => {
        answer = () => new Promise<Response>(() => {});
        const done = waitForRole(9000, () => {}, new AbortController().signal);
        await vi.advanceTimersByTimeAsync(8000);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(1000);
        expect(await done).toBe('timeout');
      });
    });

    describe('On an answer after the timeout', () => {
      it('changes nothing', async () => {
        let release: (r: Response) => void = () => {};
        answer = () => new Promise<Response>((resolve) => (release = resolve));
        const ticks: string[] = [];
        const done = waitForRole(3000, (role) => ticks.push(role), new AbortController().signal);
        await vi.advanceTimersByTimeAsync(3000);
        expect(await done).toBe('timeout');
        release(json('leader'));
        await vi.advanceTimersByTimeAsync(0);
        expect(ticks).toEqual([]);
      });
    });

    describe('On abort', () => {
      it("resolves 'aborted' and stops reading", async () => {
        const stop = new AbortController();
        const done = waitForRole(60000, () => {}, stop.signal);
        await vi.advanceTimersByTimeAsync(2000);
        stop.abort();
        expect(await done).toBe('aborted');
        const reads = fetchMock.mock.calls.length;
        await vi.advanceTimersByTimeAsync(10000);
        expect(fetchMock).toHaveBeenCalledTimes(reads);
      });
    });
  });
});
