// The page list: one group order on every screen size (spec "Routes and pages").

export type StackId = 'thread' | 'zigbee';

export type NavItem = {
  id: string;
  label: string;
  route: string;
  /** The old page this one replaces, for the "not rebuilt yet" link; null for a new page. */
  oldPage: string | null;
  /** Search words besides the label (filled with the search). */
  keywords: string[];
};

export type NavGroup = {
  id: 'top' | 'thread' | 'zigbee' | 'hardware' | 'system';
  label: string | null;
  /** The stack whose state dims the group while it does not run. */
  stack: StackId | null;
  items: NavItem[];
};

function item(id: string, label: string, route: string, oldPage: string | null): NavItem {
  return { id, label, route, oldPage, keywords: [] };
}

export const NAV: NavGroup[] = [
  {
    id: 'top',
    label: null,
    stack: null,
    items: [
      item('overview', 'Overview', '/ui/', 'index.html'),
      item('board', 'Board', '/ui/board', 'diagnostics.html'),
    ],
  },
  {
    id: 'thread',
    label: 'Thread',
    stack: 'thread',
    items: [
      item('thread-network', 'Network', '/ui/thread/network', 'network.html'),
      item('topology', 'Topology', '/ui/thread/topology', 'topology.html'),
      item('routing', 'Routing', '/ui/thread/routing', 'routing.html'),
      item('mesh-tools', 'Mesh tools', '/ui/thread/tools', 'commission.html'),
      item('console', 'Console', '/ui/thread/console', 'console.html'),
    ],
  },
  {
    id: 'zigbee',
    label: 'Zigbee',
    stack: 'zigbee',
    items: [item('zigbee', 'Coordinator', '/ui/zigbee', null)],
  },
  {
    id: 'hardware',
    label: 'Hardware',
    stack: null,
    items: [
      item('radios', 'Radios', '/ui/radios', 'radios.html'),
      item('ethernet', 'Ethernet', '/ui/ethernet', 'ethernet.html'),
      item('usbip', 'USB/IP', '/ui/usbip', 'usbip.html'),
    ],
  },
  {
    id: 'system',
    label: 'System',
    stack: null,
    items: [
      item('firmware', 'Firmware', '/ui/firmware', 'firmware.html'),
      item('logs', 'Logs', '/ui/logs', 'logs.html'),
      item('capture', 'Packet capture', '/ui/capture', 'capture.html'),
      item('about', 'About', '/ui/about', 'about.html'),
    ],
  },
];

function trimmed(path: string): string {
  return path.replace(/\/+$/, '') || '/';
}

/** The NAV item whose route is `path` (with or without a trailing slash), or null. */
export function itemForPath(path: string): NavItem | null {
  const p = trimmed(path);
  for (const g of NAV) {
    for (const i of g.items) if (trimmed(i.route) === p) return i;
  }
  return null;
}
