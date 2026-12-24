import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addAddress,
  addPrefix,
  deletePrefix,
  loadAddresses,
  loadCommissioner,
  ping,
  removeAddress,
  resetTools,
  startJoiner,
  stopCommissioner,
  toolsState,
} from '../../../src/pages/mesh_tools/tools_state';
import { locked } from '../../../src/state/lock';

type Route = (init?: RequestInit) => Response | Promise<Response>;
const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code });
const gui = (result: unknown, message = 'OK') => ({ error: 0, result, message });

let routes: Record<string, Route>;
let commissioner: string;
let joiners: unknown[];
let fetchMock: ReturnType<typeof vi.fn>;

/** The options of the first call to `path` with `method`. */
const init = (path: string, method: string) => sent(path, method)[0]?.[1] as RequestInit;
const sent = (path: string, method: string) =>
  fetchMock.mock.calls.filter(
    (c) => c[0] === path && ((c[1] as RequestInit | undefined)?.method ?? 'GET') === method,
  );
const bodies = (path: string, method: string) =>
  sent(path, method).map((c) => JSON.parse(String((c[1] as RequestInit).body)));

const ADDRESSES = [
  { address: 'fd11:22::1', prefixLength: 64, origin: 'slaac', preferred: true },
  { address: 'fd00::5', prefixLength: 64, origin: 'manual', preferred: true },
];

beforeEach(() => {
  vi.useFakeTimers();
  resetTools();
  commissioner = 'disabled';
  joiners = [];
  routes = {
    '/node/commissioner/state': (init) => {
      if (init?.method !== 'PUT') return json(commissioner);
      commissioner = JSON.parse(String(init.body)) === 'enable' ? 'active' : 'disabled';
      return json(null);
    },
    '/node/commissioner/joiner': (init) => {
      if (init?.method !== 'POST') return json(joiners);
      joiners = [...joiners, JSON.parse(String(init.body))];
      return json(null);
    },
    '/ipaddr': () => json(gui(ADDRESSES)),
    '/add_ipaddr': () => json(gui({ status: 'ok' }, 'Address added')),
    '/delete_ipaddr': () => json(gui({ status: 'ok' }, 'Address removed')),
    '/add_prefix': () => json(gui('successful', 'Add Prefix: Success')),
    '/delete_prefix': () => json(gui('successful', 'Delete Prefix: Success')),
    '/ping': () =>
      json(
        gui({
          replies: [{ from: 'fd11:22::1', seq: 1, size: 32, rtt: 12, hlim: 64 }],
          statistics: {
            sent: 1,
            received: 1,
            loss_percent: 0,
            rtt_min: 12,
            rtt_avg: 12,
            rtt_max: 12,
          },
        }),
      ),
  };
  fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
    const route = routes[path];
    return route ? route(init) : json({ error: 'not_found' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  locked.value = false;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const s = toolsState;
const JOINED =
  'A device with this code can join for the next 2 minutes. Start joining on the device; the device itself reports whether it joined.';

describe('tools_state', () => {
  describe('loadCommissioner', () => {
    it('reads the state, and the joiners only while it is active', async () => {
      expect(await loadCommissioner()).toBe(true);
      expect(s.commissioner.value).toBe('disabled');
      expect(sent('/node/commissioner/joiner', 'GET')).toHaveLength(0);
      commissioner = 'active';
      joiners = [{ pskd: 'J01NME', timeout: 100, joinerId: '*' }];
      await loadCommissioner();
      expect(s.commissioner.value).toBe('active');
      expect(s.joiners.value).toBe(1);
    });

    it('is a failed read when the board refuses', async () => {
      routes['/node/commissioner/state'] = () => json({ ErrorMessage: 'x' }, 503);
      expect(await loadCommissioner()).toBe(false);
      expect(s.commissioner.value).toBeNull();
    });
  });

  describe('startJoiner', () => {
    describe('On a disabled commissioner', () => {
      it('PUTs "enable", reads the state until active, then POSTs the joiner', async () => {
        let reads = 0;
        routes['/node/commissioner/state'] = (init) => {
          if (init?.method === 'PUT') {
            commissioner = 'petitioning';
            return json(null);
          }
          reads += 1;
          if (commissioner === 'petitioning' && reads >= 4) commissioner = 'active';
          return json(commissioner);
        };
        s.pskd.value = ' j01nme ';
        const done = startJoiner();
        await vi.advanceTimersByTimeAsync(0);
        expect(init('/node/commissioner/state', 'PUT').body).toBe('"enable"');
        expect(s.commissionBusy.value).toBe(true);
        expect(sent('/node/commissioner/joiner', 'POST')).toHaveLength(0);
        await vi.advanceTimersByTimeAsync(2000);
        await done;
        expect(bodies('/node/commissioner/joiner', 'POST')).toEqual([
          { pskd: 'J01NME', timeout: 120, joinerId: '*' },
        ]);
        expect(s.commissionLine.value).toEqual({ text: JOINED, tone: 'plain' });
        expect(s.pskd.value).toBe('');
        expect(s.commissionBusy.value).toBe(false);
        expect(s.commissioner.value).toBe('active');
      });
    });

    describe('On an active commissioner', () => {
      it('POSTs the joiner at once', async () => {
        commissioner = 'active';
        s.pskd.value = 'J01NME';
        await startJoiner();
        expect(sent('/node/commissioner/state', 'PUT')).toHaveLength(0);
        expect(bodies('/node/commissioner/joiner', 'POST')).toHaveLength(1);
        expect(s.commissionLine.value.text).toBe(JOINED);
      });
    });

    describe('On a bad PSKd', () => {
      it('shows the problem and sends nothing', async () => {
        s.pskd.value = 'J01';
        await startJoiner();
        expect(s.commissionLine.value).toEqual({
          text: 'The PSKd has 6 to 32 characters.',
          tone: 'error',
        });
        expect(fetchMock).not.toHaveBeenCalled();
      });
    });

    describe('On a session that ends while the commissioner starts', () => {
      it('the time while locked does not count', async () => {
        let state = 'petitioning';
        routes['/node/commissioner/state'] = (init) =>
          init?.method === 'PUT' ? json(null) : json(state);
        s.pskd.value = 'J01NME';
        const done = startJoiner();
        await vi.advanceTimersByTimeAsync(1000);
        locked.value = true;
        await vi.advanceTimersByTimeAsync(60000);
        expect(s.commissionBusy.value).toBe(true);
        state = 'active';
        locked.value = false;
        await vi.advanceTimersByTimeAsync(0);
        await done;
        expect(sent('/node/commissioner/joiner', 'POST')).toHaveLength(1);
      });
    });

    describe('On the commissioner not active within 10 s', () => {
      it('says it did not start and sends no joiner', async () => {
        routes['/node/commissioner/state'] = (init) =>
          init?.method === 'PUT' ? json(null) : json('petitioning');
        s.pskd.value = 'J01NME';
        const done = startJoiner();
        await vi.advanceTimersByTimeAsync(10500);
        await done;
        expect(s.commissionLine.value).toEqual({
          text: 'The commissioner did not start.',
          tone: 'error',
        });
        expect(sent('/node/commissioner/joiner', 'POST')).toHaveLength(0);
        expect(s.commissionBusy.value).toBe(false);
      });
    });

    describe('On a refusal at a step', () => {
      it('enable refused for the state: says the stack refused it', async () => {
        routes['/node/commissioner/state'] = (init) =>
          init?.method === 'PUT' ? json({ ErrorMessage: 'Conflict' }, 409) : json('disabled');
        s.pskd.value = 'J01NME';
        await startJoiner();
        expect(s.commissionLine.value).toEqual({
          text: 'The commissioner could not start: the Thread stack refused it in its current state.',
          tone: 'error',
        });
        expect(s.pskd.value).toBe('J01NME');
      });

      it('joiner refused: shows what the status means', async () => {
        commissioner = 'active';
        routes['/node/commissioner/joiner'] = (init) =>
          init?.method === 'POST' ? json({ ErrorMessage: 'x' }, 503) : json([]);
        s.pskd.value = 'J01NME';
        await startJoiner();
        expect(s.commissionLine.value).toEqual({
          text: 'The Thread network is not running (x).',
          tone: 'error',
        });
      });

      it('joiner table full', async () => {
        commissioner = 'active';
        routes['/node/commissioner/joiner'] = (init) =>
          init?.method === 'POST' ? json({}, 507) : json([]);
        s.pskd.value = 'J01NME';
        await startJoiner();
        expect(s.commissionLine.value.text).toBe(
          'The commissioner has no room for another device code.',
        );
      });
    });
  });

  describe('stopCommissioner', () => {
    it('PUTs "disable" and reads the state again', async () => {
      commissioner = 'active';
      await loadCommissioner();
      await stopCommissioner();
      expect(init('/node/commissioner/state', 'PUT').body).toBe('"disable"');
      expect(s.commissioner.value).toBe('disabled');
      expect(s.commissionLine.value).toEqual({ text: 'Commissioner stopped.', tone: 'plain' });
    });
  });

  describe('loadAddresses', () => {
    it('reads the list', async () => {
      await loadAddresses();
      expect(s.addresses.value).toEqual(ADDRESSES);
      expect(s.addressesProblem.value).toBe('');
    });

    it('says why when the board refuses', async () => {
      routes['/ipaddr'] = () =>
        json({ error: 13, result: 'failed', message: 'sniffer active' }, 503);
      await loadAddresses();
      expect(s.addressesProblem.value).toBe(
        'The addresses could not be read: The Thread network is not running (sniffer active).',
      );
    });
  });

  describe('addAddress', () => {
    describe('On success', () => {
      it('sends the trimmed address, clears the field, says added and reads the list again', async () => {
        s.addressText.value = ' fd00::5 ';
        await addAddress();
        expect(bodies('/add_ipaddr', 'POST')).toEqual([{ address: 'fd00::5' }]);
        expect(s.addressText.value).toBe('');
        expect(s.addressLine.value).toEqual({ text: 'Address added', tone: 'plain' });
        expect(sent('/ipaddr', 'GET')).toHaveLength(1);
      });
    });

    describe('On text that is no IPv6 address', () => {
      it('says so and sends nothing', async () => {
        s.addressText.value = 'hello';
        await addAddress();
        expect(s.addressLine.value).toEqual({
          text: 'Enter an IPv6 address, for example 2001::dead:beef:cafe.',
          tone: 'error',
        });
        expect(fetchMock).not.toHaveBeenCalled();
      });
    });

    describe('On a board failure', () => {
      it("shows the board's reason", async () => {
        routes['/add_ipaddr'] = () =>
          json({
            error: 1,
            result: { status: 'error', message: 'InvalidArgs' },
            message: 'Failed to add address',
          });
        s.addressText.value = 'fd00::5';
        await addAddress();
        expect(s.addressLine.value).toEqual({
          text: 'Failed to add address: InvalidArgs',
          tone: 'error',
        });
        expect(s.addressText.value).toBe('fd00::5');
      });
    });
  });

  describe('removeAddress', () => {
    it('sends the address, says removed and reads the list again', async () => {
      await removeAddress('fd00::5');
      expect(bodies('/delete_ipaddr', 'POST')).toEqual([{ address: 'fd00::5' }]);
      expect(s.addressLine.value).toEqual({ text: 'Address removed', tone: 'plain' });
      expect(sent('/ipaddr', 'GET')).toHaveLength(1);
    });

    it("shows the board's reason on a failure", async () => {
      routes['/delete_ipaddr'] = () =>
        json({
          error: 1,
          result: { status: 'error', message: 'NotFound' },
          message: 'Failed to remove address',
        });
      await removeAddress('fd00::5');
      expect(s.addressLine.value).toEqual({
        text: 'Failed to remove address: NotFound',
        tone: 'error',
      });
    });
  });

  describe('addPrefix and deletePrefix', () => {
    describe('On success', () => {
      it('add sends the prefix and the default route, and reads the address list again', async () => {
        s.prefixText.value = ' fd12:3456:789a:: ';
        s.defaultRoute.value = false;
        await addPrefix();
        expect(bodies('/add_prefix', 'POST')).toEqual([
          { prefix: 'fd12:3456:789a::', defaultRoute: false },
        ]);
        expect(s.prefixLine.value).toEqual({ text: 'Prefix added', tone: 'plain' });
        expect(sent('/ipaddr', 'GET')).toHaveLength(1);
      });

      it('delete sends only the prefix', async () => {
        s.prefixText.value = 'fd12:3456:789a::';
        await deletePrefix();
        expect(bodies('/delete_prefix', 'POST')).toEqual([{ prefix: 'fd12:3456:789a::' }]);
        expect(s.prefixLine.value).toEqual({ text: 'Prefix deleted', tone: 'plain' });
        expect(sent('/ipaddr', 'GET')).toHaveLength(1);
      });
    });

    describe('On a prefix that fails the rule', () => {
      it.each([['fd12:3456:789a::/64'], ['a'.repeat(42)], ['']])(
        '%j shows the rule and sends nothing',
        async (text) => {
          s.prefixText.value = text;
          await addPrefix();
          await deletePrefix();
          expect(s.prefixLine.value).toEqual({
            text: 'On-mesh prefix: up to four groups of a /64 prefix ending in "::", e.g. fd12:3456:789a::.',
            tone: 'error',
          });
          expect(fetchMock).not.toHaveBeenCalled();
        },
      );
    });

    describe('On a failure', () => {
      it("shows the board's message, or what the status means", async () => {
        routes['/add_prefix'] = () =>
          json({ error: 7, result: 'failed', message: 'Add Prefix: Failure' });
        s.prefixText.value = 'fd12::';
        await addPrefix();
        expect(s.prefixLine.value).toEqual({ text: 'Add Prefix: Failure', tone: 'error' });
        routes['/delete_prefix'] = () =>
          json({ error: 13, result: 'failed', message: 'sniffer active' }, 409);
        await deletePrefix();
        expect(s.prefixLine.value.text).toBe('The board is busy (sniffer active).');
      });
    });
  });

  describe('ping', () => {
    describe('On a reply', () => {
      it('sends the clamped request, shows the result and says completed', async () => {
        s.pingAddress.value = 'fd11:22::1';
        s.pingCount.value = '99';
        s.pingSize.value = '';
        const done = ping();
        expect(s.pingBusy.value).toBe(true);
        expect(s.pingLine.value.text).toBe('Sending 10 ping(s) to fd11:22::1...');
        await done;
        expect(bodies('/ping', 'POST')).toEqual([{ address: 'fd11:22::1', count: 10, size: 32 }]);
        expect(s.pingResult.value?.statistics?.received).toBe(1);
        expect(s.pingLine.value).toEqual({ text: 'Completed', tone: 'plain' });
        expect(s.pingBusy.value).toBe(false);
      });
    });

    describe('On a bad address', () => {
      it('shows the problem and sends nothing', async () => {
        s.pingAddress.value = '';
        await ping();
        expect(s.pingLine.value).toEqual({ text: 'Enter an IPv6 address.', tone: 'error' });
        expect(fetchMock).not.toHaveBeenCalled();
      });
    });

    describe('On a refusal', () => {
      it('shows what the status means', async () => {
        routes['/ping'] = () =>
          json({ error: 13, result: 'failed', message: 'sniffer active' }, 409);
        s.pingAddress.value = 'fd11:22::1';
        await ping();
        expect(s.pingLine.value).toEqual({
          text: 'The board is busy (sniffer active).',
          tone: 'error',
        });
        expect(s.pingResult.value).toBeNull();
      });
    });

    describe('On a dropped connection', () => {
      it('says what it can mean', async () => {
        routes['/ping'] = () => Promise.reject(new TypeError('dropped'));
        s.pingAddress.value = 'fd11:22::1';
        await ping();
        expect(s.pingLine.value.tone).toBe('error');
        expect(s.pingLine.value.text).toContain('another ping is running');
      });
    });

    describe('On no answer within count × 1000 + 6000 ms', () => {
      it('ends and frees the button', async () => {
        routes['/ping'] = (init) =>
          new Promise<Response>((_res, rej) => {
            init?.signal?.addEventListener('abort', () =>
              rej(new DOMException('aborted', 'AbortError')),
            );
          });
        s.pingAddress.value = 'fd11:22::1';
        s.pingCount.value = '4';
        const done = ping();
        await vi.advanceTimersByTimeAsync(9999);
        expect(s.pingBusy.value).toBe(true);
        await vi.advanceTimersByTimeAsync(1);
        await done;
        expect(s.pingBusy.value).toBe(false);
        expect(s.pingLine.value.tone).toBe('error');
      });
    });
  });
});
