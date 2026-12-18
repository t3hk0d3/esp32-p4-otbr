import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  effectiveTheme,
  nextChoice,
  readChoice,
  saveChoice,
  startTheme,
  type ThemeChoice,
} from '../../src/lib/theme';

function memoryStorage(initial: Record<string, string> = {}): Storage {
  const data = new Map(Object.entries(initial));
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k: string) => data.get(k) ?? null,
    key: (i: number) => [...data.keys()][i] ?? null,
    removeItem: (k: string) => void data.delete(k),
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

function throwingStorage(): Storage {
  const boom = () => {
    throw new Error('denied');
  };
  return {
    length: 0,
    clear: boom,
    getItem: boom,
    key: boom,
    removeItem: boom,
    setItem: boom,
  };
}

class FakeWindow {
  dark: boolean;
  storage: Storage;
  listeners: Array<() => void> = [];
  document: { documentElement: { dataset: Record<string, string> } } = {
    documentElement: { dataset: {} },
  };
  constructor(dark: boolean, stored?: string) {
    this.dark = dark;
    this.storage = memoryStorage(stored ? { 'otbr.theme': stored } : {});
  }
  get localStorage() {
    return this.storage;
  }
  matchMedia = (_q: string) => {
    const self = this;
    return {
      get matches() {
        return self.dark;
      },
      addEventListener: (_t: string, fn: () => void) => self.listeners.push(fn),
      removeEventListener: () => {},
    };
  };
  setSystemDark(v: boolean) {
    this.dark = v;
    for (const fn of this.listeners) fn();
  }
  get theme() {
    return this.document.documentElement.dataset.theme;
  }
  asWindow(): Window {
    return this as unknown as Window;
  }
}

describe('theme', () => {
  describe('readChoice', () => {
    describe('on a stored system, light or dark', () => {
      for (const c of ['system', 'light', 'dark'] as const) {
        it(`returns ${c}`, () => {
          expect(readChoice(memoryStorage({ 'otbr.theme': c }))).toBe(c);
        });
      }
    });
    describe('on nothing stored, an unknown value, a null storage, or a storage that throws', () => {
      it('returns system for nothing stored', () => {
        expect(readChoice(memoryStorage())).toBe('system');
      });
      it('returns system for an unknown value', () => {
        expect(readChoice(memoryStorage({ 'otbr.theme': 'purple' }))).toBe('system');
      });
      it('returns system for a null storage', () => {
        expect(readChoice(null)).toBe('system');
      });
      it('returns system for a storage that throws', () => {
        expect(readChoice(throwingStorage())).toBe('system');
      });
    });
  });

  describe('saveChoice', () => {
    describe('on a storage that throws', () => {
      it('does not throw', () => {
        expect(() => saveChoice(throwingStorage(), 'dark')).not.toThrow();
      });
    });
    describe('on a working storage', () => {
      it('stores the choice under otbr.theme', () => {
        const s = memoryStorage();
        saveChoice(s, 'light');
        expect(s.getItem('otbr.theme')).toBe('light');
      });
    });
  });

  describe('nextChoice', () => {
    it('goes system -> light, light -> dark, dark -> system', () => {
      expect(nextChoice('system')).toBe('light');
      expect(nextChoice('light')).toBe('dark');
      expect(nextChoice('dark')).toBe('system');
    });
  });

  describe('effectiveTheme', () => {
    describe('on system', () => {
      it('follows prefersDark', () => {
        expect(effectiveTheme('system', true)).toBe('dark');
        expect(effectiveTheme('system', false)).toBe('light');
      });
    });
    describe('on light or dark', () => {
      it('ignores prefersDark', () => {
        expect(effectiveTheme('light', true)).toBe('light');
        expect(effectiveTheme('dark', false)).toBe('dark');
      });
    });
  });

  describe('startTheme', () => {
    describe('on start', () => {
      it('sets data-theme on <html> from the stored choice', () => {
        const w = new FakeWindow(false, 'dark');
        const t = startTheme(w.asWindow());
        expect(w.theme).toBe('dark');
        expect(t.choice.value).toBe('dark');
      });
      it('follows the system scheme when nothing is stored', () => {
        const w = new FakeWindow(true);
        startTheme(w.asWindow());
        expect(w.theme).toBe('dark');
      });
    });
    describe('on the system scheme changing while the choice is system', () => {
      it('updates data-theme without a reload', () => {
        const w = new FakeWindow(false);
        const t = startTheme(w.asWindow());
        w.setSystemDark(true);
        expect(w.theme).toBe('dark');
        expect(t.effective.value).toBe('dark');
      });
    });
    describe('on the system scheme changing while the choice is light or dark', () => {
      it('leaves data-theme alone', () => {
        const w = new FakeWindow(false, 'light');
        startTheme(w.asWindow());
        w.setSystemDark(true);
        expect(w.theme).toBe('light');
      });
    });
    describe('on a window whose matchMedia throws or is missing', () => {
      it('still renders, as light, and cycles', () => {
        const w = new FakeWindow(true);
        (w as unknown as { matchMedia: unknown }).matchMedia = () => {
          throw new Error('no matchMedia');
        };
        const t = startTheme(w.asWindow());
        expect(w.theme).toBe('light');
        t.cycle();
        expect(w.theme).toBe('light');
        t.cycle();
        expect(w.theme).toBe('dark');
      });
      it('copes when matchMedia is undefined', () => {
        const w = new FakeWindow(true);
        (w as unknown as { matchMedia: unknown }).matchMedia = undefined;
        startTheme(w.asWindow());
        expect(w.theme).toBe('light');
      });
    });
    describe('on cycle', () => {
      it('moves to the next choice, saves it and applies it', () => {
        const w = new FakeWindow(true);
        const t = startTheme(w.asWindow());
        t.cycle();
        expect(t.choice.value).toBe('light' satisfies ThemeChoice);
        expect(w.storage.getItem('otbr.theme')).toBe('light');
        expect(w.theme).toBe('light');
      });
    });
  });

  describe('index.html pre-paint script', () => {
    const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
    const match = /<script id="theme-init">([\s\S]*?)<\/script>/.exec(html);
    const code = match?.[1] ?? '';

    function run(stored: string | null | 'throws', dark: boolean): string | undefined {
      const dataset: Record<string, string> = {};
      const storage = {
        getItem: () => {
          if (stored === 'throws') throw new Error('denied');
          return stored;
        },
      };
      new Function('localStorage', 'matchMedia', 'document', code)(
        storage,
        () => ({ matches: dark }),
        { documentElement: { dataset } },
      );
      return dataset.theme;
    }

    it('exists and is under 1 KB', () => {
      expect(code.length).toBeGreaterThan(0);
      expect(code.length).toBeLessThan(1024);
    });
    describe('on a missing or throwing matchMedia with system', () => {
      it('falls back to light', () => {
        const dataset: Record<string, string> = {};
        const storage = { getItem: () => null };
        const boom = () => {
          throw new Error('no matchMedia');
        };
        new Function('localStorage', 'matchMedia', 'document', code)(storage, boom, {
          documentElement: { dataset },
        });
        expect(dataset.theme).toBe('light');
      });
    });
    describe('on a stored dark choice', () => {
      it('sets data-theme="dark" before the app script runs', () => {
        expect(run('dark', false)).toBe('dark');
      });
    });
    describe('against the same cases as readChoice and effectiveTheme', () => {
      const cases: Array<[string | null | 'throws', boolean]> = [
        ['system', true],
        ['system', false],
        ['light', true],
        ['dark', false],
        [null, true],
        [null, false],
        ['purple', true],
        ['throws', true],
        ['throws', false],
      ];
      for (const [stored, dark] of cases) {
        it(`agrees for stored=${stored} prefersDark=${dark}`, () => {
          const s =
            stored === 'throws'
              ? throwingStorage()
              : memoryStorage(stored ? { 'otbr.theme': stored } : {});
          expect(run(stored, dark)).toBe(effectiveTheme(readChoice(s), dark));
        });
      }
    });
  });
});
