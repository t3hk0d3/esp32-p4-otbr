import type { RouterBans } from '../../../src/api/types';

const addr = (n: number): string => n.toString(16).padStart(16, '0');

/** In force: this board leads; one entry holds a router ID, one was never refused. */
export const IN_FORCE: RouterBans = {
  active: true,
  capacity: 16,
  bans: [
    { ext_address: 'f4ce36a1b2c3d4e5', router_id: 12, refused: 7, last_refused_s: 41 },
    { ext_address: '0011223344556677', refused: 0 },
  ],
};

/** Stored but another device leads. */
export const NOT_LEADER: RouterBans = {
  active: false,
  reason: 'not_leader',
  capacity: 16,
  bans: [{ ext_address: 'f4ce36a1b2c3d4e5', refused: 3, last_refused_s: 300 }],
};

/** The OpenThread lock was not free: no `active`, no `router_id`. */
export const PARTIAL: RouterBans = {
  partial: true,
  capacity: 16,
  bans: [{ ext_address: 'f4ce36a1b2c3d4e5', refused: 3, last_refused_s: 300 }],
};

export const EMPTY: RouterBans = { active: true, capacity: 16, bans: [] };

/** 16 entries: as many as the capacity. */
export const FULL: RouterBans = {
  active: true,
  capacity: 16,
  bans: Array.from({ length: 16 }, (_, i) => ({ ext_address: addr(i + 1), refused: i })),
};
