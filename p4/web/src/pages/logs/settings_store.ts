import { signal } from '@preact/signals';
import { request } from '../../api/client';
import type { DeviceLogging } from '../../api/types';
import { errorMessage } from '../../lib/errors';
import { putError, RESOLVE_POLL_MS, RESOLVE_POLLS, SETTLE_MS } from './logic';

// The log settings: one GET on open, PUTs one at a time. Each PUT body is built when it is due, so queued component
// edits build on the reply before them. A refused PUT puts the controls back to the last good reply.

const PUT_TIMEOUT_MS = 5000;
const NOT_LOADED = 'The settings are not loaded yet; reload the page.';
const NO_API = ': this network interface does not serve the device API.';

export type Note = { text: string; tone: 'plain' | 'error' };

export const reply = signal<DeviceLogging | null>(null);
export const note = signal<Note>({ text: '', tone: 'plain' });

let lastGood: DeviceLogging | null = null;
let queue: Promise<void> = Promise.resolve();
let resolvePolls = 0;
let resolveTimer: ReturnType<typeof setTimeout> | undefined;
let settleTimer: ReturnType<typeof setTimeout> | undefined;

/** Back to the state before the first load (the page's module state outlives one visit). */
export function resetSettings(): void {
  reply.value = null;
  note.value = { text: '', tone: 'plain' };
  lastGood = null;
  queue = Promise.resolve();
  resolvePolls = 0;
  if (resolveTimer !== undefined) clearTimeout(resolveTimer);
  resolveTimer = undefined;
  if (settleTimer !== undefined) clearTimeout(settleTimer);
  settleTimer = undefined;
}

/** While syslog resolves a name, look again every 2 s, at most 10 times; any other state resets the count. */
function watchResolving(r: DeviceLogging): void {
  if (r.channels.syslog.state !== 'resolving') {
    resolvePolls = 0;
    return;
  }
  if (resolvePolls >= RESOLVE_POLLS || resolveTimer !== undefined) return;
  resolvePolls += 1;
  resolveTimer = setTimeout(() => {
    resolveTimer = undefined;
    void loadSettings();
  }, RESOLVE_POLL_MS);
}

/** One more GET a moment after a syslog PUT: its reply still carries the state from before the change. */
function lookAgainSoon(): void {
  if (settleTimer !== undefined) return;
  settleTimer = setTimeout(() => {
    settleTimer = undefined;
    void loadSettings();
  }, SETTLE_MS);
}

function show(r: DeviceLogging): void {
  lastGood = r;
  reply.value = r;
  watchResolving(r);
}

export async function loadSettings(): Promise<boolean> {
  const r = await request<DeviceLogging>('GET', '/device/logging');
  if (r.ok && r.data) {
    show(r.data);
    return true;
  }
  const text = r.ok
    ? 'The board sent no settings.'
    : errorMessage(r) + (r.status === 403 ? NO_API : '');
  note.value = { text, tone: 'error' };
  return false;
}

/** Queues a PUT; `makeBody` runs when it is due and may return null to send nothing. */
export function putSettings(
  makeBody: (last: DeviceLogging | null) => object | null,
): Promise<void> {
  const step = async () => {
    const body = makeBody(lastGood);
    if (body === null) return;
    const r = await request<DeviceLogging>('PUT', '/device/logging', {
      body,
      timeoutMs: PUT_TIMEOUT_MS,
    });
    if (r.ok && r.data) {
      note.value = { text: '', tone: 'plain' };
      show(r.data);
      if ('channels' in body && (body as { channels?: { syslog?: unknown } }).channels?.syslog)
        lookAgainSoon();
      return;
    }
    note.value = { text: r.ok ? 'The board sent no settings.' : putError(r), tone: 'error' };
    // A new object, so every control renders the last good value again.
    if (lastGood) reply.value = { ...lastGood };
  };
  queue = queue.then(step, step);
  return queue;
}

/** Sends the whole override set with `edit` applied to the last reply's; refused before the first good reply. */
export function editComponents(
  edit: (components: Record<string, string>) => Record<string, string>,
): Promise<void> {
  if (!lastGood) {
    note.value = { text: NOT_LOADED, tone: 'error' };
    return Promise.resolve();
  }
  return putSettings((last) => (last ? { components: edit(last.components) } : null));
}
