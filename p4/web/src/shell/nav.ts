// The page list: one group order on every screen size (spec "Routes and pages").

export type StackId = 'thread' | 'zigbee';

export type NavItem = {
  id: string;
  label: string;
  route: string;
  /** The old page this one replaces, for the "not rebuilt yet" link; null for a new page. */
  oldPage: string | null;
  /** Lowercase search words besides the label: the settings and things on the page. */
  keywords: string[];
};

export type NavGroup = {
  id: 'top' | 'thread' | 'zigbee' | 'hardware' | 'system';
  label: string | null;
  /** The stack whose state dims the group while it does not run. */
  stack: StackId | null;
  items: NavItem[];
};

function item(
  id: string,
  label: string,
  route: string,
  oldPage: string | null,
  keywords: string[],
): NavItem {
  return { id, label, route, oldPage, keywords };
}

export const NAV: NavGroup[] = [
  {
    id: 'top',
    label: null,
    stack: null,
    items: [
      item('overview', 'Overview', '/ui/', 'index.html', [
        'dashboard',
        'status',
        'uptime',
        'problems',
        'update',
        'hardware',
        'home assistant',
      ]),
      item('board', 'Board', '/ui/board', 'diagnostics.html', [
        'status',
        'uptime',
        'last reset',
        'reboot',
        'restart',
        'cpu',
        'load',
        'memory',
        'heap',
        'psram',
        'temperature',
        'tasks',
        'lock',
      ]),
    ],
  },
  {
    id: 'thread',
    label: 'Thread',
    stack: 'thread',
    items: [
      item('thread-network', 'Network', '/ui/thread/network', 'network.html', [
        'home assistant',
        'url',
        'copy',
        'dataset',
        'form',
        'join',
        'leader',
        'identifiers',
        'pskc',
        'pan id',
        'channel',
        'network name',
        'addresses',
      ]),
      item('topology', 'Topology', '/ui/thread/topology', 'topology.html', [
        'map',
        'devices',
        'routers',
        'children',
        'neighbors',
        'addresses',
        'mesh',
      ]),
      item('routing', 'Routing', '/ui/thread/routing', 'routing.html', [
        'omr',
        'prefix',
        'prefix delegation',
        'bgp',
        'sessions',
        'ripng',
        'router',
        'ipv6',
        'route',
      ]),
      item('mesh-tools', 'Mesh tools', '/ui/thread/tools', 'commission.html', [
        'commission',
        'commissioner',
        'joiner',
        'pskd',
        'on-mesh prefixes',
        'prefixes',
        'addresses',
        'ping',
      ]),
      item('console', 'Console', '/ui/thread/console', 'console.html', [
        'cli',
        'command',
        'commands',
        'ot',
        'shell',
        'run',
      ]),
    ],
  },
  {
    id: 'zigbee',
    label: 'Zigbee',
    stack: 'zigbee',
    items: [
      item('zigbee', 'Coordinator', '/ui/zigbee', null, [
        'zigbee',
        'coordinator',
        'websocket',
        'ws',
        'url',
        'copy',
        'client',
        'network',
        'channel',
        'same channel',
      ]),
    ],
  },
  {
    id: 'hardware',
    label: 'Hardware',
    stack: null,
    items: [
      item('radios', 'Radios', '/ui/radios', 'radios.html', [
        'radio',
        'rcp',
        'co-processor',
        'c6',
        'dongle',
        'usb',
        'thread channel',
        'zigbee channel',
        'mode',
        'mux',
      ]),
      item('ethernet', 'Ethernet', '/ui/ethernet', 'ethernet.html', [
        'vlan',
        'ip',
        'dhcp',
        'split',
        'mdns',
        'hostname',
        'time',
        'ntp',
        'trel',
      ]),
      item('usbip', 'USB/IP', '/ui/usbip', 'usbip.html', [
        'usb',
        'ip',
        'usb/ip',
        'server',
        'devices',
        'attach',
        'share',
      ]),
    ],
  },
  {
    id: 'system',
    label: 'System',
    stack: null,
    items: [
      item('firmware', 'Firmware', '/ui/firmware', 'firmware.html', [
        'update',
        'updates',
        'github',
        'release',
        'version',
        'slot',
        'ota',
        'install',
        'settings storage',
        'rcp',
        'radio recovery',
        'flash',
      ]),
      item('logs', 'Logs', '/ui/logs', 'logs.html', [
        'log',
        'live',
        'level',
        'tags',
        'messages',
        'debug',
      ]),
      item('capture', 'Packet capture', '/ui/capture', 'capture.html', [
        'capture',
        'pcap',
        'wireshark',
        'sniffer',
        'packets',
        '802.15.4',
        'live',
        'download',
      ]),
      item('about', 'About', '/ui/about', 'about.html', [
        'version',
        'build',
        'firmware information',
        'resources',
        'license',
        'source',
        'docs',
        'help',
      ]),
    ],
  },
];

function trimmed(path: string): string {
  return path.replace(/\/+$/, '') || '/';
}

/** The route of the NAV item `id`; throws on an unknown id, so a typo fails the tests. */
export function hrefFor(id: string): string {
  for (const g of NAV) {
    for (const i of g.items) if (i.id === id) return i.route;
  }
  throw new Error(`no page "${id}" in NAV`);
}

/** The NAV item whose route is `path` (with or without a trailing slash), or null. */
export function itemForPath(path: string): NavItem | null {
  const p = trimmed(path);
  for (const g of NAV) {
    for (const i of g.items) if (trimmed(i.route) === p) return i;
  }
  return null;
}
