import type { PageMap } from '../shell/lazy_pages';
import { CapturePage } from './capture/capture_page';

// The only entry of the Packet capture chunk. The shell loads it on the first visit to the page
// (shell/lazy_pages.ts), so its code is not in the first screen. The page works before the first status answer.

export const pages: PageMap = {
  capture: CapturePage,
};
