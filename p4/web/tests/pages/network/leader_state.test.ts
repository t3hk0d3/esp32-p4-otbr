import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeviceThread, NodeInfo } from '../../../src/api/types';
import {
  becomeLeader,
  leaderState,
  loadLeader,
  resetLeader,
  saveWeight,
  setPending,
} from '../../../src/pages/network/leader_state';
import { status } from '../../../src/state/board';
import { locked } from '../../../src/state/lock';
import { operation, resetOperation } from '../../../src/state/operation';
import { json, NODE, STATUS, THREAD } from './fixtures';

let thread: DeviceThread;
let node: NodeInfo;
let nodeCode: number;
let put: (body: Record<string, unknown>) => Response | Promise<Response>;
let fetchMock: ReturnType<typeof vi.fn>;

const gets = (path: string) =>
  fetchMock.mock.calls.filter((c) => c[0] === path && !(c[1] as RequestInit | undefined)?.body)
    .length;
const putBodies = () =>
  fetchMock.mock.calls
    .filter((c) => (c[1] as RequestInit | undefined)?.method === 'PUT')
    .map((c) => JSON.parse(String((c[1] as RequestInit).body)));

beforeEach(() => {
  vi.useFakeTimers();
  resetLeader();
  resetOperation();
  status.value = STATUS;
  thread = THREAD;
  node = NODE;
  nodeCode = 200;
  put = (body) => {
    if (typeof body.leader_weight_adjustment === 'number')
      thread = {
        leader_weight_adjustment: body.leader_weight_adjustment,
        leader_weight: 65 + body.leader_weight_adjustment,
        leader_weight_base: 65,
      };
    return json({ ...thread, applied: true });
  };
  fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/device/thread')
      return init?.method === 'PUT' ? put(JSON.parse(String(init.body))) : json(thread);
    if (path === '/node')
      return nodeCode === 200 ? json(node) : json({ ErrorMessage: 'x' }, nodeCode);
    return json({ error: 'not_found' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  locked.value = false;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const s = leaderState;

describe('leader_state', () => {
  describe('loadLeader', () => {
    it('reads /device/thread and /node', async () => {
      expect(await loadLeader()).toBe(true);
      expect(s.thread.value).toEqual(THREAD);
      expect(s.node.value).toEqual(NODE);
    });

    it('keeps the thread answer when /node fails, and is still a good poll', async () => {
      nodeCode = 503;
      expect(await loadLeader()).toBe(true);
      expect(s.thread.value).toEqual(THREAD);
      expect(s.node.value).toBeNull();
    });

    it('does not ask /node while the gate is closed', async () => {
      status.value = { ...STATUS, mode: 'SNIFFER' };
      await loadLeader();
      expect(gets('/device/thread')).toBe(1);
      expect(gets('/node')).toBe(0);
      expect(s.node.value).toBeNull();
    });

    it('is a failed poll when /device/thread fails', async () => {
      fetchMock.mockImplementation(async () => json({ error: 'internal' }, 500));
      expect(await loadLeader()).toBe(false);
      expect(s.thread.value).toBeNull();
    });
  });

  describe('saveWeight', () => {
    describe('On 200', () => {
      it('sends the adjustment, adopts the reply, clears pending and says saved', async () => {
        thread = { leader_weight_adjustment: 0, leader_weight: 65, leader_weight_base: 65 };
        await loadLeader();
        setPending(8);
        await saveWeight();
        expect(putBodies()).toEqual([{ leader_weight_adjustment: 8 }]);
        expect(s.thread.value?.leader_weight).toBe(73);
        expect(s.pending.value).toBeNull();
        expect(s.saveLine.value).toEqual({ text: 'Saved.', tone: 'plain' });
      });
    });

    describe('On 200 with applied false', () => {
      it('adds the detail, or the default sentence', async () => {
        await loadLeader();
        setPending(3);
        put = () =>
          json({ leader_weight_adjustment: 3, applied: false, detail: 'Thread is not running' });
        await saveWeight();
        expect(s.saveLine.value.text).toBe('Saved. Thread is not running');
        setPending(4);
        put = () => json({ leader_weight_adjustment: 4, applied: false });
        await saveWeight();
        expect(s.saveLine.value.text).toBe(
          'Saved. It is applied within seconds or when Thread starts.',
        );
      });
    });

    describe('On a refusal', () => {
      it("shows the board's detail; pending stays", async () => {
        await loadLeader();
        setPending(3);
        put = () => json({ error: 'invalid_config', detail: 'must be between -16 and 16' }, 400);
        await saveWeight();
        expect(s.saveLine.value).toEqual({ text: 'must be between -16 and 16', tone: 'error' });
        expect(s.pending.value).toBe(3);
      });

      it('a 401 names the login, not the text for programs', async () => {
        await loadLeader();
        setPending(3);
        put = () => json({ error: 'unauthorized', detail: 'send a valid token' }, 401);
        await saveWeight();
        expect(s.saveLine.value).toEqual({
          text: 'The board needs a login. Log in, then try again.',
          tone: 'error',
        });
        expect(s.pending.value).toBe(3);
      });
    });

    describe('After any outcome', () => {
      it('reads /node again', async () => {
        await loadLeader();
        const before = gets('/node');
        setPending(3);
        await saveWeight();
        expect(gets('/node')).toBe(before + 1);
      });
    });

    describe('On nothing to save', () => {
      it('sends nothing', async () => {
        await loadLeader();
        await saveWeight();
        setPending(8);
        await saveWeight();
        expect(putBodies()).toEqual([]);
      });
    });
  });

  describe('becomeLeader', () => {
    describe('On 200 started', () => {
      it('shows the watch line, reads both every 1 s and holds the lock; the 5 s poll rests', async () => {
        await loadLeader();
        put = () => json({ ...thread, become_leader: 'started' });
        const done = becomeLeader();
        await vi.advanceTimersByTimeAsync(0);
        expect(putBodies()).toEqual([{ become_leader: true }]);
        expect(s.becomeLine.value).toEqual({
          text: 'Taking over: the mesh is reattaching ...',
          tone: 'plain',
        });
        expect(s.watching.value).toBe(true);
        expect(operation.value).not.toBeNull();
        const before = gets('/node');
        await vi.advanceTimersByTimeAsync(3000);
        expect(gets('/node') - before).toBe(3);
        expect(await loadLeader()).toBe(true);
        expect(gets('/node') - before).toBe(3);
        node = { ...NODE, state: 'leader' };
        await vi.advanceTimersByTimeAsync(1000);
        await done;
        expect(s.becomeLine.value).toEqual({
          text: 'This board is the leader now.',
          tone: 'plain',
        });
        expect(s.watching.value).toBe(false);
        expect(operation.value).toBeNull();
      });
    });

    describe('On 30 s without the leader role', () => {
      it('says so and releases the lock', async () => {
        await loadLeader();
        put = () => json({ ...thread, become_leader: 'started' });
        const done = becomeLeader();
        await vi.advanceTimersByTimeAsync(31000);
        await done;
        expect(s.becomeLine.value).toEqual({
          text: 'This board is not the leader after 30 s. Check the role again in a moment.',
          tone: 'error',
        });
        expect(operation.value).toBeNull();
        const after = gets('/node');
        await vi.advanceTimersByTimeAsync(3000);
        expect(gets('/node')).toBe(after);
      });
    });

    describe('On a session that ends during the watch', () => {
      it('the time while locked does not count, and the role is read at once after the login', async () => {
        await loadLeader();
        put = () => json({ ...thread, become_leader: 'started' });
        const done = becomeLeader();
        await vi.advanceTimersByTimeAsync(2000);
        locked.value = true;
        await vi.advanceTimersByTimeAsync(60000);
        expect(s.watching.value).toBe(true);
        node = { ...node, state: 'leader' };
        locked.value = false;
        await vi.advanceTimersByTimeAsync(0);
        await done;
        expect(s.becomeLine.value.text).toBe('This board is the leader now.');
      });
    });

    describe('On Thread stopping during the watch', () => {
      it('ends at the next read with its own line and releases the lock', async () => {
        await loadLeader();
        put = () => json({ ...thread, become_leader: 'started' });
        const done = becomeLeader();
        await vi.advanceTimersByTimeAsync(2000);
        status.value = { ...STATUS, mode: 'SNIFFER', thread: null };
        await vi.advanceTimersByTimeAsync(1000);
        await done;
        expect(s.becomeLine.value).toEqual({
          text: 'Thread stopped before the take-over finished.',
          tone: 'error',
        });
        expect(s.watching.value).toBe(false);
        expect(operation.value).toBeNull();
      });
    });

    describe('On a 200 without "started"', () => {
      it('says the board did not start it and reads both again', async () => {
        await loadLeader();
        put = () => json({ ...thread });
        const before = gets('/device/thread');
        await becomeLeader();
        expect(s.becomeLine.value).toEqual({
          text: 'The board did not start the take-over.',
          tone: 'error',
        });
        expect(gets('/device/thread')).toBe(before + 1);
        expect(operation.value).toBeNull();
      });
    });

    describe('On a refusal', () => {
      it("shows the board's detail and reads both again", async () => {
        await loadLeader();
        put = () => json({ error: 'cannot_take_over', detail: 'weight not higher' }, 409);
        const before = gets('/node');
        await becomeLeader();
        expect(s.becomeLine.value).toEqual({ text: 'weight not higher', tone: 'error' });
        expect(gets('/node')).toBe(before + 1);
      });
    });

    describe('On no answer', () => {
      it('shows the error and releases the lock', async () => {
        await loadLeader();
        put = () => Promise.reject(new TypeError('dropped'));
        await becomeLeader();
        expect(s.becomeLine.value.tone).toBe('error');
        expect(s.becomeLine.value.text).toContain('No answer from the board');
        expect(operation.value).toBeNull();
      });
    });

    describe('On another operation running', () => {
      it('sends nothing', async () => {
        await loadLeader();
        resetOperation();
        const { holdOperation } = await import('../../../src/state/operation');
        holdOperation('Firmware install');
        await becomeLeader();
        expect(putBodies()).toEqual([]);
      });
    });
  });
});
