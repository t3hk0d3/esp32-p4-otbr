import { act, cleanup, render } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { locked } from '../../src/state/lock';
import { holdOperation } from '../../src/state/operation';
import { usePagePoller } from '../../src/state/use_page_poller';

function Probe({
  task,
  period,
  fastMs,
}: {
  task: () => Promise<boolean>;
  period: number;
  fastMs?: () => number | null;
}) {
  usePagePoller(task, period, fastMs ? { fastMs } : undefined);
  return null;
}

async function settle(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('usePagePoller', () => {
  describe('on mount', () => {
    it('runs the task at once, then every period', async () => {
      const task = vi.fn().mockResolvedValue(true);
      render(<Probe task={task} period={3000} />);
      await settle();
      expect(task).toHaveBeenCalledTimes(1);
      await settle(3000);
      expect(task).toHaveBeenCalledTimes(2);
      await settle(3000);
      expect(task).toHaveBeenCalledTimes(3);
    });
  });

  describe('on unmount', () => {
    it('stops; no later task runs', async () => {
      const task = vi.fn().mockResolvedValue(true);
      const { unmount } = render(<Probe task={task} period={3000} />);
      await settle();
      unmount();
      await settle(30000);
      expect(task).toHaveBeenCalledTimes(1);
    });
  });

  describe('on an operation running', () => {
    it('skips ticks; runs once right after the operation ends', async () => {
      const task = vi.fn().mockResolvedValue(true);
      render(<Probe task={task} period={3000} />);
      await settle();
      const hold = holdOperation('Install');
      await settle(10000);
      expect(task).toHaveBeenCalledTimes(1);
      act(() => hold?.release());
      await settle();
      expect(task).toHaveBeenCalledTimes(2);
    });
  });

  describe('on a locked UI', () => {
    it('skips ticks; runs once right after the login', async () => {
      const task = vi.fn().mockResolvedValue(true);
      render(<Probe task={task} period={3000} />);
      await settle();
      act(() => {
        locked.value = true;
      });
      await settle(10000);
      expect(task).toHaveBeenCalledTimes(1);
      act(() => {
        locked.value = false;
      });
      await settle();
      expect(task).toHaveBeenCalledTimes(2);
    });
  });

  describe('on fastMs returning 2000', () => {
    it('the next tick comes after 2000 ms instead of the period', async () => {
      const task = vi.fn().mockResolvedValue(true);
      render(<Probe task={task} period={5000} fastMs={() => 2000} />);
      await settle();
      await settle(2000);
      expect(task).toHaveBeenCalledTimes(2);
    });
  });

  describe('on fastMs returning null', () => {
    it('keeps the period', async () => {
      const task = vi.fn().mockResolvedValue(true);
      render(<Probe task={task} period={5000} fastMs={() => null} />);
      await settle();
      await settle(2000);
      expect(task).toHaveBeenCalledTimes(1);
      await settle(3000);
      expect(task).toHaveBeenCalledTimes(2);
    });
  });
});
