import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RouterBans } from '../../../src/api/types';
import {
  addBan,
  bansState,
  loadBans,
  removeBan,
  resetBans,
} from '../../../src/pages/router_bans/bans_state';
import { holdOperation, operation, resetOperation } from '../../../src/state/operation';
import { json } from '../network/fixtures';
import { EMPTY, FULL, IN_FORCE, NOT_LEADER } from './fixtures';

const PATH = '/device/thread/router_bans';
const ADDR = 'f4ce36a1b2c3d4e5';

let fetchMock: ReturnType<typeof vi.fn>;
let getAnswer: () => Response | Promise<Response>;
let postAnswer: (body: Record<string, unknown>) => Response | Promise<Response>;
let deleteAnswer: (ext: string) => Response | Promise<Response>;

const calls = (method: string) =>
  fetchMock.mock.calls.filter(
    (c) => ((c[1] as RequestInit | undefined)?.method ?? 'GET') === method,
  );
const postBodies = () => calls('POST').map((c) => JSON.parse(String((c[1] as RequestInit).body)));
const errorResponse = (error: string, code: number, extra: Record<string, unknown> = {}) =>
  json({ error, ...extra }, code);

beforeEach(() => {
  resetBans();
  resetOperation();
  getAnswer = () => json(IN_FORCE);
  postAnswer = () => json(IN_FORCE, 201);
  deleteAnswer = () => new Response(null, { status: 204 });
  fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    if (path === PATH && method === 'GET') return getAnswer();
    if (path === PATH && method === 'POST') return postAnswer(JSON.parse(String(init?.body)));
    if (path.startsWith(`${PATH}/`) && method === 'DELETE')
      return deleteAnswer(path.slice(PATH.length + 1));
    return json({ error: 'not_found' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('router_bans/bans_state', () => {
  describe('loadBans', () => {
    describe('On 200 with a readable body', () => {
      it('list holds it, readError is false, returns true', async () => {
        bansState.readError.value = true;
        expect(await loadBans()).toBe(true);
        expect(bansState.list.value).toEqual(IN_FORCE);
        expect(bansState.readError.value).toBe(false);
      });
    });

    describe('On a failed request or an unreadable body', () => {
      it('list keeps its last value, readError is true, returns false', async () => {
        await loadBans();
        getAnswer = () => errorResponse('internal', 500);
        expect(await loadBans()).toBe(false);
        expect(bansState.list.value).toEqual(IN_FORCE);
        expect(bansState.readError.value).toBe(true);
        getAnswer = () => json({ nothing: 1 });
        expect(await loadBans()).toBe(false);
        expect(bansState.list.value).toEqual(IN_FORCE);
        expect(bansState.readError.value).toBe(true);
      });
    });

    describe('On 404', () => {
      it('missing is true, list is null, returns true, and later calls send nothing', async () => {
        await loadBans();
        getAnswer = () => errorResponse('not_found', 404);
        expect(await loadBans()).toBe(true);
        expect(bansState.missing.value).toBe(true);
        expect(bansState.list.value).toBeNull();
        expect(bansState.readError.value).toBe(false);
        fetchMock.mockClear();
        expect(await loadBans()).toBe(true);
        expect(fetchMock).not.toHaveBeenCalled();
      });
    });

    describe('On an add or remove in flight', () => {
      it('sends nothing and returns true', async () => {
        await loadBans();
        let release: (r: Response) => void = () => {};
        postAnswer = () => new Promise<Response>((resolve) => (release = resolve));
        const adding = addBan(ADDR);
        await vi.waitFor(() => expect(calls('POST')).toHaveLength(1));
        const gets = calls('GET').length;
        expect(await loadBans()).toBe(true);
        expect(calls('GET')).toHaveLength(gets);
        release(json(IN_FORCE, 201));
        await adding;
      });
    });

    describe('On a poll answer older than the last change', () => {
      it('the answer is dropped', async () => {
        let release: (r: Response) => void = () => {};
        getAnswer = () => new Promise<Response>((resolve) => (release = resolve));
        const polling = loadBans();
        await vi.waitFor(() => expect(calls('GET')).toHaveLength(1));
        postAnswer = () => json(NOT_LEADER, 201);
        await addBan(ADDR);
        expect(bansState.list.value).toEqual(NOT_LEADER);
        release(json(IN_FORCE));
        expect(await polling).toBe(true);
        expect(bansState.list.value).toEqual(NOT_LEADER);
      });
    });
  });

  describe('addBan', () => {
    describe('On an address that normalAddress refuses', () => {
      it('sends nothing; line is "Enter 16 hex digits." in the error tone', async () => {
        expect(await addBan('f4ce36')).toBe(false);
        expect(fetchMock).not.toHaveBeenCalled();
        expect(bansState.line.value).toEqual({ text: 'Enter 16 hex digits.', tone: 'error' });
      });
    });

    describe('On 201 or 200', () => {
      it("list holds the reply's list; line is addedText() in the plain tone; returns true", async () => {
        expect(await addBan(ADDR)).toBe(true);
        expect(bansState.list.value).toEqual(IN_FORCE);
        expect(bansState.line.value).toEqual({ text: 'Banned.', tone: 'plain' });
        postAnswer = () => json({ ...EMPTY, released: true }, 200);
        expect(await addBan(ADDR, { release: true })).toBe(true);
        expect(bansState.list.value).toEqual({ ...EMPTY, released: true, bans: [] });
        expect(bansState.line.value).toEqual({ text: 'Banned and demoted.', tone: 'plain' });
      });

      it('a server reason is kept as text, not markup', async () => {
        postAnswer = () => json({ ...IN_FORCE, released: false, detail: '<b>x</b>' }, 201);
        await addBan(ADDR, { release: true });
        expect(bansState.line.value).toEqual({
          text: 'Banned. Not demoted: <b>x</b>',
          tone: 'plain',
        });
      });
    });

    describe('On release with a router id', () => {
      it('the body carries ext_address, release true and router_id', async () => {
        await addBan('F4:CE:36:A1:B2:C3:D4:E5', { release: true, routerId: 12 });
        expect(postBodies()).toEqual([{ ext_address: ADDR, release: true, router_id: 12 }]);
      });
    });

    describe('On release without a router id', () => {
      it('the body carries ext_address and release true, no router_id', async () => {
        await addBan(ADDR, { release: true });
        expect(postBodies()).toEqual([{ ext_address: ADDR, release: true }]);
      });
    });

    describe('On a refusal', () => {
      it('line is refusalText() in the error tone; list unchanged; returns false', async () => {
        await loadBans();
        postAnswer = () => errorResponse('list_full', 409);
        expect(await addBan(ADDR)).toBe(false);
        expect(bansState.line.value).toEqual({ text: 'The list is full (16).', tone: 'error' });
        expect(bansState.list.value).toEqual(IN_FORCE);
        postAnswer = () => errorResponse('invalid_config', 400, { field: 'ext_address' });
        expect(await addBan(ADDR)).toBe(false);
        expect(bansState.line.value).toEqual({
          text: "This is the board's own address.",
          tone: 'error',
        });
      });

      it('names the capacity of the list it holds', async () => {
        getAnswer = () => json({ ...FULL, capacity: 8 });
        await loadBans();
        postAnswer = () => errorResponse('list_full', 409);
        await addBan(ADDR);
        expect(bansState.line.value.text).toBe('The list is full (8).');
      });
    });

    describe('On another operation running', () => {
      it('sends nothing and returns false', async () => {
        const hold = holdOperation('Install');
        expect(await addBan(ADDR)).toBe(false);
        expect(fetchMock).not.toHaveBeenCalled();
        hold?.release();
      });
    });

    describe('While it runs', () => {
      it('holds the operation lock as "Router bans" and busy, and lets both go after', async () => {
        let release: (r: Response) => void = () => {};
        postAnswer = () => new Promise<Response>((resolve) => (release = resolve));
        const adding = addBan(ADDR);
        await vi.waitFor(() => expect(calls('POST')).toHaveLength(1));
        expect(operation.value?.label).toBe('Router bans');
        expect(bansState.busy.value).toBe(true);
        release(json(IN_FORCE, 201));
        await adding;
        expect(operation.value).toBeNull();
        expect(bansState.busy.value).toBe(false);
      });
    });
  });

  describe('removeBan', () => {
    describe('On 204', () => {
      it('the entry leaves list at once and the list is read again; line is "Removed."', async () => {
        await loadBans();
        let release: (r: Response) => void = () => {};
        const afterRemove: RouterBans = { ...IN_FORCE, bans: IN_FORCE.bans.slice(1) };
        getAnswer = () => new Promise<Response>((resolve) => (release = resolve));
        const removing = removeBan(ADDR);
        await vi.waitFor(() => expect(calls('GET')).toHaveLength(2));
        expect(bansState.list.value?.bans.map((b) => b.ext_address)).toEqual(['0011223344556677']);
        release(json(afterRemove));
        expect(await removing).toBe(true);
        expect(bansState.list.value).toEqual(afterRemove);
        expect(bansState.line.value).toEqual({ text: 'Removed.', tone: 'plain' });
        expect(calls('DELETE')[0]?.[0]).toBe(`${PATH}/${ADDR}`);
      });
    });

    describe('On a poll answer older than the remove', () => {
      it('the answer is dropped and the removed entry does not come back', async () => {
        await loadBans();
        let release: (r: Response) => void = () => {};
        getAnswer = () => new Promise<Response>((resolve) => (release = resolve));
        const polling = loadBans();
        await vi.waitFor(() => expect(calls('GET')).toHaveLength(2));
        const afterRemove: RouterBans = { ...IN_FORCE, bans: IN_FORCE.bans.slice(1) };
        // The remove's own read answers at once with the list without the entry.
        const pollRelease = release;
        getAnswer = () => json(afterRemove);
        await removeBan(ADDR);
        expect(bansState.list.value).toEqual(afterRemove);
        // The old poll answers late with the entry still in it.
        pollRelease(json(IN_FORCE));
        expect(await polling).toBe(true);
        expect(bansState.list.value).toEqual(afterRemove);
      });
    });

    describe('On 404 unknown_ban', () => {
      it('the list is read again; no error line', async () => {
        await loadBans();
        deleteAnswer = () => errorResponse('unknown_ban', 404);
        getAnswer = () => json(EMPTY);
        expect(await removeBan(ADDR)).toBe(true);
        expect(calls('GET')).toHaveLength(2);
        expect(bansState.list.value).toEqual(EMPTY);
        expect(bansState.line.value.tone).toBe('plain');
        expect(bansState.line.value.text).toBe('');
        expect(bansState.missing.value).toBe(false);
      });
    });

    describe('On another failure', () => {
      it('line is errorMessage() in the error tone; list unchanged', async () => {
        await loadBans();
        deleteAnswer = () => errorResponse('storage_failed', 500);
        expect(await removeBan(ADDR)).toBe(false);
        expect(bansState.line.value).toEqual({
          text: 'Request failed (HTTP 500): storage_failed',
          tone: 'error',
        });
        expect(bansState.list.value).toEqual(IN_FORCE);
        expect(calls('GET')).toHaveLength(1);
      });
    });

    describe('On another operation running', () => {
      it('sends nothing and returns false', async () => {
        const hold = holdOperation('Install');
        expect(await removeBan(ADDR)).toBe(false);
        expect(fetchMock).not.toHaveBeenCalled();
        hold?.release();
      });
    });
  });

  describe('resetBans', () => {
    describe('Always', () => {
      it('every signal is back to its first value, and a pending answer is dropped', async () => {
        let release: (r: Response) => void = () => {};
        getAnswer = () => new Promise<Response>((resolve) => (release = resolve));
        const polling = loadBans();
        await vi.waitFor(() => expect(calls('GET')).toHaveLength(1));
        bansState.line.value = { text: 'x', tone: 'error' };
        bansState.readError.value = true;
        bansState.missing.value = true;
        resetBans();
        expect(bansState.list.value).toBeNull();
        expect(bansState.readError.value).toBe(false);
        expect(bansState.missing.value).toBe(false);
        expect(bansState.line.value).toEqual({ text: '', tone: 'plain' });
        expect(bansState.busy.value).toBe(false);
        release(json(IN_FORCE));
        await polling;
        expect(bansState.list.value).toBeNull();
      });
    });
  });
});
