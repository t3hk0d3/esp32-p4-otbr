import type { PageMap } from '../shell/lazy_pages';
import { afterStatus } from '../ui/after_status';
import { TopologyPage } from './topology/topology_page';

// The only entry of the Topology chunk. The shell loads it on the first visit to Topology (shell/lazy_pages.ts), so
// neither its code nor the Thread chunk's is in the first screen. The page waits for the first status answer, as the
// other Thread pages do: it says whether Thread can scan.

export const pages: PageMap = {
  topology: afterStatus(TopologyPage),
};
