import type { ComponentType } from 'preact';
import { ConsolePage } from './console/console_page';
import { MeshToolsPage } from './mesh_tools/mesh_tools_page';
import { NetworkPage } from './network/network_page';
import { RoutingPage } from './routing/routing_page';
import { ZigbeePage } from './zigbee/zigbee_page';

// The only entry of the lazy page chunk: the Thread and Zigbee pages, by NAV id. The shell loads it on the first visit
// to one of them (shell/lazy_pages.ts), so their code stays out of the first screen.

export const pages: Partial<Record<string, ComponentType>> = {
  console: ConsolePage,
  'mesh-tools': MeshToolsPage,
  routing: RoutingPage,
  'thread-network': NetworkPage,
  zigbee: ZigbeePage,
};
