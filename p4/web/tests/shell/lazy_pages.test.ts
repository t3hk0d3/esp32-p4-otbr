import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CHUNK_LOAD_MAX_MS,
  LAZY_PAGE_IDS,
  loadLazyPages,
  withTimeLimit,
} from '../../src/shell/lazy_pages';

/** Counts the loads of the Thread and Zigbee chunk; the chunk itself is the real one. */
const threadChunk = vi.hoisted(() => ({ loads: 0 }));
vi.mock('../../src/pages/thread_pages', async (importOriginal) => {
  threadChunk.loads += 1;
  return importOriginal();
});

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('lazy_pages', () => {
  describe('LAZY_PAGE_IDS', () => {
    describe('On the list', () => {
      it('holds the six ids of the first chunk, "topology" and "capture"', () => {
        expect([...LAZY_PAGE_IDS].sort()).toEqual([
          'capture',
          'console',
          'mesh-tools',
          'routing',
          'security',
          'thread-network',
          'topology',
          'zigbee',
        ]);
      });
    });
  });

  // In file order: "topology" and "capture" are loaded before anything has loaded the Thread chunk.
  describe('loadLazyPages', () => {
    describe('On "topology"', () => {
      it('gives a page map with "topology" and loads nothing of the Thread chunk', async () => {
        const pages = await loadLazyPages('topology');
        expect(Object.keys(pages)).toEqual(['topology']);
        expect(threadChunk.loads).toBe(0);
      });
    });

    describe('On "capture"', () => {
      it('gives a page map with "capture" only and loads nothing of the Thread chunk', async () => {
        const pages = await loadLazyPages('capture');
        expect(Object.keys(pages)).toEqual(['capture']);
        expect(threadChunk.loads).toBe(0);
      });
    });

    describe('On "routing"', () => {
      it('gives the Thread and Zigbee pages and Security', async () => {
        const pages = await loadLazyPages('routing');
        expect(Object.keys(pages).sort()).toEqual([
          'console',
          'mesh-tools',
          'routing',
          'security',
          'thread-network',
          'zigbee',
        ]);
      });
    });

    describe('On an id no chunk has', () => {
      it('rejects', async () => {
        await expect(loadLazyPages('overview')).rejects.toThrow('overview');
      });
    });
  });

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
