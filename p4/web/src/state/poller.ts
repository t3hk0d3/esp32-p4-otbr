import { monotonicMs } from '../lib/clock';

export const POLL_MAX_MS = 30000;

/** Delay before the next poll: the period, doubled per consecutive failure up to 30 s. */
export function nextDelay(periodMs: number, failures: number): number {
  return failures <= 0 ? periodMs : Math.min(POLL_MAX_MS, periodMs * 2 ** failures);
}

export interface Poller {
  start(): void;
  stop(): void;
  refreshNow(): void;
}

export interface PollerOptions {
  /**
   * true (the default): the next run is one period after a run ends, backed off with nextDelay after failures. false:
   * a fixed rate, whatever the answers: the next run starts one period after the previous one started, or as soon as
   * that run ends when it took longer.
   */
  backoff?: boolean;
  /**
   * With backoff, the delay after an answered run when it returns a number: a faster rate while something settles, or a
   * slower one than after a failure.
   */
  fastMs?: () => number | null;
}

/**
 * Runs `task` at once and then on its period (see PollerOptions). `task` resolves true when the board answered. Nothing
 * runs while the page is hidden; becoming visible runs the task at once. Only one task runs at a time.
 */
export function createPoller(
  task: () => Promise<boolean>,
  periodMs: number,
  options: PollerOptions = {},
): Poller {
  const backoff = options.backoff ?? true;
  let running = false;
  let inFlight = false;
  let failures = 0;
  let startedAt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const clear = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };

  const schedule = () => {
    clear();
    if (!running || document.hidden) return;
    let delay: number;
    if (!backoff) delay = Math.max(0, startedAt + periodMs - monotonicMs());
    else if (failures > 0) delay = Math.max(periodMs, nextDelay(periodMs, failures));
    else delay = options.fastMs?.() ?? periodMs;
    timer = setTimeout(tick, delay);
  };

  const tick = () => {
    clear();
    if (!running || document.hidden || inFlight) return;
    inFlight = true;
    startedAt = monotonicMs();
    task()
      .then(
        (answered) => {
          failures = answered ? 0 : failures + 1;
        },
        () => {
          failures += 1;
        },
      )
      .finally(() => {
        inFlight = false;
        schedule();
      });
  };

  const onVisibility = () => {
    if (!document.hidden) tick();
    else clear();
  };

  return {
    start() {
      if (running) return;
      running = true;
      failures = 0;
      document.addEventListener('visibilitychange', onVisibility);
      tick();
    },
    stop() {
      running = false;
      clear();
      document.removeEventListener('visibilitychange', onVisibility);
    },
    refreshNow() {
      if (running) tick();
    },
  };
}
