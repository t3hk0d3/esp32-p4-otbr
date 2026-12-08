import type { ComponentType } from 'preact';

/** The NAV ids of the pages in the lazy chunk; an id the chunk does not have yet keeps its placeholder. */
export const LAZY_PAGE_IDS: readonly string[] = [
  'thread-network',
  'routing',
  'mesh-tools',
  'console',
  'zigbee',
];

/** How long a chunk load may take. A board that does not answer would keep the browser waiting for minutes. */
export const CHUNK_LOAD_MAX_MS = 15000;

/** `work`, or a rejection once `ms` have passed without it settling. */
export function withTimeLimit<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

/** Loads the lazy chunk; rejects when its file cannot be fetched (new firmware replaced it, or no answer). */
export async function loadLazyPages(): Promise<Partial<Record<string, ComponentType>>> {
  return (await import('../pages/thread_pages')).pages;
}
