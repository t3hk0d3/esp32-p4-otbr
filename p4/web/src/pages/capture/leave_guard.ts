// Asks before a running capture, or frames that were not saved, are left. A browser tells about Back only when it has
// happened. So while there is something to lose, the page has a second entry in the history, the guard: Back leads from
// it to the page's first entry, which is the same page, and the guard is put back.

import { signal } from '@preact/signals';
import { useLayoutEffect } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { holdLeaving, onPageDropped } from '../../state/leave';
import { captureSession, discard } from './capture_session';

const GUARD = { guard: true };
/** The entry of one frame's screen on a phone. */
const FRAME = { guard: true, frame: true };

/** Whether the phone shows the selected frame instead of the list. */
export const frameOpen = signal(false);

/** What to do when the person leaves all the same; null while nothing is asked. */
const asked = signal<(() => void) | null>(null);

/** The page's address while it is shown. */
let own = '';
let release: (() => void) | null = null;
let onGuard = false;
/** The next step in the history is our own. */
let passing = false;

const here = () => location.pathname + location.search === own;
const entry = () => (history.state ?? {}) as Partial<typeof FRAME>;

function push(state: object): void {
  history.pushState(state, '', own);
  onGuard = true;
}

/** Shows the selected frame on a screen of its own. Back closes it. */
export function openFrame(): void {
  frameOpen.value = true;
  push(FRAME);
}

/** Back to the list, as the browser's Back. */
export function closeFrame(): void {
  if (entry().frame) history.back();
  else frameOpen.value = false;
}

function onPopState(e: PopStateEvent): void {
  if (passing) {
    passing = false;
    onGuard = entry().guard === true;
    return;
  }
  const { guard = false, frame = false } = entry();
  if (here() && frameOpen.peek() && !frame) {
    e.stopImmediatePropagation();
    frameOpen.value = false;
    if (release && !guard) push(GUARD);
    else onGuard = guard;
  } else if (here() && guard) {
    frameOpen.value = frame;
    onGuard = true;
  } else if (release) {
    // The router must not see it: it would show the other page, or this one anew.
    e.stopImmediatePropagation();
    frameOpen.value = false;
    const steps = here() ? 2 : 1;
    push(GUARD);
    asked.value = () => {
      passing = true;
      history.go(-steps);
    };
  } else if (here() && onGuard) {
    // The guard is not needed any more, and nobody should have to press Back twice.
    e.stopImmediatePropagation();
    onGuard = false;
    history.back();
  } else {
    onGuard = false;
  }
}

/** The address a click on a link of the UI leads to; null for a click that the browser takes care of. */
function linkedPage(e: MouseEvent): string | null {
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.button !== 0) return null;
  const link = e
    .composedPath()
    .find((el): el is HTMLAnchorElement => el instanceof HTMLAnchorElement);
  if (!link?.href || link.origin !== location.origin) return null;
  if (link.hasAttribute('download') || (link.target !== '' && link.target !== '_self')) return null;
  if (link.getAttribute('href')?.startsWith('#')) return null;
  return link.pathname + link.search;
}

export function useLeaveGuard(armed: boolean): {
  asking: boolean;
  stay(): void;
  leaveAndDiscard(): void;
} {
  const { route } = useLocation();

  useLayoutEffect(() => {
    own = location.pathname + location.search;
    onGuard = entry().guard === true;
    if (entry().frame) {
      // No frame is selected yet: to the list, which is the entry before.
      passing = true;
      history.back();
    }
    const removeHook = onPageDropped(discard);
    addEventListener('popstate', onPopState, true);
    return () => {
      removeEventListener('popstate', onPopState, true);
      removeHook();
      frameOpen.value = false;
      const phase = captureSession.phase.peek();
      if (phase === 'starting' || phase === 'capturing') discard();
    };
  }, []);

  useLayoutEffect(() => {
    if (!armed) return;
    const onClick = (e: MouseEvent) => {
      const to = linkedPage(e);
      if (to === null) return;
      e.preventDefault();
      e.stopPropagation();
      if (to !== own) asked.value = () => route(to);
    };
    const letGo = holdLeaving((go) => {
      asked.value = go;
    });
    release = () => {
      letGo();
      removeEventListener('click', onClick, true);
      release = null;
      asked.value = null;
    };
    // An earlier "leave" that had nowhere to go must not let the next Back pass.
    passing = false;
    addEventListener('click', onClick, true);
    if (!entry().guard) push(GUARD);
    return () => release?.();
  }, [armed]);

  return {
    asking: asked.value !== null,
    stay() {
      asked.value = null;
    },
    leaveAndDiscard() {
      const go = asked.peek();
      release?.();
      discard();
      go?.();
    },
  };
}
