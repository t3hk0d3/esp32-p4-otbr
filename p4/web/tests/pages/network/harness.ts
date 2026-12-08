import { act } from '@testing-library/preact';
import { vi } from 'vitest';
import type { DeviceThread, NodeInfo } from '../../../src/api/types';
import { resetLeader } from '../../../src/pages/network/leader_state';
import { resetNetwork } from '../../../src/pages/network/network_state';
import { network, status } from '../../../src/state/board';
import { resetOperation } from '../../../src/state/operation';
import { stubDialog } from '../../ui/dialog_stub';
import { NAMES, NETWORK } from '../overview/fixtures';
import { ADDRESSES, gui, json, NODE, PROPS, STATUS, THREAD } from './fixtures';

type Route = (init?: RequestInit) => Response | Promise<Response>;

/** The fake board of the Thread network page tests: one answer per path, changeable per test. */
export const board = {
  routes: {} as Record<string, Route>,
  thread: THREAD as DeviceThread,
  node: NODE as NodeInfo,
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
