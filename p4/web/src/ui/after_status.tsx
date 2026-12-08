import type { ComponentType } from 'preact';
import { reachable, status } from '../state/board';

/**
 * `Page`, mounted once the first /device/status answer is in. A page that decides from the status what it may ask
 * the board would otherwise ask before it knows (a page opened by its URL mounts before that answer). A board that
 * counts as unreachable no longer holds the page back, so the page's own errors show.
 */
export function afterStatus(Page: ComponentType): ComponentType {
  return function AfterStatus() {
    if (status.value === null && reachable.value) return null;
    return <Page />;
  };
}
