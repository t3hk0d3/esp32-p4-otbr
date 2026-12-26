import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  lastAnswerAt,
  network,
  reachable,
  refreshNetwork,
  refreshStatus,
  startBoardStore,
  status,
  update,
  zigbee,
  zigbeeError,
} from '../../src/state/board';
import { locked } from '../../src/state/lock';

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
    zigbeeError.value = '';
    update.value = null;
    reachable.value = true;
    lastAnswerAt.value = null;
    locked.value = false;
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

  describe('on a login after the session ended', () => {
    it('reads the Zigbee state, the network and the update at once, and nothing of them while locked', async () => {
      routes['/device/status'] = () => json({ ...baseStatus, zigbee_channel: 'builtin-c6' });
      stop = startBoardStore();
      await vi.advanceTimersByTimeAsync(0);
      const paths = ['/device/zigbee', '/device/network', '/device/update'];
      const answers = paths.map((p) => routes[p] as () => Response);
      for (const p of paths) routes[p] = () => json({ error: 'unauthorized' }, 401);
      await vi.advanceTimersByTimeAsync(10000);
      expect(zigbeeError.value).not.toBe('');
      locked.value = true;
      const before = paths.map(count);
      await vi.advanceTimersByTimeAsync(120000);
      expect(paths.map(count)).toEqual(before);
      paths.forEach((p, i) => {
        routes[p] = answers[i] as () => Response;
      });
      locked.value = false;
      await vi.advanceTimersByTimeAsync(0);
      expect(paths.map(count)).toEqual(before.map((n) => n + 1));
      expect(zigbeeError.value).toBe('');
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

  describe('on /device/zigbee answering state starting', () => {
    it('polls again after 2 s, and every 5 s once it runs', async () => {
      routes['/device/status'] = () => json({ ...baseStatus, zigbee_channel: 'builtin-c6' });
      routes['/device/zigbee'] = () => json({ state: 'starting' });
      stop = startBoardStore();
      await vi.advanceTimersByTimeAsync(0);
      expect(count('/device/zigbee')).toBe(1);
      await vi.advanceTimersByTimeAsync(2000);
      expect(count('/device/zigbee')).toBe(2);
      routes['/device/zigbee'] = () => json({ state: 'running' });
      await vi.advanceTimersByTimeAsync(2000);
      expect(count('/device/zigbee')).toBe(3);
      await vi.advanceTimersByTimeAsync(4999);
      expect(count('/device/zigbee')).toBe(3);
      await vi.advanceTimersByTimeAsync(1);
      expect(count('/device/zigbee')).toBe(4);
    });
  });

  describe('on /device/zigbee answering 409', () => {
    it('sets zigbee to null and leaves no error', async () => {
      routes['/device/status'] = () => json({ ...baseStatus, zigbee_channel: 'builtin-c6' });
      stop = startBoardStore();
      await vi.advanceTimersByTimeAsync(0);
      expect(zigbee.value).not.toBeNull();
      routes['/device/zigbee'] = () =>
        json({ error: 'not_zigbee', detail: 'no channel is in mode ziggurat' }, 409);
      await vi.advanceTimersByTimeAsync(5000);
      expect(zigbee.value).toBeNull();
      expect(zigbeeError.value).toBe('');
    });
  });

  describe('on a failed /device/zigbee read', () => {
    it('keeps the last answer and sets zigbeeError; a good read clears it', async () => {
      routes['/device/status'] = () => json({ ...baseStatus, zigbee_channel: 'builtin-c6' });
      stop = startBoardStore();
      await vi.advanceTimersByTimeAsync(0);
      routes['/device/zigbee'] = () => json({ error: 'no_memory', detail: 'out of memory' }, 500);
      await vi.advanceTimersByTimeAsync(5000);
      expect(zigbee.value).toEqual({ state: 'running' });
      expect(zigbeeError.value).toBe('Request failed (HTTP 500): out of memory');
      routes['/device/zigbee'] = () => json({ state: 'running' });
      await vi.advanceTimersByTimeAsync(30000);
      expect(zigbeeError.value).toBe('');
    });
  });

  describe('on a /device/zigbee answer arriving after zigbee_channel became null', () => {
    it('leaves zigbee null', async () => {
      let release: (r: Response) => void = () => {};
      routes['/device/status'] = () => json({ ...baseStatus, zigbee_channel: 'builtin-c6' });
      stop = startBoardStore();
      await vi.advanceTimersByTimeAsync(0);
      fetchMock.mockImplementation(async (path: string) => {
        if (path === '/device/zigbee')
          return new Promise<Response>((resolve) => (release = resolve));
        const route = routes[path];
        return route ? route() : json({ error: 'not_found' }, 404);
      });
      await vi.advanceTimersByTimeAsync(5000);
      routes['/device/status'] = () => json(baseStatus);
      await vi.advanceTimersByTimeAsync(5000);
      expect(zigbee.value).toBeNull();
      release(json({ state: 'running' }));
      await vi.advanceTimersByTimeAsync(0);
      expect(zigbee.value).toBeNull();
    });
  });

  describe('on a status answer', () => {
    it('sets reachable true and lastAnswerAt', async () => {
      await vi.advanceTimersByTimeAsync(4321);
      vi.setSystemTime(1_700_000_000_000);
      stop = startBoardStore();
      await vi.advanceTimersByTimeAsync(0);
      expect(reachable.value).toBe(true);
      expect(lastAnswerAt.value).toBe(4321); // the monotonic clock, not the wall clock
      expect(status.value?.mode).toBe('BR_RUNNING');
    });
  });

  describe('on three status polls in a row without an answer', () => {
    it('sets reachable false 15 s after the last answer (refused at once) and keeps the last status', async () => {
      stop = startBoardStore();
      await vi.advanceTimersByTimeAsync(0); // the last answer
      routes['/device/status'] = () => {
        throw new TypeError('down');
      };
      await vi.advanceTimersByTimeAsync(10000); // misses 1 and 2, no back-off
      expect(reachable.value).toBe(true);
      await vi.advanceTimersByTimeAsync(5000); // miss 3
      expect(reachable.value).toBe(false);
      expect(status.value?.mode).toBe('BR_RUNNING');
    });
  });

  describe('on a 401 of the status poll', () => {
    it('counts the board as reachable and keeps the last status', async () => {
      stop = startBoardStore();
      await vi.advanceTimersByTimeAsync(0);
      routes['/device/status'] = () => json({ error: 'unauthorized' }, 401);
      await vi.advanceTimersByTimeAsync(30000);
      expect(reachable.value).toBe(true);
      expect(status.value?.mode).toBe('BR_RUNNING');
    });

    it('makes an unreachable board reachable again', async () => {
      stop = startBoardStore();
      await vi.advanceTimersByTimeAsync(0);
      routes['/device/status'] = () => {
        throw new TypeError('down');
      };
      await vi.advanceTimersByTimeAsync(15000);
      expect(reachable.value).toBe(false);
      routes['/device/status'] = () => json({ error: 'unauthorized' }, 401);
      await vi.advanceTimersByTimeAsync(5000);
      expect(reachable.value).toBe(true);
    });
  });

  describe('on the next answer after that', () => {
    it('sets reachable true again within one status period', async () => {
      stop = startBoardStore();
      await vi.advanceTimersByTimeAsync(0);
      routes['/device/status'] = () => {
        throw new TypeError('down');
      };
      await vi.advanceTimersByTimeAsync(60000); // a minute without answers: the cadence stays 5 s
      expect(reachable.value).toBe(false);
      routes['/device/status'] = () => json(baseStatus);
      await vi.advanceTimersByTimeAsync(5000);
      expect(reachable.value).toBe(true);
    });
  });

  describe('on status polls that time out through the real timeoutMs path', () => {
    it('sets reachable false 20 s after the last answer and true within 10 s of answers resuming', async () => {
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
      let stall = false;
      fetchMock.mockImplementation(async (path: string, init: RequestInit) => {
        if (path === '/device/status' && stall) return stalledBody(init);
        const route = routes[path];
        return route ? route() : json({ error: 'not_found' }, 404);
      });
      stop = startBoardStore();
      await vi.advanceTimersByTimeAsync(0); // the last answer, at 0 s
      stall = true;
      // Polls start at 5, 10 and 15 s and each times out after 5 s: misses at 10, 15 and 20 s (each next poll is a 0 ms
      // timeout, which the fake clock runs 1 ms later).
      await vi.advanceTimersByTimeAsync(19000);
      expect(reachable.value).toBe(true);
      await vi.advanceTimersByTimeAsync(1010);
      expect(reachable.value).toBe(false);
      expect(status.value?.mode).toBe('BR_RUNNING');
      await vi.advanceTimersByTimeAsync(2000); // a poll is in flight
      stall = false;
      await vi.advanceTimersByTimeAsync(10000);
      expect(reachable.value).toBe(true);
    });
  });

  describe('on the other pollers failing', () => {
    it('/device/network keeps its back-off', async () => {
      routes['/device/network'] = () => json({ error: 'x' }, 500);
      stop = startBoardStore();
      await vi.advanceTimersByTimeAsync(35000); // 0 s, then 20 s (doubled), then 50 s (capped at 30 s)
      expect(count('/device/network')).toBe(2);
    });
  });

  describe('on refreshStatus answering while unreachable', () => {
    it('sets reachable true and the next single miss does not flip it back', async () => {
      stop = startBoardStore();
      await vi.advanceTimersByTimeAsync(0);
      routes['/device/status'] = () => {
        throw new TypeError('down');
      };
      await vi.advanceTimersByTimeAsync(15000);
      expect(reachable.value).toBe(false);
      routes['/device/status'] = () => json(baseStatus);
      const done = refreshStatus();
      await vi.advanceTimersByTimeAsync(0);
      expect(await done).toBe(true);
      expect(reachable.value).toBe(true);
      routes['/device/status'] = () => {
        throw new TypeError('down');
      };
      await vi.advanceTimersByTimeAsync(5000); // one miss
      expect(reachable.value).toBe(true);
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
