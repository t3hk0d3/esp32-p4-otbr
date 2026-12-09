import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHUNK_LOAD_MAX_MS, withTimeLimit } from '../../src/shell/lazy_pages';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('lazy_pages', () => {
  describe('withTimeLimit', () => {
    describe('On work that never settles', () => {
      it('rejects once the limit has passed, not before', async () => {
        let outcome = 'waiting';
        void withTimeLimit(new Promise(() => {}), CHUNK_LOAD_MAX_MS).catch(() => {
          outcome = 'rejected';
        });
        await vi.advanceTimersByTimeAsync(CHUNK_LOAD_MAX_MS - 1);
        expect(outcome).toBe('waiting');
        await vi.advanceTimersByTimeAsync(1);
        expect(outcome).toBe('rejected');
      });
    });

    describe('On work that settles in time', () => {
      it('gives its value and leaves no timer behind', async () => {
        await expect(withTimeLimit(Promise.resolve('pages'), 1000)).resolves.toBe('pages');
        expect(vi.getTimerCount()).toBe(0);
      });

      it('passes its rejection on and leaves no timer behind', async () => {
        await expect(withTimeLimit(Promise.reject(new TypeError('gone')), 1000)).rejects.toThrow(
          'gone',
        );
        expect(vi.getTimerCount()).toBe(0);
      });
    });
  });

  describe('CHUNK_LOAD_MAX_MS', () => {
    it('is 15 s', () => {
      expect(CHUNK_LOAD_MAX_MS).toBe(15000);
    });
  });
});
