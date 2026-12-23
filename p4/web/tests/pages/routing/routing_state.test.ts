import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeviceRouting } from '../../../src/api/types';
import { draftFromState } from '../../../src/pages/routing/logic';
import {
  discard,
  edit,
  loadRouting,
  resetRouting,
  routingState,
  save,
} from '../../../src/pages/routing/routing_state';
import { status } from '../../../src/state/board';
import { operation, resetOperation } from '../../../src/state/operation';
import { BGP_STATE, rt } from './fixtures';

const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code });
let board: DeviceRouting;
let put: (body: Record<string, unknown>) => Response | Promise<Response>;
let get: () => Response | Promise<Response>;
let fetchMock: ReturnType<typeof vi.fn>;

const calls = (method: string) =>
  fetchMock.mock.calls.filter(
    (c) => ((c[1] as RequestInit | undefined)?.method ?? 'GET') === method,
  );
const putBodies = () => calls('PUT').map((c) => JSON.parse(String((c[1] as RequestInit).body)));

beforeEach(() => {
  vi.useFakeTimers();
  resetRouting();
  resetOperation();
  board = BGP_STATE;
  status.value = {
    mode: 'BR_RUNNING',
    app: { version: '0.7.0', slot: 0 },
    zigbee_channel: null,
    otbr_channel: 'builtin-c6',
    thread: null,
  };
  get = () => json(board);
  put = (body) => {
    board = { ...board, ...(body as Partial<DeviceRouting>) };
    return json(board);
  };
  fetchMock = vi.fn(async (_path: string, init?: RequestInit) =>
    init?.method === 'PUT' ? put(JSON.parse(String(init.body))) : get(),
  );
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const { routing, saved, draft, errors, line, stale } = routingState;

describe('routing_state', () => {
  describe('loadRouting', () => {
    describe('On an answer', () => {
      it('sets the state, saved and the draft, and resolves true', async () => {
        expect(await loadRouting()).toBe(true);
        expect(routing.value).toEqual(BGP_STATE);
        expect(saved.value).toEqual(draftFromState(BGP_STATE));
        expect(draft.value).toEqual(draftFromState(BGP_STATE));
        expect(stale.value).toBe('');
      });
    });

    describe('On a later answer with a dirty draft', () => {
      it('keeps the draft', async () => {
        await loadRouting();
        edit((d) => ({ ...d, hold_time: '30' }));
        board = rt(BGP_STATE, { announce_ula: false });
        await loadRouting();
        expect(draft.value?.hold_time).toBe('30');
        expect(saved.value?.announce_ula).toBe(false);
      });
    });

    describe('On a failure', () => {
      it('says the state could not be read and keeps the last values', async () => {
        await loadRouting();
        get = () => json({ error: 'internal', detail: 'out of memory' }, 500);
        expect(await loadRouting()).toBe(false);
        expect(stale.value).toBe(
          'The routing state could not be read: Request failed (HTTP 500): out of memory',
        );
        expect(routing.value).toEqual(BGP_STATE);
      });

      it('has its own text for no answer', async () => {
        get = () => Promise.reject(new TypeError('dropped'));
        await loadRouting();
        expect(stale.value).toBe('The routing state could not be read: no answer from the board.');
      });
    });

    describe('On 503 while the radio gate applies', () => {
      it('leaves the line empty (the gate says why)', async () => {
        status.value = {
          ...(status.value as NonNullable<typeof status.value>),
          otbr_channel: null,
        };
        get = () => json({ error: 'not_started', detail: 'routing is not running' }, 503);
        expect(await loadRouting()).toBe(false);
        expect(stale.value).toBe('');
      });
    });

    describe('On 503 with Thread up', () => {
      it('says the state could not be read', async () => {
        get = () => json({ error: 'not_started', detail: 'routing is not running' }, 503);
        await loadRouting();
        expect(stale.value).toBe(
          'The routing state could not be read: Not available now: routing is not running',
        );
      });
    });
  });

  describe('edit', () => {
    it('changes the draft and clears the named error', async () => {
      await loadRouting();
      errors.value = { hold: 'x', asn: 'y' };
      edit((d) => ({ ...d, hold_time: '30' }), 'hold');
      expect(draft.value?.hold_time).toBe('30');
      expect(errors.value).toEqual({ asn: 'y' });
    });

    it('does nothing before the first answer or while an operation runs', async () => {
      edit((d) => ({ ...d, hold_time: '30' }));
      expect(draft.value).toBeNull();
      await loadRouting();
      const p = save();
      edit((d) => ({ ...d, hold_time: '31' }));
      await p;
      expect(draft.value?.hold_time).toBe('90');
    });
  });

  describe('discard', () => {
    it('puts the saved settings back and clears errors and the line', async () => {
      await loadRouting();
      edit((d) => ({ ...d, method: 'ripng' }));
      errors.value = { method: 'x' };
      line.value = { text: 'old', tone: 'error' };
      discard();
      expect(draft.value).toEqual(saved.value);
      expect(errors.value).toEqual({});
      expect(line.value.text).toBe('');
    });
  });

  describe('save', () => {
    describe('On 200', () => {
      it('sends the whole body, adopts the answer and says saved', async () => {
        await loadRouting();
        edit((d) => ({ ...d, method: 'ripng' }));
        await save();
        expect(putBodies()).toHaveLength(1);
        expect(putBodies()[0].method).toBe('ripng');
        expect(putBodies()[0].bgp.local_asn).toBe(4200000001);
        expect(saved.value?.method).toBe('ripng');
        expect(draft.value).toEqual(saved.value);
        expect(line.value).toEqual({
          text: 'Saved. The board uses the new settings now.',
          tone: 'plain',
        });
        expect(operation.value).toBeNull();
      });
    });

    describe('On 400 naming a field', () => {
      it("sets that field's error; the line stays empty; the draft stays", async () => {
        await loadRouting();
        edit((d) => ({ ...d, omr_prefix: 'fe80::/64' }));
        put = () => json({ error: 'invalid_request', detail: 'omr.prefix' }, 400);
        await save();
        expect(errors.value.omr).toContain('/64');
        expect(errors.value.asn).toBeUndefined();
        expect(line.value.text).toBe('');
        expect(draft.value?.omr_prefix).toBe('fe80::/64');
      });
    });

    describe('On 400 naming a bgp field while another method is picked', () => {
      it('says to pick BGP to fix them', async () => {
        await loadRouting();
        edit((d) => ({ ...d, method: 'ripng' }));
        put = () => json({ error: 'invalid_request', detail: 'bgp.local_asn' }, 400);
        await save();
        expect(line.value).toEqual({
          text: 'BGP settings: Enter an ASN from 1 to 4294967295, not 23456. Pick BGP to fix them.',
          tone: 'error',
        });
      });
    });

    describe('On 400 naming no known field', () => {
      it('shows errorMessage with the detail', async () => {
        await loadRouting();
        edit((d) => ({ ...d, method: 'ripng' }));
        put = () => json({ error: 'invalid_request', detail: 'omr.mode' }, 400);
        await save();
        expect(line.value).toEqual({ text: 'Request failed (HTTP 400): omr.mode', tone: 'error' });
        expect(errors.value).toEqual({});
      });
    });

    describe('On 500 no_memory', () => {
      it('shows the error and reads /device/routing again at once', async () => {
        await loadRouting();
        edit((d) => ({ ...d, method: 'ripng' }));
        put = () => {
          board = rt(board, { method: 'ripng' });
          return json({ error: 'no_memory', detail: 'out of memory' }, 500);
        };
        const gets = calls('GET').length;
        await save();
        expect(line.value.tone).toBe('error');
        expect(calls('GET').length).toBe(gets + 1);
        expect(saved.value?.method).toBe('ripng');
      });
    });

    describe('On no answer within 10 s', () => {
      it('shows the error and releases the lock', async () => {
        await loadRouting();
        edit((d) => ({ ...d, method: 'ripng' }));
        fetchMock.mockImplementation(async (_p: string, init?: RequestInit) => {
          if (init?.method !== 'PUT') return get();
          return new Promise<Response>((_res, rej) => {
            init.signal?.addEventListener('abort', () =>
              rej(new DOMException('aborted', 'AbortError')),
            );
          });
        });
        const p = save();
        await vi.advanceTimersByTimeAsync(9999);
        expect(operation.value).not.toBeNull();
        await vi.advanceTimersByTimeAsync(1);
        await p;
        expect(line.value).toEqual({
          text: 'No answer from the board (the connection was closed or it is rebooting).',
          tone: 'error',
        });
        expect(operation.value).toBeNull();
      });
    });

    describe('On a GET that was sent before the save and answers after it', () => {
      it('is dropped', async () => {
        await loadRouting();
        let release: (r: Response) => void = () => {};
        get = () => new Promise<Response>((resolve) => (release = resolve));
        const stalePoll = loadRouting();
        get = () => json(board);
        edit((d) => ({ ...d, method: 'ripng' }));
        await save();
        release(json(BGP_STATE));
        await stalePoll;
        expect(saved.value?.method).toBe('ripng');
      });
    });

    describe('On nothing loaded or another operation running', () => {
      it('sends nothing', async () => {
        await save();
        expect(calls('PUT')).toHaveLength(0);
      });
    });
  });
});
