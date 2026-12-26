import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeviceStatus } from '../../src/api/types';
import { status } from '../../src/state/board';
import {
  afterBoardBack,
  bootObserved,
  GIVE_UP_TEXT,
  REBOOT_WAIT_MAX_MS,
  REBOOT_WAIT_STEP_MS,
  waitForBoard,
} from '../../src/state/board_wait';
import { locked } from '../../src/state/lock';

describe('board_wait', () => {
  describe('constants', () => {
    it('probes every 2 s for at most 3 minutes', () => {
      expect(REBOOT_WAIT_STEP_MS).toBe(2000);
      expect(REBOOT_WAIT_MAX_MS).toBe(180000);
    });
    it("has today's give-up text", () => {
      expect(GIVE_UP_TEXT).toContain('did not answer within 3 minutes');
    });
    it('names where a trial is kept by role: a network that carries Admin', () => {
      expect(GIVE_UP_TEXT).toContain(
        'Unless the new settings are kept within 5 minutes from a network that carries Admin,',
      );
      expect(GIVE_UP_TEXT).not.toContain('management interface');
    });
  });

  describe('bootObserved', () => {
    it('is true on a success after a failed probe', () => {
      const s = { outage: false, baseline: 100 as number | null };
      expect([
        bootObserved(s, { ok: false, uptime: 0 }),
        bootObserved(s, { ok: true, uptime: 500 }),
      ]).toEqual([false, true]);
    });
    it('is true when the uptime goes backwards without an outage', () => {
      expect(bootObserved({ outage: false, baseline: 100 }, { ok: true, uptime: 5 })).toBe(true);
    });
    it('is false while the old board keeps answering', () => {
      expect(bootObserved({ outage: false, baseline: 100 }, { ok: true, uptime: 103 })).toBe(false);
    });
    it('only sets the baseline from the first success when there is none', () => {
      const s = { outage: false, baseline: null as number | null };
      expect([bootObserved(s, { ok: true, uptime: 50 }), s.baseline]).toEqual([false, 50]);
    });
  });

  describe('waitForBoard', () => {
    let uptimes: (number | 'down' | 'login')[];
    let calls: number;

    beforeEach(() => {
      vi.useFakeTimers();
      calls = 0;
      status.value = null;
      vi.stubGlobal(
        'fetch',
        vi.fn(async (path: string) => {
          if (path !== '/device/diag') throw new Error(`unexpected ${path}`);
          const next = uptimes[Math.min(calls, uptimes.length - 1)];
          calls += 1;
          if (next === 'down') throw new Error('down');
          if (next === 'login') return new Response('{"error":"unauthorized"}', { status: 401 });
          return new Response(JSON.stringify({ uptime_s: next }), { status: 200 });
        }),
      );
    });
    afterEach(() => {
      locked.value = false;
      status.value = null;
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });

    describe('on a failed probe, then an answer', () => {
      it("resolves 'back'", async () => {
        uptimes = [100, 'down', 'down', 7];
        const done = waitForBoard(new AbortController().signal);
        await vi.advanceTimersByTimeAsync(20000);
        await expect(done).resolves.toBe('back');
        expect(calls).toBe(4);
      });
    });

    describe("on no failed probe and an uptime lower than the store's status.uptime_s", () => {
      it("resolves 'back'", async () => {
        status.value = { uptime_s: 500 } as DeviceStatus;
        uptimes = [3];
        const done = waitForBoard(new AbortController().signal);
        await vi.advanceTimersByTimeAsync(0);
        await expect(done).resolves.toBe('back');
        expect(calls).toBe(1);
      });
    });

    // Review Focus 3: after an update with the login on, the page reports the board back, whatever became of the login.
    describe('on a 401 after an outage (the login ended while the board was away)', () => {
      it("resolves 'back'", async () => {
        uptimes = [100, 'down', 'login'];
        const done = waitForBoard(new AbortController().signal);
        await vi.advanceTimersByTimeAsync(4000);
        await expect(done).resolves.toBe('back');
        expect(calls).toBe(3);
      });
    });

    describe('on a 401 without an outage', () => {
      it('goes on waiting, and a later answer is not taken for a reboot', async () => {
        uptimes = [100, 'login', 'login', 106];
        const stop = new AbortController();
        const done = waitForBoard(stop.signal);
        let settled = false;
        void done.then(() => {
          settled = true;
        });
        await vi.advanceTimersByTimeAsync(20000);
        expect(settled).toBe(false);
        stop.abort();
        await expect(done).resolves.toBe('aborted');
      });
    });

    describe('on a login that ends before the reboot', () => {
      it('the time while locked does not count towards giving up', async () => {
        uptimes = ['login'];
        status.value = { uptime_s: 500 } as typeof status.value;
        const settled = vi.fn();
        void waitForBoard(new AbortController().signal).then(settled);
        locked.value = true;
        await vi.advanceTimersByTimeAsync(300000);
        expect(settled).not.toHaveBeenCalled();
        uptimes = [12];
        calls = 0;
        locked.value = false;
        await vi.advanceTimersByTimeAsync(2000);
        expect(settled).toHaveBeenCalledWith('back');
      });
    });

    describe('on no store status yet and steady answers', () => {
      it("resolves 'gave_up' after 180 s", async () => {
        uptimes = [100];
        const done = waitForBoard(new AbortController().signal);
        let settled = false;
        void done.then(() => {
          settled = true;
        });
        await vi.advanceTimersByTimeAsync(170000);
        expect(settled).toBe(false);
        await vi.advanceTimersByTimeAsync(20000);
        await expect(done).resolves.toBe('gave_up');
      });
    });

    describe('on the wall clock jumping forward', () => {
      it('does not give up early (the limit is on the monotonic clock)', async () => {
        uptimes = [100];
        const done = waitForBoard(new AbortController().signal);
        let settled = false;
        void done.then(() => {
          settled = true;
        });
        vi.setSystemTime(Date.now() + 3_600_000);
        await vi.advanceTimersByTimeAsync(10000);
        expect(settled).toBe(false);
      });
    });

    describe('on abort', () => {
      it("resolves 'aborted' and sends no further probe", async () => {
        uptimes = [100];
        const c = new AbortController();
        const done = waitForBoard(c.signal);
        await vi.advanceTimersByTimeAsync(1000);
        c.abort();
        await expect(done).resolves.toBe('aborted');
        const seen = calls;
        await vi.advanceTimersByTimeAsync(20000);
        expect(calls).toBe(seen);
      });
    });
  });

  describe('afterBoardBack', () => {
    let reload: ReturnType<typeof vi.fn>;
    let fetchMock: ReturnType<typeof vi.fn>;
    beforeEach(() => {
      reload = vi.fn();
      vi.stubGlobal('location', { ...window.location, reload });
      fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
      vi.stubGlobal('fetch', fetchMock);
    });
    afterEach(() => vi.unstubAllGlobals());

    describe("on 'refresh'", () => {
      it('refreshes status and network; does not reload', async () => {
        afterBoardBack('refresh');
        await Promise.resolve();
        const paths = fetchMock.mock.calls.map((c) => String(c[0]));
        expect(paths).toContain('/device/status');
        expect(paths).toContain('/device/network');
        expect(reload).not.toHaveBeenCalled();
      });
    });

    describe("on 'reload'", () => {
      it('calls location.reload once', () => {
        afterBoardBack('reload');
        expect(reload).toHaveBeenCalledTimes(1);
      });
    });
  });
});
