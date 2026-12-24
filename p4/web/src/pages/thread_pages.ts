import type { ComponentType } from 'preact';
import { afterStatus } from '../ui/after_status';
import { ConsolePage } from './console/console_page';
import { MeshToolsPage } from './mesh_tools/mesh_tools_page';
import { NetworkPage } from './network/network_page';
import { RoutingPage } from './routing/routing_page';
import { SecurityPage } from './security/security_page';
import { ZigbeePage } from './zigbee/zigbee_page';

// The only entry of the lazy page chunk: the Thread and Zigbee pages and Security, by NAV id: every page
// that opens the token dialog is in it. The shell loads it on the first visit to one of them (shell/lazy_pages.ts), so
// their code stays out of the first screen. The Thread pages wait for the first
// status answer: it says whether Thread runs, and they ask the board nothing about Thread while it does not.

export const pages: Partial<Record<string, ComponentType>> = {
  console: afterStatus(ConsolePage),
  'mesh-tools': afterStatus(MeshToolsPage),
  routing: afterStatus(RoutingPage),
  'thread-network': afterStatus(NetworkPage),
  security: SecurityPage,
  zigbee: ZigbeePage,
};
