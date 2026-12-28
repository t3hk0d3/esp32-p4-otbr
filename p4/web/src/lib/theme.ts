import { type Signal, signal } from '@preact/signals';

export type ThemeChoice = 'system' | 'light' | 'dark';
export type EffectiveTheme = 'light' | 'dark';

const STORAGE_KEY = 'otbr.theme';
const DARK_QUERY = '(prefers-color-scheme: dark)';

export interface Theme {
  choice: Signal<ThemeChoice>;
  effective: Signal<EffectiveTheme>;
  cycle(): void;
}

export function readChoice(storage: Storage | null): ThemeChoice {
  try {
    const v = storage?.getItem(STORAGE_KEY);
    return v === 'light' || v === 'dark' || v === 'system' ? v : 'system';
  } catch {
    return 'system';
  }
}

export function saveChoice(storage: Storage | null, c: ThemeChoice): void {
  try {
    storage?.setItem(STORAGE_KEY, c);
  } catch {
    // Storage may be blocked; the choice then lasts for this page only.
  }
}

export function nextChoice(c: ThemeChoice): ThemeChoice {
  if (c === 'system') return 'light';
  return c === 'light' ? 'dark' : 'system';
}

export function effectiveTheme(c: ThemeChoice, prefersDark: boolean): EffectiveTheme {
  if (c === 'system') return prefersDark ? 'dark' : 'light';
  return c;
}

interface DarkQuery {
  matches: boolean;
  addEventListener(type: 'change', fn: () => void): void;
}

const NO_QUERY: DarkQuery = { matches: false, addEventListener: () => {} };

function systemQuery(win: Window): DarkQuery {
  try {
    return win.matchMedia(DARK_QUERY);
  } catch {
    return NO_QUERY;
  }
}

/** The browser storage, or null when the browser refuses it. */
export function storageOf(win: Window): Storage | null {
  try {
    return win.localStorage;
  } catch {
    return null;
  }
}

export function startTheme(win: Window): Theme {
  const storage = storageOf(win);
  const query = systemQuery(win);
  const choice = signal<ThemeChoice>(readChoice(storage));
  const effective = signal<EffectiveTheme>(effectiveTheme(choice.value, query.matches));

  const apply = () => {
    effective.value = effectiveTheme(choice.value, query.matches);
    win.document.documentElement.dataset.theme = effective.value;
  };
  query.addEventListener('change', apply);
  apply();

  return {
    choice,
    effective,
    cycle() {
      choice.value = nextChoice(choice.value);
      saveChoice(storage, choice.value);
      apply();
    },
  };
}
