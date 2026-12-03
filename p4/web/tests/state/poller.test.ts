import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPoller, nextDelay } from '../../src/state/poller';

function setHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('poller', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setHidden(false);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('nextDelay', () => {
    describe('on no failures', () => {
      it('returns the period', () => {
        expect(nextDelay(3000, 0)).toBe(3000);
      });
    });
    describe('on repeated failures', () => {
      it('doubles per failure and caps at 30 s', () => {
        expect([0, 1, 2, 3, 4, 5].map((f) => nextDelay(3000, f))).toEqual([
          3000, 6000, 12000, 24000, 30000, 30000,
        ]);
      });
    });
  });

  describe('createPoller', () => {
    describe('on start', () => {
      it('runs the task at once, then every period', async () => {
        const task = vi.fn().mockResolvedValue(true);
        const p = createPoller(task, 1000);
        p.start();
        expect(task).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(1000);
        expect(task).toHaveBeenCalledTimes(2);
        await vi.advanceTimersByTimeAsync(1000);
        expect(task).toHaveBeenCalledTimes(3);
        p.stop();
      });
    });

    describe('on failures', () => {
      it('backs off with nextDelay and returns to the period after an answer', async () => {
        const task = vi
          .fn()
          .mockResolvedValueOnce(false)
          .mockResolvedValueOnce(false)
          .mockResolvedValue(true);
        const p = createPoller(task, 1000);
        p.start();
        await vi.advanceTimersByTimeAsync(1999);
        expect(task).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(1); // 2 s after the first failure
        expect(task).toHaveBeenCalledTimes(2);
        await vi.advanceTimersByTimeAsync(3999);
        expect(task).toHaveBeenCalledTimes(2);
        await vi.advanceTimersByTimeAsync(1); // 4 s after the second
        expect(task).toHaveBeenCalledTimes(3);
        await vi.advanceTimersByTimeAsync(1000);
        expect(task).toHaveBeenCalledTimes(4);
        p.stop();
      });
    });

    describe('on failures with backoff off', () => {
      it('keeps the period', async () => {
        const task = vi.fn().mockResolvedValue(false);
        const p = createPoller(task, 1000, { backoff: false });
        p.start();
        await vi.advanceTimersByTimeAsync(3000);
        expect(task).toHaveBeenCalledTimes(4);
        p.stop();
      });
    });

    describe('on a task slower than the period with backoff off', () => {
      it('starts the next one a period after the previous start, or at once when that has passed', async () => {
        const slow = (ms: number) => () =>
          new Promise<boolean>((resolve) => setTimeout(() => resolve(false), ms));
        const task = vi.fn(slow(300));
        const p = createPoller(task, 1000, { backoff: false });
        p.start();
        await vi.advanceTimersByTimeAsync(999);
        expect(task).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(1); // 1 s after the first start, not 1 s after its end
        expect(task).toHaveBeenCalledTimes(2);
        task.mockImplementation(slow(1500));
        await vi.advanceTimersByTimeAsync(1000); // the third starts at 2 s and runs until 3.5 s
        expect(task).toHaveBeenCalledTimes(3);
        await vi.advanceTimersByTimeAsync(1499);
        expect(task).toHaveBeenCalledTimes(3);
        // Its period has passed: the fourth starts as it ends (a 0 ms timeout, which the fake clock runs 1 ms later).
        await vi.advanceTimersByTimeAsync(10);
        expect(task).toHaveBeenCalledTimes(4);
        p.stop();
      });
    });

    describe('on the page becoming hidden', () => {
      it('runs no task until it is visible again', async () => {
        const task = vi.fn().mockResolvedValue(true);
        const p = createPoller(task, 1000);
        p.start();
        setHidden(true);
        await vi.advanceTimersByTimeAsync(10000);
        expect(task).toHaveBeenCalledTimes(1);
        p.stop();
      });
    });

    describe('on the page becoming visible', () => {
      it('runs the task at once', async () => {
        const task = vi.fn().mockResolvedValue(true);
        const p = createPoller(task, 1000);
        p.start();
        setHidden(true);
        await vi.advanceTimersByTimeAsync(5000);
        setHidden(false);
        expect(task).toHaveBeenCalledTimes(2);
        p.stop();
      });
    });

    describe('on refreshNow while a task is in flight', () => {
      it('does not start a second concurrent task', async () => {
        let release: (v: boolean) => void = () => {};
        const task = vi.fn(() => new Promise<boolean>((resolve) => (release = resolve)));
        const p = createPoller(task, 1000);
        p.start();
        p.refreshNow();
        expect(task).toHaveBeenCalledTimes(1);
        release(true);
        await vi.advanceTimersByTimeAsync(0);
        p.refreshNow();
        expect(task).toHaveBeenCalledTimes(2);
        p.stop();
      });
    });

    describe('on stop', () => {
      it('runs no more tasks', async () => {
        const task = vi.fn().mockResolvedValue(true);
        const p = createPoller(task, 1000);
        p.start();
        p.stop();
        await vi.advanceTimersByTimeAsync(5000);
        expect(task).toHaveBeenCalledTimes(1);
      });
    });
  });
});
