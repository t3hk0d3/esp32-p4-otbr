import { act, render, screen, within } from '@testing-library/preact';
import { vi } from 'vitest';
import type { DeviceNetwork, DeviceStatus } from '../../../src/api/types';
import { EthernetPage } from '../../../src/pages/ethernet/ethernet_page';
import { resetNames } from '../../../src/pages/ethernet/names_state';
import { resetEthernet } from '../../../src/pages/ethernet/network_state';
import { resetTime } from '../../../src/pages/ethernet/time_state';
import { network, status } from '../../../src/state/board';
import { STATUS } from '../overview/fixtures';
import { NETWORK } from './fixtures';

type Answer = { status: number; body?: unknown } | 'down';

export const board = {
  net: NETWORK as DeviceNetwork,
  status: STATUS as DeviceStatus,
  netFail: false,
  put: (_body: unknown): Answer => ({ status: 200, body: { status: 'trial' } }),
  diag: (): Answer => ({ status: 200, body: { uptime_s: 101 } }),
  names: null as unknown,
  time: null as unknown,
  write: null as null | ((method: string, path: string, body: unknown) => Answer),
};

export let fetchMock: ReturnType<typeof vi.fn>;

const reply = (a: Answer) => {
  if (a === 'down') throw new Error('down');
  return new Response(a.body === undefined ? '' : JSON.stringify(a.body), { status: a.status });
};

export function setup() {
  vi.useFakeTimers();
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  network.value = null;
  resetEthernet();
  resetNames();
  resetTime();
  board.net = NETWORK;
  board.status = STATUS;
  board.netFail = false;
  board.put = () => ({ status: 200, body: { status: 'trial' } });
  board.diag = () => ({ status: 200, body: { uptime_s: 101 } });
  board.names = null;
  board.time = null;
  board.write = null;
  fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    if (method === 'PUT' && path === '/device/network') return reply(board.put(body));
    if (method !== 'GET')
      return reply(board.write ? board.write(method, path, body) : { status: 200, body: {} });
    if (path === '/device/network')
      return board.netFail ? reply('down') : reply({ status: 200, body: board.net });
    if (path === '/device/status') return reply({ status: 200, body: board.status });
    if (path === '/device/diag') return reply(board.diag());
    if (path === '/device/names')
      return reply(
        board.names
          ? { status: 200, body: board.names }
          : { status: 503, body: { error: 'not_started' } },
      );
    if (path === '/device/time')
      return reply(
        board.time
          ? { status: 200, body: board.time }
          : { status: 503, body: { error: 'not_started' } },
      );
    return reply({ status: 404, body: { error: 'not_found' } });
  });
  vi.stubGlobal('fetch', fetchMock);
}

export async function settle(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/** Opens the page with the store holding `net` and `st` (the store answers as the board would). */
export async function open(net: DeviceNetwork = board.net, st: DeviceStatus = board.status) {
  board.net = net;
  board.status = st;
  status.value = { ...st, uptime_s: 100 };
  network.value = net;
  render(<EthernetPage />);
  await settle();
}

export const calls = (path: string, method = 'GET') =>
  fetchMock.mock.calls.filter(
    (c) => String(c[0]) === path && ((c[1] as RequestInit | undefined)?.method ?? 'GET') === method,
  );
export const puts = (path = '/device/network') =>
  calls(path, 'PUT').map((c) => JSON.parse(String((c[1] as RequestInit).body)));

export const region = (name: string) => screen.getByRole('region', { name });
export const iface = (name: string) => screen.queryByRole('region', { name });
export const inCard = (name: string) => within(region(name));
export const netLine = () => screen.getByTestId('net-message');
export const trelLine = () => screen.getByTestId('trel-message');
