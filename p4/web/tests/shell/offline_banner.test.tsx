import { act, cleanup, render } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OfflineBanner } from '../../src/shell/offline_banner';
import { lastAnswerAt, reachable } from '../../src/state/board';

const banner = (c: Element) => c.querySelector('[data-offline]') as HTMLElement;

beforeEach(() => {
  reachable.value = true;
  lastAnswerAt.value = null;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('OfflineBanner', () => {
  describe('while the board answers', () => {
    it('is hidden', () => {
      const { container } = render(<OfflineBanner />);
      expect(banner(container).textContent).toBe('');
    });
  });

  describe('while the board does not answer', () => {
    it('shows "No answer from the board" and that it retries, as a status', () => {
      reachable.value = false;
      const { container } = render(<OfflineBanner />);
      expect(banner(container).getAttribute('role')).toBe('status');
      expect(banner(container).textContent).toContain('No answer from the board');
      expect(banner(container).textContent).toContain('Retrying…');
    });

    it('names the seconds since the last answer and counts on', () => {
      vi.useFakeTimers();
      vi.setSystemTime(100000); // the wall clock does not count: the banner uses the monotonic clock
      lastAnswerAt.value = performance.now() - 10000;
      reachable.value = false;
      const { container } = render(<OfflineBanner />);
      expect(banner(container).textContent).toContain('Last answer 10 s ago, retrying…');
      act(() => {
        vi.advanceTimersByTime(5000);
      });
      expect(banner(container).textContent).toContain('Last answer 15 s ago, retrying…');
    });
  });

  describe('when the board answers again', () => {
    it('hides on its own', () => {
      reachable.value = false;
      const { container } = render(<OfflineBanner />);
      act(() => {
        reachable.value = true;
      });
      expect(banner(container).textContent).toBe('');
    });
  });
});
