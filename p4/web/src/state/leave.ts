import { CAPTURE_KEYS } from '../lib/capture_storage';

// A page can hold the person back when leaving it would lose something. It is asked before every way out of it that the
// UI takes; the browser asks before the tab is closed or loaded anew.

type Ask = (go: () => void) => void;

let holder: Ask | null = null;
const dropHooks = new Set<() => void>();

function onBeforeUnload(e: BeforeUnloadEvent): void {
  e.preventDefault();
  // What older browsers go by.
  e.returnValue = true;
}

/** From now on `ask` gets every way out of the page; it calls `go` to take it. Gives the release. */
export function holdLeaving(ask: Ask): () => void {
  holder = ask;
  addEventListener('beforeunload', onBeforeUnload);
  return () => {
    if (holder !== ask) return;
    holder = null;
    removeEventListener('beforeunload', onBeforeUnload);
  };
}

/** Takes a way out of the page, or has the page ask first. */
export function leave(go: () => void): void {
  if (holder) holder(go);
  else go();
}

/** Runs `hook` when a logout drops the page. Gives the removal. */
export function onPageDropped(hook: () => void): () => void {
  dropHooks.add(hook);
  return () => {
    dropHooks.delete(hook);
  };
}

/** A logout drops the page, whatever runs on it: nothing asks, and this browser forgets the network keys. */
export function pageDropped(): void {
  holder = null;
  removeEventListener('beforeunload', onBeforeUnload);
  for (const hook of dropHooks) hook();
  try {
    localStorage.removeItem(CAPTURE_KEYS);
  } catch {
    // A browser that refuses its storage remembers nothing.
  }
}
