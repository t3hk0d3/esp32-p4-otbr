import type { ComponentType } from 'preact';
import { guiRequest, threadErrorMessage } from '../api/thread';
import { hexOf, networkName, splitDataset } from '../lib/dataset';
import { readNicknames } from '../lib/nicknames';
import { bansState, loadBans } from '../pages/router_bans/bans_state';
import { isBanned } from '../pages/router_bans/logic';
import { threadGate } from '../state/thread_gate';
import { afterStatus } from '../ui/after_status';
import { CopyAddress } from '../ui/copy_address';
import { ThreadGate } from '../ui/thread_gate';

/** A lazy chunk's pages, by NAV id. */
export type PageMap = Partial<Record<string, ComponentType>>;

/** The lazy chunks: the NAV ids of each one's pages and how to load it. */
export const LAZY_CHUNKS: readonly { ids: readonly string[]; load: () => Promise<PageMap> }[] = [
  {
    ids: ['thread-network', 'routing', 'mesh-tools', 'console', 'zigbee', 'security'],
    load: async () => (await import('../pages/thread_pages')).pages,
  },
  {
    ids: ['topology'],
    load: async () => (await import('../pages/topology_chunk')).pages,
  },
  {
    ids: ['capture'],
    load: async () => (await import('../pages/capture_chunk')).pages,
  },
];

/** The NAV ids of every lazy chunk's pages. */
export const LAZY_PAGE_IDS: readonly string[] = LAZY_CHUNKS.flatMap((chunk) => chunk.ids);

/**
 * What the lazy chunks share. The entry chunk uses it here, so the bundler keeps it in the entry chunk instead of
 * another script that a lazy page would need as well (`make web-size` fails on that).
 */
export const SHARED_WITH_LAZY_CHUNKS: readonly unknown[] = Object.freeze([
  afterStatus,
  bansState,
  isBanned,
  loadBans,
  CopyAddress,
  guiRequest,
  hexOf,
  networkName,
  readNicknames,
  splitDataset,
  threadErrorMessage,
  threadGate,
  ThreadGate,
]);

/** How long a chunk load may take. A board that does not answer would keep the browser waiting for minutes. */
export const CHUNK_LOAD_MAX_MS = 15000;

/** `work`, or a rejection once `ms` have passed without it settling. */
export function withTimeLimit<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

/**
 * Loads the lazy chunk that holds the page `id`; rejects when no chunk has it, or when its file cannot be fetched
 * (new firmware replaced it, or no answer).
 */
export async function loadLazyPages(id: string): Promise<PageMap> {
  const chunk = LAZY_CHUNKS.find((c) => c.ids.includes(id));
  if (!chunk) throw new Error(`no lazy chunk has the page ${id}`);
  return chunk.load();
}
