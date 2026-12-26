import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHeldPoller, locked, unlockedMs, whenUnlocked } from '../../src/state/lock';

const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe('lock', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    locked.value = false;
  });
  afterEach(() => {
    locked.value = false;
    vi.useRealTimers();
  });

  describe('unlockedMs', () => {
    describe('on a lock of 60 s', () => {
      it('stands still meanwhile and then goes on', async () => {
        const start = unlockedMs();
        await advance(1000);
        locked.value = true;
        await advance(60000);
        expect(unlockedMs() - start).toBeCloseTo(1000);
        locked.value = false;
        await advance(500);
        expect(unlockedMs() - start).toBeCloseTo(1500);
      });
    });
  });

  describe('whenUnlocked', () => {
    describe('on an unlocked UI', () => {
      it('resolves at once', async () => {
        await expect(whenUnlocked()).resolves.toBeUndefined();
      });
    });

    describe('on a locked UI', () => {
      it('resolves after the login', async () => {
        locked.value = true;
        const done = vi.fn();
        void whenUnlocked().then(done);
        await advance(10000);
        expect(done).not.toHaveBeenCalled();
        locked.value = false;
        await advance(0);
        expect(done).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('createHeldPoller', () => {
    describe('on a locked UI', () => {
      it('skips the task and runs it once right after the login', async () => {
        const task = vi.fn().mockResolvedValue(true);
        const p = createHeldPoller(task, 30000);
        p.start();
        await advance(0);
        locked.value = true;
        await advance(100000);
        expect(task).toHaveBeenCalledTimes(1);
        locked.value = false;
        await advance(0);
        expect(task).toHaveBeenCalledTimes(2);
        p.stop();
      });
    });

    describe('on a run that is still going at the login', () => {
      it('runs again as soon as that run ends', async () => {
        let end: (answered: boolean) => void = () => {};
        const task = vi.fn(() => new Promise<boolean>((r) => (end = r)));
        const p = createHeldPoller(task, 30000);
        p.start();
        locked.value = true;
        locked.value = false;
        await advance(0);
        expect(task).toHaveBeenCalledTimes(1);
        end(false);
        await advance(0);
        expect(task).toHaveBeenCalledTimes(2);
        p.stop();
      });
    });

    describe('on stop while locked', () => {
      it('does not run after the login', async () => {
        const task = vi.fn().mockResolvedValue(true);
        const p = createHeldPoller(task, 1000);
        p.start();
        await advance(0);
        locked.value = true;
        p.stop();
        locked.value = false;
        await advance(5000);
        expect(task).toHaveBeenCalledTimes(1);
      });
    });
  });
});
