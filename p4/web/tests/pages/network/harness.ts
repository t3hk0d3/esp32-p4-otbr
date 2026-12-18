import { act } from '@testing-library/preact';
import { vi } from 'vitest';
import type { DeviceThread, NodeInfo } from '../../../src/api/types';
import { resetChange } from '../../../src/pages/network/change_state';
import { resetLeader } from '../../../src/pages/network/leader_state';
import { resetNetwork } from '../../../src/pages/network/network_state';
import { network, status } from '../../../src/state/board';
import { resetOperation } from '../../../src/state/operation';
import { stubDialog } from '../../ui/dialog_stub';
import { NAMES, NETWORK } from '../overview/fixtures';
import { ADDRESSES, gui, json, NODE, PROPS, STATUS, THREAD } from './fixtures';

export const SCAN = [
  { id: 0, nn: 'Other', ch: 20, pi: '0xbeef', ep: 'dead00beef00cafe', ri: -61 },
  { id: 1, nn: 'Third', ch: 25, pi: '0x0001', ep: '0011223344556677', ri: -80 },
];
export const OWN_DATASET = '0E080000000000010000AABB';

type Route = (init?: RequestInit) => Response | Promise<Response>;

/** The fake board of the Thread network page tests: one answer per path, changeable per test. */
export const board = {
  routes: {} as Record<string, Route>,
  thread: THREAD as DeviceThread,
  node: NODE as NodeInfo,
  /** GET /node/state. */
  role: 'router',
  fetchMock: vi.fn(),
};

export const calls = (path: string, method = 'GET') =>
  board.fetchMock.mock.calls.filter(
    (c) => String(c[0]) === path && ((c[1] as RequestInit | undefined)?.method ?? 'GET') === method,
  );
export const bodies = (path: string, method = 'PUT') =>
  calls(path, method).map((c) => {
    const body = String((c[1] as RequestInit).body);
    try {
      return JSON.parse(body);
    } catch {
      return body;
    }
  });

export async function settle(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

export function setUp(): void {
  vi.useFakeTimers();
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  stubDialog();
  resetNetwork();
  resetLeader();
  resetChange();
  board.role = 'router';
  resetOperation();
  status.value = STATUS;
  network.value = NETWORK;
  board.thread = THREAD;
  board.node = NODE;
  board.routes = {
    '/get_properties': () => json(gui(PROPS)),
    '/ipaddr': () => json(gui(ADDRESSES)),
    '/device/names': () => json(NAMES),
    '/device/thread': (init) => {
      if (init?.method !== 'PUT') return json(board.thread);
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      if (typeof body.leader_weight_adjustment === 'number')
        board.thread = {
          leader_weight_adjustment: body.leader_weight_adjustment,
          leader_weight: 65 + body.leader_weight_adjustment,
          leader_weight_base: 65,
        };
      return json({
        ...board.thread,
        applied: true,
        ...(body.become_leader ? { become_leader: 'started' } : {}),
      });
    },
    '/node': () => json(board.node),
    '/node/state': (init) => (init?.method === 'PUT' ? json(null) : json(board.role)),
    '/device/status': () => json(status.value),
    '/available_network': () => json(gui(SCAN)),
    '/join_network': () => json(gui('successful')),
    '/form_network': () => json(gui('successful')),
    '/node/dataset/active': (init) =>
      init?.method === 'PUT' ? json(null) : new Response(OWN_DATASET, { status: 200 }),
  };
  board.fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
    const route = board.routes[path];
    return route ? route(init) : json({ error: 'not_found' }, 404);
  });
  vi.stubGlobal('fetch', board.fetchMock);
}

export function tearDown(): void {
  vi.useRealTimers();
  vi.unstubAllGlobals();
}
