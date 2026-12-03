import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  lastAnswerAt,
  network,
  reachable,
  refreshNetwork,
  startBoardStore,
  status,
  update,
  zigbee,
} from '../../src/state/board';

type Routes = Record<string, () => Response>;

const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code });
const baseStatus = { mode: 'BR_RUNNING', app: { version: '1.0', slot: 0 }, zigbee_channel: null };

let routes: Routes;
let fetchMock: ReturnType<typeof vi.fn>;

function count(path: string): number {
  return fetchMock.mock.calls.filter((c) => c[0] === path).length;
}

describe('board store', () => {
  let stop: () => void = () => {};

  beforeEach(() => {
    vi.useFakeTimers();
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    routes = {
      '/device/status': () => json(baseStatus),
      '/device/network': () => json({ mode: 'single' }),
      '/device/update': () => json({ state: 'never' }),
      '/device/zigbee': () => json({ state: 'running' }),
    };
    fetchMock = vi.fn(async (path: string) => {
      const route = routes[path];
      return route ? route() : json({ error: 'not_found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    status.value = null;
    network.value = null;
    zigbee.value = null;
    update.value = null;
    reachable.value = true;
    lastAnswerAt.value = null;
  });
  afterEach(() => {
    stop();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  describe('on start', () => {
    it('polls /device/status every 5 s and /device/network every 10 s', async () => {
      stop = startBoardStore();
      await vi.advanceTimersByTimeAsync(0);
      expect(count('/device/status')).toBe(1);
      expect(count('/device/network')).toBe(1);
      await vi.advanceTimersByTimeAsync(10000);
      expect(count('/device/status')).toBe(3);
      expect(count('/device/network')).toBe(2);
    });

    it('reads /device/update once without check, then every 600 s', async () => {
      stop = startBoardStore();
      await vi.advanceTimersByTimeAsync(0);
      expect(count('/device/update')).toBe(1);
      await vi.advanceTimersByTimeAsync(599000);
      expect(count('/device/update')).toBe(1);
      await vi.advanceTimersByTimeAsync(1000);
      expect(count('/device/update')).toBe(2);
      expect(update.value).toEqual({ state: 'never' });
    });

    it('never requests /device/update?check=true', async () => {
      stop = startBoardStore();
      await vi.advanceTimersByTimeAsync(700000);
      expect(fetchMock.mock.calls.filter((c) => String(c[0]).includes('check')).length).toBe(0);
    });
  });

  describe('on zigbee_channel becoming non-null', () => {
    it('starts polling /device/zigbee every 5 s', async () => {
      stop = startBoardStore();
      await vi.advanceTimersByTimeAsync(0);
      expect(count('/device/zigbee')).toBe(0);
      routes['/device/status'] = () => json({ ...baseStatus, zigbee_channel: 'builtin-c6' });
      await vi.advanceTimersByTimeAsync(5000);
      expect(count('/device/zigbee')).toBe(1);
      await vi.advanceTimersByTimeAsync(5000);
      expect(count('/device/zigbee')).toBe(2);
      expect(zigbee.value).toEqual({ state: 'running' });
    });
  });

  describe('on zigbee_channel becoming null', () => {
    it('stops polling /device/zigbee and clears zigbee', async () => {
      routes['/device/status'] = () => json({ ...baseStatus, zigbee_channel: 'builtin-c6' });
      stop = startBoardStore();
      await vi.advanceTimersByTimeAsync(0);
      expect(zigbee.value).not.toBeNull();
      routes['/device/status'] = () => json(baseStatus);
      await vi.advanceTimersByTimeAsync(5000);
      expect(zigbee.value).toBeNull();
      const before = count('/device/zigbee');
      await vi.advanceTimersByTimeAsync(20000);
      expect(count('/device/zigbee')).toBe(before);
    });
  });

  describe('on a status answer', () => {
    it('sets reachable true and lastAnswerAt', async () => {
      vi.setSystemTime(1_700_000_000_000);
      stop = startBoardStore();
      await vi.advanceTimersByTimeAsync(0);
      expect(reachable.value).toBe(true);
      expect(lastAnswerAt.value).toBe(1_700_000_000_000);
      expect(status.value?.mode).toBe('BR_RUNNING');
    });
  });

  describe('on three status polls in a row without an answer', () => {
    it('sets reachable false and keeps the last status', async () => {
      stop = startBoardStore();
      await vi.advanceTimersByTimeAsync(0);
      routes['/device/status'] = () => {
        throw new TypeError('down');
      };
      await vi.advanceTimersByTimeAsync(5000); // miss 1
      await vi.advanceTimersByTimeAsync(10000); // miss 2 (backed off)
      expect(reachable.value).toBe(true);
      await vi.advanceTimersByTimeAsync(20000); // miss 3
      expect(reachable.value).toBe(false);
      expect(status.value?.mode).toBe('BR_RUNNING');
    });
  });

  describe('on the next answer after that', () => {
    it('sets reachable true again', async () => {
      stop = startBoardStore();
      await vi.advanceTimersByTimeAsync(0);
      routes['/device/status'] = () => {
        throw new TypeError('down');
      };
      await vi.advanceTimersByTimeAsync(35000);
      expect(reachable.value).toBe(false);
      routes['/device/status'] = () => json(baseStatus);
      await vi.advanceTimersByTimeAsync(30000);
      expect(reachable.value).toBe(true);
    });
  });

  describe('on status polls that time out through the real timeoutMs path', () => {
    it('sets reachable false after three misses and true again on the next answer', async () => {
      const stalledBody = (init: RequestInit) =>
        Promise.resolve({
          ok: true,
          status: 200,
          text: () =>
            new Promise<string>((_resolve, reject) => {
              init.signal?.addEventListener('abort', () =>
                reject(new DOMException('aborted', 'AbortError')),
              );
            }),
        } as unknown as Response);
      let stall = true;
      fetchMock.mockImplementation(async (path: string, init: RequestInit) => {
        if (path === '/device/status' && stall) return stalledBody(init);
        const route = routes[path];
        return route ? route() : json({ error: 'not_found' }, 404);
      });
      stop = startBoardStore();
      await vi.advanceTimersByTimeAsync(5000); // miss 1 (timeout)
      expect(reachable.value).toBe(true);
      await vi.advanceTimersByTimeAsync(5000 + 10000); // miss 2
      expect(reachable.value).toBe(true);
      await vi.advanceTimersByTimeAsync(5000 + 20000); // miss 3
      expect(reachable.value).toBe(false);
      expect(status.value).toBeNull();
      stall = false;
      await vi.advanceTimersByTimeAsync(40000);
      expect(reachable.value).toBe(true);
      expect(status.value?.mode).toBe('BR_RUNNING');
    });
  });

  describe('on a status answer that is not an object', () => {
    it('counts as a miss', async () => {
      routes['/device/status'] = () => new Response('', { status: 200 });
      stop = startBoardStore();
      await vi.advanceTimersByTimeAsync(0);
      expect(status.value).toBeNull();
      expect(lastAnswerAt.value).toBeNull();
    });
  });

  describe('on a status without a thread key', () => {
    it('stores thread as null', async () => {
      stop = startBoardStore();
      await vi.advanceTimersByTimeAsync(0);
      expect(status.value).not.toBeNull();
      expect(status.value?.thread).toBeNull();
    });
  });

  describe('on a status with a thread object', () => {
    it('stores it as sent', async () => {
      const thread = {
        role: 'router',
        network_name: 'n',
        channel: 15,
        pan_id: '0xbbc1',
        ext_pan_id: 'ab',
      };
      routes['/device/status'] = () => json({ ...baseStatus, thread });
      stop = startBoardStore();
      await vi.advanceTimersByTimeAsync(0);
      expect(status.value?.thread).toEqual(thread);
    });
  });

  describe('refreshNetwork', () => {
    it('reads /device/network into the network signal at once', async () => {
      routes['/device/network'] = () => json({ mode: 'single', trial: null });
      const done = refreshNetwork();
      await vi.advanceTimersByTimeAsync(0);
      expect(await done).toBe(true);
      expect(network.value).toEqual({ mode: 'single', trial: null });
      expect(count('/device/network')).toBe(1);
    });

    it('keeps the last network and resolves false when the board does not answer', async () => {
      network.value = { mode: 'split' };
      routes['/device/network'] = () => json({ error: 'x' }, 500);
      const done = refreshNetwork();
      await vi.advanceTimersByTimeAsync(0);
      expect(await done).toBe(false);
      expect(network.value).toEqual({ mode: 'split' });
    });
  });
});
