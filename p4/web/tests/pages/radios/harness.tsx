import { act, render, screen, within } from '@testing-library/preact';
import { vi } from 'vitest';
import type { DeviceChannels, DeviceStatus } from '../../../src/api/types';
import { RadiosPage } from '../../../src/pages/radios/radios_page';
import { resetRadios } from '../../../src/pages/radios/radios_state';
import { resetWired } from '../../../src/pages/radios/wired_state';
import { status } from '../../../src/state/board';
import { resetOperation } from '../../../src/state/operation';
import { stubDialog } from '../../ui/dialog_stub';
import { RUNNING, SNAP } from './fixtures';

type Answer = { status: number; body?: unknown } | 'down';

/** The fake board of the Radios tests: what GET answers, and a handler for writes. */
export const board = {
  snap: SNAP as DeviceChannels,
  status: RUNNING as DeviceStatus,
  usb: null as unknown,
  /** GET /device/pins: null answers 404, 'down' no answer. */
  pins: null as unknown,
  channelsFail: false,
  write: null as null | ((method: string, path: string, body: unknown) => Answer),
  diag: () => ({ status: 200, body: { uptime_s: 1 } }) as Answer,
};

export let fetchMock: ReturnType<typeof vi.fn>;

const reply = (a: Answer) => {
  if (a === 'down') throw new Error('down');
  return new Response(a.body === undefined ? '' : JSON.stringify(a.body), { status: a.status });
};

export function setup() {
  vi.useFakeTimers();
  stubDialog();
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  resetRadios();
  resetWired();
  resetOperation();
  board.snap = SNAP;
  board.status = RUNNING;
  board.usb = null;
  board.pins = null;
  board.channelsFail = false;
  board.write = null;
  board.diag = () => ({ status: 200, body: { uptime_s: 1 } });
  status.value = { ...RUNNING, uptime_s: 100 };
  fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    if (method !== 'GET') {
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      return reply(board.write ? board.write(method, path, body) : { status: 200, body: {} });
    }
    if (path === '/device/channels')
      return board.channelsFail
        ? reply({ status: 503, body: { error: 'not_started' } })
        : reply({ status: 200, body: board.snap });
    if (path === '/device/usb')
      return board.usb === null
        ? reply({ status: 404, body: { error: 'not_found' } })
        : reply({ status: 200, body: board.usb });
    if (path === '/device/pins')
      return board.pins === 'down'
        ? reply('down')
        : board.pins === null
          ? reply({ status: 404, body: { error: 'not_found' } })
          : reply({ status: 200, body: board.pins });
    if (path === '/device/status')
      return reply({ status: 200, body: { ...board.status, uptime_s: 100 } });
    if (path === '/device/diag') return reply(board.diag());
    return reply({ status: 404, body: { error: 'not_found' } });
  });
  vi.stubGlobal('fetch', fetchMock);
}

export async function settle(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

export async function open(snap = board.snap, st: DeviceStatus = board.status) {
  board.snap = snap;
  board.status = st;
  status.value = { ...st, uptime_s: 100 };
  render(<RadiosPage />);
  await settle();
  // A second turn: the pin table is read after the first channel list came (firmware with wired radios).
  await settle();
}

export const calls = (path: string, method = 'GET') =>
  fetchMock.mock.calls.filter(
    (c) => String(c[0]) === path && ((c[1] as RequestInit | undefined)?.method ?? 'GET') === method,
  );
export const writes = () =>
  fetchMock.mock.calls
    .filter((c) => ((c[1] as RequestInit | undefined)?.method ?? 'GET') !== 'GET')
    .map((c) => [
      (c[1] as RequestInit).method,
      String(c[0]),
      (c[1] as RequestInit).body ? JSON.parse(String((c[1] as RequestInit).body)) : null,
    ]);

export const table = () => screen.getByRole('table', { name: 'Radios' });
export const rows = () => within(table()).getAllByRole('row').slice(1);
export const dialog = () => screen.getByRole('dialog');
export const card = (name: RegExp) =>
  within(dialog()).getByRole('radio', { name }) as HTMLButtonElement;
export const resultLine = () => screen.getByTestId('radios-message');
export const dialogLine = () => within(dialog()).getByTestId('dialog-message');
