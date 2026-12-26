import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onLostWrite } from '../../../src/api/client';
import {
  changeState,
  clearSecrets,
  closeOwnDataset,
  formNetwork,
  joinDataset,
  joinScanned,
  readOwnDataset,
  resetChange,
  runScan,
} from '../../../src/pages/network/change_state';
import { resetLeader } from '../../../src/pages/network/leader_state';
import { resetNetwork } from '../../../src/pages/network/network_state';
import { status } from '../../../src/state/board';
import { operation, resetOperation } from '../../../src/state/operation';
import { gui, json, STATUS } from './fixtures';

type Route = (init?: RequestInit) => Response | Promise<Response>;
let routes: Record<string, Route>;
let role: string;
let fetchMock: ReturnType<typeof vi.fn>;

/** The options of the first call to `path` with `method`. */
const init = (path: string, method: string) => sent(path, method)[0]?.[1] as RequestInit;
const sent = (path: string, method: string) =>
  fetchMock.mock.calls.filter(
    (c) => c[0] === path && ((c[1] as RequestInit | undefined)?.method ?? 'GET') === method,
  );
const body = (path: string, method: string) =>
  (sent(path, method)[0]?.[1] as RequestInit | undefined)?.body;

const SCAN = [{ id: 0, nn: 'Other', ch: 20, pi: '0xbeef', ep: 'dead00beef00cafe', ri: -61 }];
const KEY = '00112233445566778899aabbccddeeff';
const HEX = '0e080000000000010000';
const FORM = {
  networkName: 'New',
  networkKey: KEY,
  panId: '0x1a2b',
  channel: '26',
  extPanId: '5965b57e30c0def4',
};

beforeEach(() => {
  vi.useFakeTimers();
  resetChange();
  resetNetwork();
  resetLeader();
  resetOperation();
  status.value = STATUS;
  role = 'detached';
  routes = {
    '/available_network': () => json(gui(SCAN)),
    '/join_network': () => json(gui('successful')),
    '/form_network': () => json(gui('successful')),
    '/node/state': (init) => (init?.method === 'PUT' ? json(null) : json(role)),
    '/node/dataset/active': (init) =>
      init?.method === 'PUT' ? json(null, 200) : new Response('0E08AABB', { status: 200 }),
    '/device/status': () =>
      json({ ...STATUS, thread: { ...STATUS.thread, network_name: 'Other', role } }),
    '/get_properties': () => json(gui({})),
    '/ipaddr': () => json(gui([])),
    '/device/names': () => json({}),
    '/device/thread': () => json({}),
    '/node': () => json({}),
  };
  fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
    const route = routes[path];
    return route ? route(init) : json({ error: 'not_found' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const s = changeState;

describe('change_state', () => {
  describe('runScan', () => {
    describe('On a result with networks', () => {
      it("shows the rows in the board's order and the count; the lock is free again", async () => {
        const done = runScan();
        expect(s.scan.value.kind).toBe('scanning');
        expect(s.scanLine.value.text).toBe('Scanning for Thread networks...');
        expect(operation.value).not.toBeNull();
        await done;
        expect(s.scan.value).toEqual({
          kind: 'rows',
          rows: [
            {
              id: 0,
              name: 'Other',
              channel: 20,
              panId: '0xbeef',
              extPanId: 'dead00beef00cafe',
              signal: '-61 dBm',
            },
          ],
        });
        expect(s.scanLine.value).toEqual({ text: 'Found 1 network(s)', tone: 'plain' });
        expect(operation.value).toBeNull();
      });
    });

    describe('On a result with none', () => {
      it('says found 0', async () => {
        routes['/available_network'] = () => json(gui([]));
        await runScan();
        expect(s.scan.value).toEqual({ kind: 'rows', rows: [] });
        expect(s.scanLine.value.text).toBe('Found 0 network(s)');
      });
    });

    describe('On an error reply', () => {
      it('says the scan failed with the message', async () => {
        routes['/available_network'] = () =>
          json({ error: 1, result: null, message: 'Networks: Failure' });
        await runScan();
        expect(s.scan.value).toEqual({ kind: 'problem', text: 'Scan failed' });
        expect(s.scanLine.value).toEqual({ text: 'Scan failed: Networks: Failure', tone: 'error' });
      });

      it('names the refusal for a capture', async () => {
        routes['/available_network'] = () =>
          json({ error: 13, result: 'failed', message: 'sniffer active' }, 409);
        await runScan();
        expect(s.scanLine.value.text).toBe('Scan failed: The board is busy (sniffer active).');
      });
    });

    describe('On no answer within 35 s', () => {
      it('says the scan got no answer; the lock is released', async () => {
        routes['/available_network'] = (init) =>
          new Promise<Response>((_res, rej) => {
            init?.signal?.addEventListener('abort', () =>
              rej(new DOMException('aborted', 'AbortError')),
            );
          });
        const done = runScan();
        await vi.advanceTimersByTimeAsync(34999);
        expect(operation.value).not.toBeNull();
        await vi.advanceTimersByTimeAsync(1);
        await done;
        expect(s.scan.value).toEqual({ kind: 'problem', text: 'No answer' });
        expect(s.scanLine.value).toEqual({
          text: 'The scan got no answer from the board. Try again in a moment.',
          tone: 'error',
        });
        expect(operation.value).toBeNull();
      });
    });
  });

  describe('joinScanned', () => {
    describe('On a refused join (HTTP 200 with an error)', () => {
      it('says the join failed with the message and releases the lock', async () => {
        routes['/join_network'] = () =>
          json({ error: 7, result: 'failed', message: 'Error: Invalid Network Key' });
        await joinScanned(0, KEY, { name: 'Other', channel: 20 });
        expect(JSON.parse(String(body('/join_network', 'POST')))).toEqual({
          index: 0,
          credentialType: 'networkKeyType',
          networkKey: KEY,
          pskd: '',
        });
        expect(s.joinLine.value).toEqual({
          text: 'Join failed: Error: Invalid Network Key',
          tone: 'error',
        });
        expect(operation.value).toBeNull();
      });
    });

    describe('On acceptance and an attached role', () => {
      it('shows the progress, then the network by name, and clears the scan list', async () => {
        await runScan();
        const done = joinScanned(0, KEY, { name: 'Other', channel: 20 });
        await vi.advanceTimersByTimeAsync(0);
        expect(s.joinLine.value.text).toBe('Request accepted — attaching to network...');
        await vi.advanceTimersByTimeAsync(2000);
        expect(s.joinLine.value.text).toBe('Attaching to network... (detached)');
        expect(operation.value).not.toBeNull();
        role = 'child';
        await vi.advanceTimersByTimeAsync(2000);
        await done;
        expect(s.joinLine.value).toEqual({ text: 'Joined Other as child.', tone: 'plain' });
        expect(s.scan.value).toEqual({ kind: 'idle' });
        expect(operation.value).toBeNull();
        expect(sent('/get_properties', 'GET').length).toBeGreaterThan(0);
      });
    });

    describe('On acceptance and no attached role in 60 s', () => {
      it('says it timed out and releases the lock', async () => {
        const done = joinScanned(0, KEY, { name: 'Other', channel: 20 });
        await vi.advanceTimersByTimeAsync(60000);
        await done;
        expect(s.joinLine.value).toEqual({
          text: 'Timed out — the board may still be trying to attach',
          tone: 'error',
        });
        expect(operation.value).toBeNull();
      });
    });

    describe('On Thread stopping during the attach wait', () => {
      it('ends with its own line and releases the lock', async () => {
        const done = joinScanned(0, KEY, { name: 'Other', channel: 20 });
        await vi.advanceTimersByTimeAsync(2000);
        status.value = { ...STATUS, mode: 'SNIFFER', thread: null };
        await vi.advanceTimersByTimeAsync(2000);
        await done;
        expect(s.joinLine.value).toEqual({
          text: 'Thread stopped before the board attached.',
          tone: 'error',
        });
        expect(operation.value).toBeNull();
      });
    });
  });

  describe('joinDataset', () => {
    const target = { name: 'Other', channel: 20, panId: '0xbeef' };

    describe('On success with Thread running', () => {
      it('stores the dataset as text, does not enable, waits and names the network', async () => {
        s.datasetText.value = HEX;
        const done = joinDataset(HEX, target);
        await vi.advanceTimersByTimeAsync(0);
        const put = sent('/node/dataset/active', 'PUT')[0]?.[1] as RequestInit;
        expect(put.body).toBe(HEX);
        expect(put.headers).toEqual({ 'Content-Type': 'text/plain' });
        expect(sent('/node/state', 'PUT')).toHaveLength(0);
        expect(s.datasetLine.value.text).toBe('Dataset stored — attaching...');
        role = 'router';
        await vi.advanceTimersByTimeAsync(2000);
        await done;
        expect(s.datasetLine.value).toEqual({ text: 'Joined Other as router.', tone: 'plain' });
        expect(s.datasetText.value).toBe('');
      });
    });

    describe('On Thread off', () => {
      it('enables Thread after storing', async () => {
        role = 'disabled';
        const done = joinDataset(HEX, target);
        await vi.advanceTimersByTimeAsync(0);
        expect(body('/node/state', 'PUT')).toBe('"enable"');
        role = 'leader';
        await vi.advanceTimersByTimeAsync(2000);
        await done;
      });
    });

    describe('On each failing step', () => {
      it('dataset refused: the board rejected the dataset', async () => {
        routes['/node/dataset/active'] = () => json({ ErrorMessage: 'bad' }, 400);
        await joinDataset(HEX, target);
        expect(s.datasetLine.value).toEqual({
          text: 'The board rejected the dataset.',
          tone: 'error',
        });
        expect(operation.value).toBeNull();
      });

      it('state not read', async () => {
        routes['/node/state'] = () => json({ ErrorMessage: 'x' }, 503);
        await joinDataset(HEX, target);
        expect(s.datasetLine.value.text).toBe('The radio is not available. See the Radios page.');
      });

      it('enable refused', async () => {
        role = 'disabled';
        routes['/node/state'] = (init) => (init?.method === 'PUT' ? json({}, 409) : json(role));
        await joinDataset(HEX, target);
        expect(s.datasetLine.value.text).toBe(
          'The dataset is stored, but Thread could not start (HTTP 409). Retry, or reboot the board.',
        );
      });

      it('enable lost while the login ended: does not say that it was refused', async () => {
        onLostWrite(async () => true);
        role = 'disabled';
        routes['/node/state'] = (init) => {
          if (init?.method === 'PUT') throw new TypeError('down');
          return json(role);
        };
        await joinDataset(HEX, target);
        onLostWrite(async () => false);
        expect(s.datasetLine.value.text).toContain('the connection was lost');
      });
    });

    describe('On no attached role in 60 s', () => {
      it('says it timed out', async () => {
        const done = joinDataset(HEX, target);
        await vi.advanceTimersByTimeAsync(60000);
        await done;
        expect(s.datasetLine.value).toEqual({
          text: "Timed out — check the board's state",
          tone: 'error',
        });
      });
    });
  });

  describe('formNetwork', () => {
    describe('On a refusal', () => {
      it('says the formation failed with the message', async () => {
        routes['/form_network'] = () =>
          json({ error: 7, result: 'failed', message: 'Error: Invalid Channel' });
        await formNetwork(FORM);
        expect(s.formLine.value).toEqual({
          text: 'Formation failed: Error: Invalid Channel',
          tone: 'error',
        });
      });
    });

    describe('On success', () => {
      it('sends the body with the channel as a number and names the role', async () => {
        const done = formNetwork(FORM);
        await vi.advanceTimersByTimeAsync(0);
        expect(JSON.parse(String(body('/form_network', 'POST')))).toEqual({
          networkName: 'New',
          networkKey: KEY,
          panId: '0x1a2b',
          channel: 26,
          extPanId: '5965b57e30c0def4',
        });
        expect(s.formLine.value.text).toBe('Request accepted — forming network...');
        await vi.advanceTimersByTimeAsync(2000);
        expect(s.formLine.value.text).toBe('Forming network... (detached)');
        role = 'leader';
        await vi.advanceTimersByTimeAsync(2000);
        await done;
        expect(s.formLine.value).toEqual({ text: 'Network formed — role: leader', tone: 'plain' });
        expect(operation.value).toBeNull();
      });
    });

    describe('On no attached role in 40 s', () => {
      it('says it timed out', async () => {
        const done = formNetwork(FORM);
        await vi.advanceTimersByTimeAsync(40000);
        await done;
        expect(s.formLine.value).toEqual({
          text: "Timed out — check the board's state",
          tone: 'error',
        });
      });
    });
  });

  describe('readOwnDataset', () => {
    it('reads it as text and says where to paste it', async () => {
      const done = readOwnDataset();
      expect(s.ownDataset.value.line).toBe('Reading...');
      await done;
      expect(s.ownDataset.value).toEqual({
        text: '0E08AABB',
        shown: false,
        line: 'Copy this into "Join with dataset" on the other board.',
      });
      expect(init('/node/dataset/active', 'GET').headers).toEqual({
        Accept: 'text/plain',
      });
    });

    it('says so when the board has no network', async () => {
      routes['/node/dataset/active'] = () => new Response(null, { status: 204 });
      await readOwnDataset();
      expect(s.ownDataset.value).toEqual({
        text: '',
        shown: false,
        line: 'This board has no network yet.',
      });
    });

    it('shows the refusal and keeps the box empty', async () => {
      routes['/node/dataset/active'] = () => json({ ErrorMessage: 'x' }, 503);
      await readOwnDataset();
      expect(s.ownDataset.value.text).toBe('');
      expect(s.ownDataset.value.line).toBe('The Thread network is not running (x).');
    });
  });

  describe('closeOwnDataset and clearSecrets', () => {
    it('empty the own-dataset box and the pasted dataset', async () => {
      await readOwnDataset();
      closeOwnDataset();
      expect(s.ownDataset.value).toEqual({ text: '', shown: false, line: '' });
      await readOwnDataset();
      s.datasetText.value = HEX;
      clearSecrets();
      expect(s.ownDataset.value.text).toBe('');
      expect(s.datasetText.value).toBe('');
    });
  });
});
