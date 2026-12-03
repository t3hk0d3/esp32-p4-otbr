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

/**
 * Runs `task` at once and then after each run, one period later. `task` resolves true when the board answered; failures
 * back off with nextDelay (never below the period). Nothing runs while the page is hidden; becoming visible runs the task
 * at once. Only one task runs at a time.
 */
export function createPoller(task: () => Promise<boolean>, periodMs: number): Poller {
  let running = false;
  let inFlight = false;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const clear = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };

  const schedule = () => {
    clear();
    if (!running || document.hidden) return;
    const delay = failures > 0 ? Math.max(periodMs, nextDelay(periodMs, failures)) : periodMs;
    timer = setTimeout(tick, delay);
  };

  const tick = () => {
    clear();
    if (!running || document.hidden || inFlight) return;
    inFlight = true;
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
