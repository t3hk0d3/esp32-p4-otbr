import { effect } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { operation } from './operation';
import { createPoller, type Poller } from './poller';

/**
 * A page's own poller for the life of the component (createPoller: pauses while the page is hidden, backs off on
 * failures). Ticks are skipped while an operation runs, and the task runs once as soon as it ends. `fastMs` returning
 * a number shortens the next delay.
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
    const p = createPoller(
      () => (operation.value !== null ? Promise.resolve(true) : latest.current.task()),
      periodMs,
      { fastMs: () => latest.current.fastMs?.() ?? null },
    );
    poller.current = p;
    p.start();
    let wasBusy = operation.value !== null;
    const stopWatch = effect(() => {
      const busy = operation.value !== null;
      if (wasBusy && !busy) p.refreshNow();
      wasBusy = busy;
    });
    return () => {
      stopWatch();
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
