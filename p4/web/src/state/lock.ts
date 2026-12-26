import { effect, signal, untracked } from '@preact/signals';
import { monotonicMs } from '../lib/clock';
import { createPoller, type Poller, type PollerOptions } from './poller';

// What a locked UI holds back: polls, waits and time limits. While a login is needed the board answers every read with
// a 401, so nothing is asked and no time counts; all of it goes on at once after the login. state/auth.ts sets the lock.

/** A login is needed: the login screen covers the page. */
export const locked = signal(false);

let lockedSince: number | null = null;
let lockedTotalMs = 0;
locked.subscribe((on) => {
  if (on) lockedSince = monotonicMs();
  else if (lockedSince !== null) {
    lockedTotalMs += monotonicMs() - lockedSince;
    lockedSince = null;
  }
});

/** monotonicMs() without the time the UI was locked: for limits on how long the board may take. */
export function unlockedMs(): number {
  return (lockedSince ?? monotonicMs()) - lockedTotalMs;
}

/** Resolves once no login is needed; at once when none is. */
export function whenUnlocked(): Promise<void> {
  if (!locked.peek()) return Promise.resolve();
  return new Promise((resolve) => {
    const stop = locked.subscribe((on) => {
      if (on) return;
      resolve();
      // Never the first call, which comes while `stop` is not set: the UI is locked then.
      stop();
    });
  });
}

/**
 * A poller (createPoller) that skips its runs while `paused`, by default while the UI is locked, and runs once as soon
 * as that ends. A run still going then may only bring the 401 from before: another one follows it.
 */
export function createHeldPoller(
  task: () => Promise<boolean>,
  periodMs: number,
  options: PollerOptions & { paused?: () => boolean } = {},
): Poller {
  const { paused = () => locked.value, ...pollerOptions } = options;
  let busy = false;
  let again = false;
  let stopWatch: (() => void) | null = null;

  const poller = createPoller(
    async () => {
      let answered = true;
      busy = true;
      try {
        do {
          again = false;
          if (!untracked(paused)) answered = await task();
        } while (again && stopWatch);
      } finally {
        busy = false;
      }
      return answered;
    },
    periodMs,
    pollerOptions,
  );

  return {
    start() {
      if (stopWatch) return;
      let wasPaused = untracked(paused);
      stopWatch = effect(() => {
        const now = paused();
        const ended = wasPaused && !now;
        wasPaused = now;
        if (!ended) return;
        if (busy) again = true;
        else untracked(() => poller.refreshNow());
      });
      untracked(() => poller.start());
    },
    stop() {
      stopWatch?.();
      stopWatch = null;
      poller.stop();
    },
    refreshNow: () => poller.refreshNow(),
  };
}
