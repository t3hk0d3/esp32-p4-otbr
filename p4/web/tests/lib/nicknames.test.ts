import { describe, expect, it } from 'vitest';
import { NAMES_KEY, readNicknames, type Store } from '../../src/lib/nicknames';

/** A storage backed by a Map. */
function memoryStore(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  const store: Store = {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, String(v));
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
  return { store, map };
}

/** A storage whose every call throws, as a browser with storage turned off. */
const throwing: Store = {
  getItem: () => {
    throw new Error('denied');
  },
  setItem: () => {
    throw new Error('quota');
  },
  removeItem: () => {
    throw new Error('denied');
  },
};

describe('nicknames', () => {
  describe('readNicknames', () => {
    describe('On a stored nickname', () => {
      it('gives {ext: nickname}', () => {
        const store = memoryStore({
          [NAMES_KEY]: JSON.stringify({ d61a7c03f4e2b918: 'Hall light' }),
        }).store;
        expect(readNicknames(store)).toEqual({ d61a7c03f4e2b918: 'Hall light' });
      });
    });
    describe('On empty values and values that are no strings', () => {
      it('leaves them out', () => {
        const raw = JSON.stringify({ a: '', b: 5, c: null, d: ['x'], e: 'Lamp' });
        expect(readNicknames(memoryStore({ [NAMES_KEY]: raw }).store)).toEqual({ e: 'Lamp' });
      });
    });
    describe('On an empty storage, garbage, a JSON array, a throwing storage', () => {
      it('is {}', () => {
        expect(readNicknames(memoryStore().store)).toEqual({});
        expect(readNicknames(memoryStore({ [NAMES_KEY]: '{oops' }).store)).toEqual({});
        expect(readNicknames(memoryStore({ [NAMES_KEY]: '["a"]' }).store)).toEqual({});
        expect(readNicknames(throwing)).toEqual({});
      });
    });
    describe('On a nickname stored under __proto__', () => {
      it('keeps it as an own property', () => {
        const raw = '{"__proto__":"Odd","aa":"A"}';
        const names = readNicknames(memoryStore({ [NAMES_KEY]: raw }).store);
        expect(Object.keys(names)).toEqual(['__proto__', 'aa']);
        expect(Object.getPrototypeOf(names)).toBe(Object.prototype);
      });
    });
  });
});
