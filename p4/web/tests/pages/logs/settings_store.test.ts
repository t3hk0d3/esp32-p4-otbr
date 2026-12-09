import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeviceLogging } from '../../../src/api/types';
import {
  editComponents,
  loadSettings,
  note,
  putSettings,
  reply,
  resetSettings,
} from '../../../src/pages/logs/settings_store';
import { settings } from './fixtures';

let board: DeviceLogging;
let getStatus: number;
let refuse: string | null;
let fetchMock: ReturnType<typeof vi.fn>;

const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code });
const puts = () =>
  fetchMock.mock.calls
    .filter((c) => (c[1] as RequestInit | undefined)?.method === 'PUT')
    .map((c) => JSON.parse(String((c[1] as RequestInit).body)));
const gets = () =>
  fetchMock.mock.calls.filter(
    (c) => !(c[1] as RequestInit | undefined)?.method || (c[1] as RequestInit).method === 'GET',
  );

beforeEach(() => {
  vi.useFakeTimers();
  resetSettings();
  board = settings();
  getStatus = 200;
  refuse = null;
  fetchMock = vi.fn(async (_path: string, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      if (refuse) return json({ error: 'invalid_request', detail: refuse }, 400);
      const body = JSON.parse(String(init.body));
      if (body.components) board = { ...board, components: body.components };
      if (body.channels) {
        const ch = structuredClone(board.channels);
        for (const [name, v] of Object.entries(body.channels)) Object.assign(ch[name as 'uart'], v);
        board = { ...board, channels: ch };
      }
      return json(board);
    }
    return getStatus === 200 ? json(board) : json({ error: 'x' }, getStatus);
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('settings_store', () => {
  describe('loadSettings', () => {
    describe('on an answer', () => {
      it('sets reply and resolves true', async () => {
        expect(await loadSettings()).toBe(true);
        expect(reply.value?.components).toEqual({ '*': 'info', ziggurat: 'debug' });
      });
    });
    describe('on a 403', () => {
      it('says the interface does not serve the device API', async () => {
        getStatus = 403;
        expect(await loadSettings()).toBe(false);
        expect(note.value.tone).toBe('error');
        expect(note.value.text).toContain(
          ': this network interface does not serve the device API.',
        );
      });
    });
  });

  describe('putSettings', () => {
    describe('on two component edits queued back to back', () => {
      it("the second PUT's body contains both overrides", async () => {
        await loadSettings();
        const a = editComponents((c) => ({ ...c, '*': 'warning' }));
        const b = editComponents((c) => ({ ...c, ziggurat: 'verbose' }));
        await Promise.all([a, b]);
        expect(puts()[1]).toEqual({ components: { '*': 'warning', ziggurat: 'verbose' } });
        expect(board.components).toEqual({ '*': 'warning', ziggurat: 'verbose' });
      });
    });

    describe('on a refused PUT', () => {
      it('shows putError and snaps reply back to the last good reply', async () => {
        await loadSettings();
        const before = reply.value;
        refuse = 'channels.uart.level';
        await putSettings(() => ({ channels: { uart: { level: 'debug' } } }));
        expect(note.value).toEqual({
          text: 'Request failed (HTTP 400): channels.uart.level',
          tone: 'error',
        });
        expect(reply.value).toEqual(before);
        expect(reply.value).not.toBe(before);
      });
    });

    describe('on 400 with detail channels.syslog.target', () => {
      it('explains the target', async () => {
        await loadSettings();
        refuse = 'channels.syslog.target';
        await putSettings(() => ({ channels: { syslog: { level: 'info' } } }));
        expect(note.value.text).toBe(
          'Syslog needs a valid host[:port] before it can be turned on.',
        );
      });
    });

    describe('on a success after a failure', () => {
      it('clears the note and keeps the queue usable', async () => {
        getStatus = 500;
        await loadSettings();
        refuse = 'channels.uart.level';
        await putSettings(() => ({ channels: { uart: { level: 'debug' } } }));
        refuse = null;
        await putSettings(() => ({ channels: { jtag: { level: 'warning' } } }));
        expect(puts()).toEqual([
          { channels: { uart: { level: 'debug' } } },
          { channels: { jtag: { level: 'warning' } } },
        ]);
        expect(note.value.text).toBe('');
      });
    });
  });

  describe('editComponents', () => {
    describe('before the first GET succeeded', () => {
      it('says so and sends nothing', async () => {
        getStatus = 500;
        await loadSettings();
        await editComponents((c) => ({ ...c, a: 'debug' }));
        expect(puts()).toEqual([]);
        expect(note.value).toEqual({
          text: 'The settings are not loaded yet; reload the page.',
          tone: 'error',
        });
      });
    });
  });

  describe('on syslog state resolving', () => {
    it('loads again every 2 s until it settles', async () => {
      board.channels.syslog.state = 'resolving';
      await loadSettings();
      expect(gets()).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(2000);
      expect(gets()).toHaveLength(2);
      board.channels.syslog.state = 'sending';
      await vi.advanceTimersByTimeAsync(2000);
      expect(gets()).toHaveLength(3);
      await vi.advanceTimersByTimeAsync(10000);
      expect(gets()).toHaveLength(3);
    });

    it('stops after 10 looks', async () => {
      board.channels.syslog.state = 'resolving';
      await loadSettings();
      await vi.advanceTimersByTimeAsync(60000);
      expect(gets()).toHaveLength(11);
    });
  });

  describe('on a PUT that changes syslog', () => {
    // The board answers a syslog PUT with the state from before it applied it (seen on p4-otbr-a).
    it('loads again after 1 s, so the status shows what the board does now', async () => {
      board.channels.syslog = { level: 'off', target: '192.168.1.10', state: 'off' };
      await loadSettings();
      await putSettings(() => ({ channels: { syslog: { level: 'info' } } }));
      expect(reply.value?.channels.syslog.state).toBe('off');
      board.channels.syslog.state = 'sending';
      await vi.advanceTimersByTimeAsync(999);
      expect(gets()).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(gets()).toHaveLength(2);
      expect(reply.value?.channels.syslog.state).toBe('sending');
    });

    it('loads once for two quick PUTs', async () => {
      await loadSettings();
      await putSettings(() => ({ channels: { syslog: { target: '192.168.1.10' } } }));
      await putSettings(() => ({ channels: { syslog: { level: 'info' } } }));
      await vi.advanceTimersByTimeAsync(5000);
      expect(gets()).toHaveLength(2);
    });

    it('a component edit loads nothing again', async () => {
      await loadSettings();
      await editComponents((c) => ({ ...c, radio_mux: 'debug' }));
      await vi.advanceTimersByTimeAsync(5000);
      expect(gets()).toHaveLength(1);
    });

    it('resetSettings cancels the pending look', async () => {
      await loadSettings();
      await putSettings(() => ({ channels: { syslog: { level: 'info' } } }));
      resetSettings();
      await vi.advanceTimersByTimeAsync(5000);
      expect(gets()).toHaveLength(1);
    });
  });
});
