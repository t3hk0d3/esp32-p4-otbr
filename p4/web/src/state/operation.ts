import { type ReadonlySignal, signal } from '@preact/signals';

// One long operation at a time on the whole board: an install, a reboot wait, a radio move. Pages disable their
// action buttons while one runs, and page pollers pause.

const current = signal<{ label: string } | null>(null);

/** The operation that runs now, or null. */
export const operation: ReadonlySignal<{ label: string } | null> = current;

/**
 * Holds the lock for flows that keep it past one promise (a reboot wait). Null, and nothing held, while another
 * operation runs. A second release() does nothing.
 */
export function holdOperation(label: string): { release(): void } | null {
  if (current.value !== null) return null;
  const held = { label };
  current.value = held;
  return {
    release() {
      if (current.value === held) current.value = null;
    },
  };
}

/** Runs `fn` under the lock until it settles; null, without calling `fn`, while another operation runs. */
export async function runOperation<T>(label: string, fn: () => Promise<T>): Promise<T | null> {
  const hold = holdOperation(label);
  if (!hold) return null;
  try {
    return await fn();
  } finally {
    hold.release();
  }
}

/** Drops any lock, whoever holds it: a fresh start for module state that outlived its flow (tests). */
export function resetOperation(): void {
  current.value = null;
}
