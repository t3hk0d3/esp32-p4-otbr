// A browser's history for tests: a list of entries, and `popstate` some time after the step.
import { vi } from 'vitest';

type Entry = { url: string; state: unknown };

/** Starts at `url`, with nothing before it. Going past an end does nothing, as in a tab that was just opened. */
export function fakeHistory(url: string) {
  const real = window.history;
  let entries: Entry[] = [{ url, state: null }];
  let at = 0;
  const enter = () => real.replaceState(null, '', entries[at]?.url);
  enter();
  const go = (steps: number) => {
    setTimeout(() => {
      if (!entries[at + steps]) return;
      at += steps;
      enter();
      window.dispatchEvent(new PopStateEvent('popstate', { state: entries[at]?.state }));
    }, 1);
  };
  vi.stubGlobal('history', {
    get state() {
      return entries[at]?.state ?? null;
    },
    pushState(state: unknown, _: string, to: string) {
      entries = [...entries.slice(0, at + 1), { url: to, state }];
      at += 1;
      enter();
    },
    replaceState(state: unknown, _: string, to: string) {
      entries[at] = { url: to, state };
      enter();
    },
    go,
    back: () => go(-1),
    forward: () => go(1),
  });
  return {
    entries: () => entries.map((entry) => entry.url),
    at: () => at,
  };
}
