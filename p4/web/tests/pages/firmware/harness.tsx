import { act, render, screen, within } from '@testing-library/preact';
import { vi } from 'vitest';
import type { DeviceStatus, DeviceUpdate } from '../../../src/api/types';
import { FirmwarePage } from '../../../src/pages/firmware/firmware_page';
import { resetFirmware } from '../../../src/pages/firmware/firmware_state';
import { status, update } from '../../../src/state/board';
import { resetOperation } from '../../../src/state/operation';
import { stubDialog } from '../../ui/dialog_stub';
import { STATUS } from '../overview/fixtures';
import { UPDATE } from './fixtures';

type Answer = { status: number; body?: unknown; text?: string } | 'down' | Promise<Response>;

export const FW_STATUS: DeviceStatus = {
  ...STATUS,
  app: { version: '1.0', slot: 0 },
  rcp: { installed: '2.1', compatible: true },
  uptime_s: 100,
};

export const board = {
  status: FW_STATUS as DeviceStatus,
  /** GET /device/update answers, one per call; the last one repeats. */
  updates: [UPDATE] as DeviceUpdate[],
  updateFail: false,
  checkAnswer: null as null | Answer,
  post: (_path: string, _init: RequestInit): Answer => ({ status: 200, body: {} }),
  diag: (): Answer => ({ status: 200, body: { uptime_s: 101 } }),
  log: { status: 200, text: 'I (1) boot' } as Answer,
  /** GET /auth/state; null answers 404 (older firmware). */
  auth: null as unknown,
};

export let fetchMock: ReturnType<typeof vi.fn>;
export let reload: ReturnType<typeof vi.fn>;
export let store: Map<string, string>;

const reply = async (a: Answer) => {
  if (a === 'down') throw new Error('down');
  if (a instanceof Promise) return a;
  if (a.text !== undefined) return new Response(a.text, { status: a.status });
  return new Response(a.body === undefined ? '' : JSON.stringify(a.body), { status: a.status });
};

export function setup() {
  vi.useFakeTimers();
  stubDialog();
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  resetFirmware();
  resetOperation();
  board.status = FW_STATUS;
  board.updates = [UPDATE];
  board.updateFail = false;
  board.checkAnswer = null;
  board.post = () => ({ status: 200, body: {} });
  board.diag = () => ({ status: 200, body: { uptime_s: 101 } });
  board.log = { status: 200, text: 'I (1) boot' };
  board.auth = null;
  update.value = null;
  reload = vi.fn();
  vi.stubGlobal('location', { ...window.location, reload });
  store = new Map();
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  let n = 0;
  fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    if (method === 'POST') return reply(board.post(path, init ?? {}));
    if (path === '/device/status') return reply({ status: 200, body: board.status });
    if (path === '/device/diag') return reply(board.diag());
    if (path === '/auth/state' && board.auth) return reply({ status: 200, body: board.auth });
    if (path === '/device/radio/log') return reply(board.log);
    if (path === '/device/update?check=true') {
      if (board.checkAnswer) return reply(board.checkAnswer);
      const body = {
        ...(board.updates[Math.min(n, board.updates.length - 1)] as DeviceUpdate),
        state: 'checking',
      };
      return reply({ status: 200, body });
    }
    if (path === '/device/update') {
      if (board.updateFail) return reply('down');
      const body = board.updates[Math.min(n, board.updates.length - 1)];
      n += 1;
      return reply({ status: 200, body });
    }
    return reply({ status: 404, body: { error: 'not_found' } });
  });
  vi.stubGlobal('fetch', fetchMock);
}

export async function settle(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

export async function open(st: DeviceStatus = board.status) {
  board.status = st;
  status.value = st;
  render(<FirmwarePage />);
  await settle();
}

export const paths = () =>
  fetchMock.mock.calls.map(
    (c) => `${(c[1] as RequestInit | undefined)?.method ?? 'GET'} ${String(c[0])}`,
  );
export const posts = () => paths().filter((p) => p.startsWith('POST'));
export const card = (name: string) => within(screen.getByRole('region', { name }));
export const line = (id: string) => screen.getByTestId(id);
export const confirmIn = async (name: string) => {
  const dialog = screen.getByRole('dialog', { name });
  const button = within(dialog).getAllByRole('button').at(-1) as HTMLElement;
  return { dialog, button };
};
