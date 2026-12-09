import { afterEach, describe, expect, it, vi } from 'vitest';
import { monotonicMs, wallMs } from '../../src/lib/clock';
import { createPoller } from '../../src/state/poller';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('clock', () => {
  describe('monotonicMs', () => {
    it('reads performance.now', () => {
      vi.spyOn(performance, 'now').mockReturnValue(1234.5);
      expect(monotonicMs()).toBe(1234.5);
    });

    describe('on the wall clock jumping back', () => {
      it('leaves a fixed-rate poller on its period', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] });
        const slow = () =>
          new Promise<boolean>((resolve) =>
            setTimeout(() => {
              vi.setSystemTime(Date.now() - 3_600_000); // the wall clock jumps back an hour mid-task
              resolve(true);
            }, 300),
          );
        const task = vi.fn(slow);
        const p = createPoller(task, 1000, { backoff: false });
        p.start();
        await vi.advanceTimersByTimeAsync(1000);
        expect(task).toHaveBeenCalledTimes(2);
        p.stop();
      });
    });
  });

  describe('wallMs', () => {
    it('reads Date.now', () => {
      vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
      expect(wallMs()).toBe(1_700_000_000_000);
    });
  });
});
