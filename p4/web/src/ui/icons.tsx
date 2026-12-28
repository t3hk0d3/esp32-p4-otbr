// Inline stroke icons (24 x 24 grid) for the tablet sidebar and the top bar; drawn for this UI, no icon set.

const PATHS = {
  overview: 'M4 4h7v7H4zM13 4h7v4h-7zM13 10h7v10h-7zM4 13h7v7H4z',
  board: 'M7 7h10v10H7zM9 3v4M15 3v4M9 17v4M15 17v4M3 9h4M3 15h4M17 9h4M17 15h4',
  network: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
  topology:
    'M6 6m-2 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0M18 6m-2 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0M12 18m-2 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0M8 6h8M7 8l4 8M17 8l-4 8',
  routing: 'M4 17h6l4-10h6M16 4l4 3l-4 3M4 7h6l1.5 4',
  tools: 'M14 6a4 4 0 0 0 5 5l-8 8a2 2 0 0 1-3-3l8-8a4 4 0 0 1-2-2z',
  console: 'M4 5h16v14H4zM8 10l3 2l-3 2M13 15h3',
  zigbee: 'M5 5h14L5 19h14',
  radios:
    'M12 12v9M8 8a5.5 5.5 0 0 0 0 8M16 8a5.5 5.5 0 0 1 0 8M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14',
  ethernet: 'M5 4h14v11H5zM9 15v5h6v-5M9 8v3M12 8v3M15 8v3',
  usbip: 'M12 3v15M9 6l3-3l3 3M7 11v3l5 3M17 9v3l-5 3M12 18a2 2 0 1 0 0 4a2 2 0 1 0 0-4',
  firmware: 'M12 4v11M7 10l5 5l5-5M5 20h14',
  security: 'M6 11h12v9H6zM9 11V8a3 3 0 0 1 6 0v3',
  logs: 'M6 3h9l4 4v14H6zM9 10h7M9 14h7M9 18h4',
  capture: 'M12 12m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0M12 3v3M12 18v3M3 12h3M18 12h3',
  about: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M12 11v6M12 7.5v.5',
  off: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M6 6l12 12',
  proxy: 'M4 8h13M14 5l3 3l-3 3M20 16H7M10 13l-3 3l3 3',
  unplugged: 'M9 3v5M15 3v5M7 8h10v4a5 5 0 0 1-10 0zM12 17v4M4 4l16 16',
  logout: 'M13 4H5v16h8M10 12h10M16 8l4 4l-4 4',
  back: 'M15 5l-7 7l7 7',
  close: 'M6 6l12 12M18 6L6 18',
  pause: 'M9 5v14M15 5v14',
  follow: 'M12 4v12M7 11l5 5l5-5M7 20h10',
  key: 'M7 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6M10 12h11v3M17 12v3',
  include: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M12 8v8M8 12h8',
  exclude: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M8 12h8',
  search: 'M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14M16 16l4 4',
} as const;

export type IconName = keyof typeof PATHS;

/** A decorative icon: the link or button around it carries the name. */
export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width={1.8}
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
