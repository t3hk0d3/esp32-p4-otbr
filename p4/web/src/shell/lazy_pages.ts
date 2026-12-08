import type { ComponentType } from 'preact';

/** The NAV ids of the pages in the lazy chunk; an id the chunk does not have yet keeps its placeholder. */
export const LAZY_PAGE_IDS: readonly string[] = [
  'thread-network',
  'routing',
  'mesh-tools',
  'console',
  'zigbee',
];

/** Loads the lazy chunk; rejects when its file cannot be fetched (new firmware replaced it, or no answer). */
export async function loadLazyPages(): Promise<Partial<Record<string, ComponentType>>> {
  return (await import('../pages/thread_pages')).pages;
}
