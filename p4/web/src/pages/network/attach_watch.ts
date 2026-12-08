import { request } from '../../api/client';

// After a join or a form the board attaches by itself: this waits for it by reading the role.

const EVERY_MS = 2000;
const ATTACHED = ['child', 'router', 'leader'] as const;
export type AttachedRole = (typeof ATTACHED)[number];
export type AttachResult = AttachedRole | 'timeout' | 'aborted';

/**
 * Reads /node/state every 2 s until the role is child, router or leader, `maxMs` have passed, or `signal` aborts. One
 * request at a time; `onTick` gets each role read ('' for a refused read). An answer that arrives after the wait
 * ended changes nothing.
 */
export function waitForRole(
  maxMs: number,
  onTick: (role: string) => void,
  signal: AbortSignal,
): Promise<AttachResult> {
  return new Promise<AttachResult>((resolve) => {
    let done = false;
    let next: ReturnType<typeof setTimeout> | undefined;
    const finish = (result: AttachResult) => {
      if (done) return;
      done = true;
      clearTimeout(deadline);
      if (next !== undefined) clearTimeout(next);
      signal.removeEventListener('abort', onAbort);
      resolve(result);
    };
    const onAbort = () => finish('aborted');
    const deadline = setTimeout(() => finish('timeout'), maxMs);
    const read = async () => {
      const r = await request<string>('GET', '/node/state');
      if (done) return;
      const role = r.ok && typeof r.data === 'string' ? r.data : '';
      onTick(role);
      if (done) return;
      if ((ATTACHED as readonly string[]).includes(role)) finish(role as AttachedRole);
      else next = setTimeout(read, EVERY_MS);
    };
    if (signal.aborted) {
      finish('aborted');
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    next = setTimeout(read, EVERY_MS);
  });
}
