import { useEffect, useRef } from 'preact/hooks';
import { createHeldPoller, locked } from './lock';
import { operation } from './operation';
import type { Poller } from './poller';

/** The page's polls wait: an operation runs, or a login is needed. */
const paused = () => operation.value !== null || locked.value;

/**
 * A page's own poller for the life of the component (createHeldPoller: pauses while the page is hidden, backs off on
 * failures). Ticks are skipped while an operation runs or the UI is locked, and the task runs once as soon as that ends.
 * `fastMs` returning a number shortens the next delay.
 */
export function usePagePoller(
  task: () => Promise<boolean>,
  periodMs: number,
  opts?: { fastMs?: () => number | null },
): { refreshNow(): void } {
  const latest = useRef({ task, fastMs: opts?.fastMs });
  latest.current = { task, fastMs: opts?.fastMs };
  const poller = useRef<Poller | null>(null);

  useEffect(() => {
    const p = createHeldPoller(() => latest.current.task(), periodMs, {
      paused,
      fastMs: () => latest.current.fastMs?.() ?? null,
    });
    poller.current = p;
    p.start();
    return () => {
      p.stop();
      poller.current = null;
    };
  }, [periodMs]);

  return {
    refreshNow() {
      poller.current?.refreshNow();
    },
  };
}
