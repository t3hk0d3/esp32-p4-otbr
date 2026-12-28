import { afterEach, describe, expect, it, vi } from 'vitest';
import { CAPTURE_KEYS } from '../../src/lib/capture_storage';
import { holdLeaving, leave, onPageDropped, pageDropped } from '../../src/state/leave';

/** Whether the browser would ask before it closes the tab. */
function closingAsks(): boolean {
  const e = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(e);
  return e.defaultPrevented;
}

const releases: (() => void)[] = [];
const hold = (ask: (go: () => void) => void) => {
  const release = holdLeaving(ask);
  releases.push(release);
  return release;
};
afterEach(() => {
  for (const release of releases.splice(0)) release();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('leave', () => {
  describe('leave', () => {
    describe('Nothing holds, or released', () => {
      it('goes at once', () => {
        const go = vi.fn();
        leave(go);
        expect(go).toHaveBeenCalledTimes(1);
        const ask = vi.fn();
        hold(ask)();
        leave(go);
        expect(go).toHaveBeenCalledTimes(2);
        expect(ask).not.toHaveBeenCalled();
        expect(closingAsks()).toBe(false);
      });
    });

    describe('Held', () => {
      it('asks and does not go', () => {
        const ask = vi.fn();
        const go = vi.fn();
        hold(ask);
        leave(go);
        expect(go).not.toHaveBeenCalled();
        expect(ask).toHaveBeenCalledWith(go);
        expect(closingAsks()).toBe(true);
      });

      it('an earlier release does not end a later hold', () => {
        const first = hold(() => {});
        const ask = vi.fn();
        hold(ask);
        first();
        leave(() => {});
        expect(ask).toHaveBeenCalledTimes(1);
        expect(closingAsks()).toBe(true);
      });
    });
  });

  describe('pageDropped', () => {
    it('releases the hold, runs the hooks and deletes the remembered keys', () => {
      const ask = vi.fn();
      const hook = vi.fn();
      const removed = vi.fn();
      hold(ask);
      releases.push(onPageDropped(hook));
      onPageDropped(removed)();
      localStorage.setItem(CAPTURE_KEYS, '[]');
      pageDropped();
      const go = vi.fn();
      leave(go);
      expect(go).toHaveBeenCalledTimes(1);
      expect(closingAsks()).toBe(false);
      expect(hook).toHaveBeenCalledTimes(1);
      expect(removed).not.toHaveBeenCalled();
      expect(localStorage.getItem(CAPTURE_KEYS)).toBeNull();
    });

    it('runs the hooks also in a browser that refuses its storage', () => {
      vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
        throw new Error('denied');
      });
      const hook = vi.fn();
      releases.push(onPageDropped(hook));
      expect(pageDropped).not.toThrow();
      expect(hook).toHaveBeenCalledTimes(1);
    });
  });
});
