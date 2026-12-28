import { h, render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onLostWrite, onUnauthorized, request } from '../../src/api/client';
import { CAPTURE_KEYS } from '../../src/lib/capture_storage';
import {
  auth,
  changeLogin,
  login,
  logout,
  logoutNotStored,
  pageHeld,
  refreshAuth,
  startAuth,
} from '../../src/state/auth';
import { reachable, status } from '../../src/state/board';
import { holdLeaving, onPageDropped } from '../../src/state/leave';
import { locked } from '../../src/state/lock';

const json = (body: unknown, code = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status: code, headers });
const OFF = { enabled: false, authenticated: false, scope: null };
const NEEDED = { enabled: true, authenticated: false, scope: null };
const LOGGED_IN = { enabled: true, authenticated: true, scope: 'admin' as const };
const down = () => {
  throw new TypeError('down');
};

type Route = () => Response | Promise<Response>;
let routes: Record<string, Route>;
let fetchMock: ReturnType<typeof vi.fn>;
let stop: () => void = () => {};
let reload: ReturnType<typeof vi.spyOn>;
/** What was left in the document when the page was loaded anew. */
let atReload: string | null;

const count = (path: string) => fetchMock.mock.calls.filter((c) => c[0] === path).length;
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  routes = {
    '/auth/state': () => json(NEEDED),
    '/auth/login': () => json({ status: 'ok' }),
    '/auth/logout': () => new Response(null, { status: 204 }),
    '/device/status': () => json({ mode: 'BR_RUNNING' }),
  };
  fetchMock = vi.fn(async (path: string) => {
    const route = routes[path];
    return route ? route() : json({ error: 'not_found' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  atReload = null;
  reload = vi.spyOn(location, 'reload').mockImplementation(() => {
    atReload = document.body.innerHTML;
  });
  localStorage.clear();
  sessionStorage.clear();
  auth.value = null;
  locked.value = false;
  pageHeld.value = false;
  status.value = null;
  reachable.value = true;
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
});
afterEach(async () => {
  stop();
  stop = () => {};
  vi.useRealTimers();
  await settle();
  onUnauthorized(() => {});
  onLostWrite(async () => false);
  auth.value = null;
  locked.value = false;
  pageHeld.value = false;
  status.value = null;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** A page with something fetched and something typed. */
function mountPage(): void {
  document.body.innerHTML = '<div id="app"></div>';
  render(
    h('main', null, 'shown secret', h('input', { value: 'typed secret' })),
    document.getElementById('app') as HTMLElement,
  );
}
/** Another tab logs out: its write to localStorage reaches this one as an event. */
function logoutElsewhere(): void {
  localStorage.setItem('otbr.logout', 'elsewhere');
}
const storageEvent = (key: string) => window.dispatchEvent(new StorageEvent('storage', { key }));
const pageShow = (persisted: boolean) =>
  window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted }));

describe('auth', () => {
  describe('refreshAuth', () => {
    describe('on an answer of GET /auth/state', () => {
      it.each([
        [OFF, false],
        [NEEDED, true],
        [LOGGED_IN, false],
      ])('auth holds %o; locked is %s', async (state, lock) => {
        routes['/auth/state'] = () => json(state);
        await refreshAuth();
        expect(auth.value).toEqual(state);
        expect(locked.value).toBe(lock);
      });

      it('unlocks a locked UI when the login was turned off', async () => {
        locked.value = true;
        routes['/auth/state'] = () => json(OFF);
        await refreshAuth();
        expect(locked.value).toBe(false);
      });
    });

    describe('on a 404 (older firmware), no answer, or one that makes no sense', () => {
      it.each<[string, Route]>([
        ['404', () => json({ error: 'not_found' }, 404)],
        ['no answer', down],
        ['another body', () => json({ enabled: 'yes' })],
      ])('%s: auth stays unknown and the UI is not locked', async (_name, route) => {
        routes['/auth/state'] = route;
        await refreshAuth();
        expect(auth.value).toBeNull();
        expect(locked.value).toBe(false);
      });

      it('no answer leaves a locked UI locked', async () => {
        await refreshAuth();
        routes['/auth/state'] = down;
        await refreshAuth();
        expect(locked.value).toBe(true);
      });
    });

    describe('on an answer that is older than a login', () => {
      it('does not lock again', async () => {
        let answer: (r: Response) => void = () => {};
        routes['/auth/state'] = () => new Promise<Response>((r) => (answer = r));
        const early = refreshAuth();
        await login('right');
        answer(json(NEEDED));
        await early;
        expect(locked.value).toBe(false);
        expect(auth.value).toEqual(LOGGED_IN);
      });
    });

    describe('on an answer that is older than a logout', () => {
      it('does not unlock again', async () => {
        const answers: ((r: Response) => void)[] = [];
        routes['/auth/state'] = () => new Promise<Response>((r) => answers.push(r));
        const early = refreshAuth();
        await logout();
        answers[0]?.(json(LOGGED_IN));
        await early;
        expect(locked.value).toBe(true);
        expect(auth.value).toEqual(NEEDED);
      });
    });
  });

  describe('login', () => {
    beforeEach(() => {
      locked.value = true;
    });

    describe('on 200', () => {
      it('unlocks and reads the status at once', async () => {
        expect(await login('right')).toBe('');
        expect(locked.value).toBe(false);
        expect(auth.value).toEqual(LOGGED_IN);
        await settle();
        expect(count('/device/status')).toBe(1);
        expect(status.value?.mode).toBe('BR_RUNNING');
      });
    });

    describe('on 401, 429 or no answer', () => {
      it.each<[string, Route, string]>([
        ['401', () => json({ error: 'unauthorized' }, 401), 'Wrong password.'],
        [
          '429',
          () => json({ error: 'too_many_attempts' }, 429, { 'Retry-After': '8' }),
          'Too many wrong passwords. Try again in 8 s.',
        ],
        [
          'no answer',
          down,
          'No answer from the board (the connection was closed or it is rebooting).',
        ],
      ])('%s: stays locked and says why', async (_name, route, text) => {
        routes['/auth/login'] = route;
        expect(await login('x')).toBe(text);
        expect(locked.value).toBe(true);
      });
    });

    describe('on 409 auth_off (the login was turned off meanwhile)', () => {
      it('unlocks, shows no error and reads the state again', async () => {
        routes['/auth/login'] = () => json({ error: 'auth_off' }, 409);
        routes['/auth/state'] = () => json(OFF);
        expect(await login('x')).toBe('');
        expect(locked.value).toBe(false);
        await settle();
        expect(count('/auth/state')).toBe(1);
        expect(auth.value).toEqual(OFF);
      });
    });
  });

  describe('changeLogin', () => {
    describe('on a question from before the change (the poll), sent without the new cookie', () => {
      let answerState: (r: Response) => void;
      let answerPut: (r: Response) => void;
      let changed: Promise<unknown>;
      beforeEach(async () => {
        routes['/auth/state'] = () => json(OFF);
        await refreshAuth();
        routes['/device/auth'] = () => new Promise<Response>((r) => (answerPut = r));
        routes['/auth/state'] = () => new Promise<Response>((r) => (answerState = r));
        changed = changeLogin({ enabled: true, password: 'a new password' });
        void refreshAuth();
        await settle();
      });

      it('its answer during the change does not lock', async () => {
        answerState(json(NEEDED));
        await settle();
        expect(locked.value).toBe(false);
        answerPut(json({ status: 'ok' }));
        await changed;
      });

      it('its answer after the change does not lock, and the next question is a new one', async () => {
        answerPut(json({ status: 'ok' }));
        await changed;
        const early = answerState;
        routes['/auth/state'] = () => json(LOGGED_IN);
        const asked = refreshAuth();
        early(json(NEEDED));
        await asked;
        await settle();
        expect(locked.value).toBe(false);
        expect(auth.value).toEqual(LOGGED_IN);
      });
    });

    describe('on a refusal', () => {
      it('gives it back, and later questions count again', async () => {
        routes['/device/auth'] = () => json({ error: 'already_on' }, 409);
        const r = await changeLogin({ enabled: true, password: 'a new password' });
        expect(r).toMatchObject({ ok: false, error: 'already_on' });
        await refreshAuth();
        expect(auth.value).toEqual(NEEDED);
      });
    });
  });

  describe('logout', () => {
    beforeEach(() => {
      auth.value = LOGGED_IN;
    });

    describe('on success', () => {
      it('empties the page, then loads it anew', async () => {
        mountPage();
        expect(document.body.innerHTML).toContain('secret');
        expect(await logout()).toBe('');
        expect(reload).toHaveBeenCalledTimes(1);
        expect(atReload).toBe('<div id="app"></div>');
        expect(locked.value).toBe(true);
        expect(auth.value).toEqual(NEEDED);
      });

      it('leaves a mark for the other tabs, without anything of the board in it', async () => {
        await logout();
        expect(Object.keys(localStorage)).toEqual(['otbr.logout']);
        expect(localStorage.getItem('otbr.logout')).toMatch(/^\d+$/);
      });

      it('also loads the page anew when the browser refuses localStorage', async () => {
        vi.stubGlobal('localStorage', undefined);
        expect(await logout()).toBe('');
        expect(reload).toHaveBeenCalledTimes(1);
      });
    });

    describe('on a logout that the board could not store', () => {
      it('drops the page and remembers to say it, until the next login', async () => {
        routes['/auth/logout'] = () => json({ error: 'storage_failed', detail: 'x' }, 500);
        routes['/auth/state'] = () => json(NEEDED);
        expect(await logout()).toBe('');
        expect(reload).toHaveBeenCalledTimes(1);
        expect(logoutNotStored()).toBe(true);
        expect(count('/auth/state')).toBe(0);
        routes['/auth/login'] = () => json({ status: 'ok' });
        await login('x');
        expect(logoutNotStored()).toBe(false);
      });
    });

    describe('on a login after such a logout that this tab did not make', () => {
      beforeEach(async () => {
        routes['/auth/logout'] = () => json({ error: 'storage_failed', detail: 'x' }, 500);
        await logout();
        expect(logoutNotStored()).toBe(true);
      });

      it.each<[string, () => Promise<unknown>]>([
        [
          'a login in another tab',
          () => {
            routes['/auth/state'] = () => json(LOGGED_IN);
            return refreshAuth();
          },
        ],
        [
          'the login turned off',
          () => {
            routes['/auth/state'] = () => json(OFF);
            return refreshAuth();
          },
        ],
        [
          'the login turned off, seen by the login form',
          () => {
            routes['/auth/login'] = () => json({ error: 'auth_off' }, 409);
            routes['/auth/state'] = down;
            return login('x');
          },
        ],
      ])('%s: the old logout is not mentioned again', async (_name, unlock) => {
        await unlock();
        expect(locked.value).toBe(false);
        expect(logoutNotStored()).toBe(false);
      });
    });

    describe('on a refusal', () => {
      it('does not lock, keeps the page and says why', async () => {
        mountPage();
        routes['/auth/logout'] = () => json({ error: 'no_memory', detail: 'out of memory' }, 500);
        routes['/auth/state'] = () => json(LOGGED_IN);
        expect(await logout()).toBe(
          'You are still logged in. Request failed (HTTP 500): out of memory',
        );
        expect(locked.value).toBe(false);
        expect(reload).not.toHaveBeenCalled();
        expect(document.body.innerHTML).toContain('shown secret');
        expect(localStorage.getItem('otbr.logout')).toBeNull();
      });
    });

    describe('on no answer', () => {
      it('claims neither way, and keeps the page', async () => {
        routes['/auth/logout'] = down;
        routes['/auth/state'] = down;
        expect(await logout()).toBe(
          'You may still be logged in. No answer from the board (the connection was closed or it is rebooting).',
        );
        expect(locked.value).toBe(false);
        expect(reload).not.toHaveBeenCalled();
      });

      it('loads the page anew when the board did log out, whatever an earlier question answers', async () => {
        const answers: ((r: Response) => void)[] = [];
        routes['/auth/state'] = () => new Promise<Response>((r) => answers.push(r));
        routes['/auth/logout'] = down;
        void refreshAuth();
        const out = logout();
        await settle();
        answers[0]?.(json(LOGGED_IN));
        await settle();
        answers[1]?.(json(NEEDED));
        expect(await out).toBe('');
        expect(reload).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('startAuth', () => {
    describe('on a logout in another tab', () => {
      beforeEach(async () => {
        routes['/auth/state'] = () => json(LOGGED_IN);
        localStorage.setItem('otbr.logout', 'before');
        stop = startAuth();
        await settle();
        mountPage();
      });

      it('stops what a page runs without a question, and forgets the remembered network keys', () => {
        const ask = vi.fn();
        const release = holdLeaving(ask);
        const removeHook = onPageDropped(() => {
          atDrop = document.body.innerHTML;
        });
        let atDrop = '';
        localStorage.setItem(CAPTURE_KEYS, '[]');
        logoutElsewhere();
        storageEvent('otbr.logout');
        const closing = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(closing);
        release();
        removeHook();
        expect(reload).toHaveBeenCalledTimes(1);
        expect(closing.defaultPrevented).toBe(false);
        expect(ask).not.toHaveBeenCalled();
        expect(atDrop).not.toBe('<div id="app"></div>');
        expect(localStorage.getItem(CAPTURE_KEYS)).toBeNull();
      });

      it('empties this page too, then loads it anew', () => {
        logoutElsewhere();
        storageEvent('otbr.logout');
        expect(reload).toHaveBeenCalledTimes(1);
        expect(atReload).toBe('<div id="app"></div>');
      });

      it('a page that comes back from the back/forward cache is loaded anew', () => {
        logoutElsewhere();
        pageShow(true);
        expect(reload).toHaveBeenCalledTimes(1);
        expect(atReload).toBe('<div id="app"></div>');
      });

      it('does nothing without a logout: another key, a first show, or back from the cache', () => {
        storageEvent('otbr.theme');
        pageShow(true);
        logoutElsewhere();
        pageShow(false);
        expect(reload).not.toHaveBeenCalled();
      });

      it('does nothing after the stop', () => {
        stop();
        logoutElsewhere();
        storageEvent('otbr.logout');
        pageShow(true);
        expect(reload).not.toHaveBeenCalled();
      });
    });

    describe('on a login that expires', () => {
      it('locks and keeps the page with its edits', async () => {
        routes['/auth/state'] = () => json(LOGGED_IN);
        stop = startAuth();
        await settle();
        mountPage();
        routes['/auth/state'] = () => json(NEEDED);
        routes['/device/a'] = () => json({ error: 'unauthorized' }, 401);
        await request('GET', '/device/a');
        await settle();
        expect(locked.value).toBe(true);
        expect(reload).not.toHaveBeenCalled();
        expect(document.querySelector('input')?.value).toBe('typed secret');
      });
    });

    describe('on several 401 at once', () => {
      it('asks GET /auth/state once and locks', async () => {
        routes['/auth/state'] = () => json(LOGGED_IN);
        stop = startAuth();
        await settle();
        expect(count('/auth/state')).toBe(1);
        routes['/auth/state'] = () => json(NEEDED);
        routes['/device/a'] = () => json({ error: 'unauthorized' }, 401);
        await Promise.all([1, 2, 3].map(() => request('GET', '/device/a')));
        await settle();
        expect(count('/auth/state')).toBe(2);
        expect(locked.value).toBe(true);
      });
    });

    describe('on a 401 while the login is off', () => {
      it('does not lock', async () => {
        routes['/auth/state'] = () => json(OFF);
        routes['/device/a'] = () => json({ error: 'unauthorized' }, 401);
        stop = startAuth();
        await settle();
        await request('GET', '/device/a');
        await settle();
        expect(locked.value).toBe(false);
      });
    });

    describe('on a 403 wrong_password', () => {
      it('does not ask and does not lock', async () => {
        routes['/auth/state'] = () => json(LOGGED_IN);
        routes['/device/auth'] = () => json({ error: 'wrong_password' }, 403);
        stop = startAuth();
        await settle();
        await request('PUT', '/device/auth', { body: {} });
        await settle();
        expect(count('/auth/state')).toBe(1);
        expect(locked.value).toBe(false);
      });
    });

    describe('on an upload that ends in a network failure', () => {
      beforeEach(async () => {
        routes['/auth/state'] = () => json(LOGGED_IN);
        routes['/device/ota'] = down;
        stop = startAuth();
        await settle();
      });

      it('locks and answers a lost 401 when the login has ended', async () => {
        routes['/auth/state'] = () => json(NEEDED);
        const r = await request('POST', '/device/ota', { raw: new Blob(['x']) });
        expect(r).toMatchObject({ ok: false, status: 401, lost: true });
        expect(locked.value).toBe(true);
      });

      it('asks first when the state is not known yet', async () => {
        stop();
        auth.value = null;
        routes['/auth/state'] = down;
        stop = startAuth();
        await settle();
        routes['/auth/state'] = () => json(NEEDED);
        const r = await request('POST', '/device/ota', { raw: new Blob(['x']) });
        expect(r).toMatchObject({ ok: false, status: 401, lost: true });
        expect(locked.value).toBe(true);
      });

      it('a real 401 is not a lost one', async () => {
        routes['/device/ota'] = () => json({ error: 'unauthorized' }, 401);
        const r = await request('POST', '/device/ota', { raw: new Blob(['x']) });
        expect(r).toMatchObject({ ok: false, status: 401 });
        expect(r).not.toHaveProperty('lost');
      });

      it.each([
        ['login off', () => json(OFF)],
        ['older firmware', () => json({ error: 'not_found' }, 404)],
      ])('%s: answers the network failure without asking', async (_name, route) => {
        routes['/auth/state'] = route;
        await refreshAuth();
        const asked = count('/auth/state');
        const r = await request('POST', '/device/ota', { raw: new Blob(['x']) });
        expect(r).toMatchObject({ ok: false, status: 0, error: 'network' });
        expect(count('/auth/state')).toBe(asked);
      });

      it('answers the network failure when the board is gone', async () => {
        routes['/auth/state'] = down;
        const r = await request('POST', '/device/ota', { raw: new Blob(['x']) });
        expect(r).toMatchObject({ ok: false, status: 0, error: 'network' });
        expect(locked.value).toBe(false);
      });
    });

    describe('on the first answer', () => {
      it('holds the page until then, and until the login when one is needed', async () => {
        stop = startAuth();
        expect(pageHeld.value).toBe(true);
        await settle();
        expect(locked.value).toBe(true);
        expect(pageHeld.value).toBe(true);
        await login('right');
        expect(pageHeld.value).toBe(false);
      });

      it.each<[string, Route]>([
        ['login off', () => json(OFF)],
        ['older firmware', () => json({ error: 'not_found' }, 404)],
      ])('%s: lets the page go', async (_name, route) => {
        routes['/auth/state'] = route;
        stop = startAuth();
        await settle();
        expect(pageHeld.value).toBe(false);
      });
    });

    describe('on a first question without an answer', () => {
      const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
      beforeEach(async () => {
        vi.useFakeTimers();
        routes['/auth/state'] = down;
        stop = startAuth();
        await wait(0);
      });

      it('holds the page: a login may be needed', () => {
        expect(pageHeld.value).toBe(true);
        expect(locked.value).toBe(false);
      });

      it.each<[string, Route, boolean]>([
        ['login off', () => json(OFF), false],
        ['login needed', () => json(NEEDED), true],
        ['older firmware', () => json({ error: 'not_found' }, 404), false],
      ])('asks again until the board has answered: %s', async (_name, route, held) => {
        await wait(5000);
        expect(count('/auth/state')).toBe(2);
        routes['/auth/state'] = route;
        await wait(10000);
        expect(count('/auth/state')).toBe(3);
        expect(locked.value).toBe(held);
        expect(pageHeld.value).toBe(held);
      });

      it('lets the page go once the board has given its status: no login keeps it from that', () => {
        status.value = { mode: 'BR_RUNNING' } as typeof status.value;
        expect(pageHeld.value).toBe(false);
      });

      it('lets the page go when the board counts as unreachable, which the page then says', () => {
        reachable.value = false;
        expect(pageHeld.value).toBe(false);
      });

      it('does not let it go while a login is needed, also when the board goes away then', async () => {
        routes['/auth/state'] = () => json(NEEDED);
        await wait(5000);
        reachable.value = false;
        expect(locked.value).toBe(true);
        expect(pageHeld.value).toBe(true);
      });

      it('after the stop nothing lets it go', () => {
        stop();
        status.value = { mode: 'BR_RUNNING' } as typeof status.value;
        expect(pageHeld.value).toBe(true);
      });

      it('a board that comes back and needs a login: holds the page again, so that it reads anew', async () => {
        reachable.value = false;
        routes['/auth/state'] = () => json(NEEDED);
        reachable.value = true;
        await wait(5000);
        expect(locked.value).toBe(true);
        expect(pageHeld.value).toBe(true);
        await login('right');
        expect(pageHeld.value).toBe(false);
      });
    });

    describe('on a change made elsewhere while nothing is refused', () => {
      const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
      const hide = (hidden: boolean) => {
        Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      };
      beforeEach(async () => {
        vi.useFakeTimers();
        routes['/auth/state'] = () => json(LOGGED_IN);
        stop = startAuth();
        await wait(0);
        status.value = { mode: 'BR_RUNNING' } as typeof status.value;
      });

      it('a password that got damaged, on a locked UI: known within 30 s', async () => {
        routes['/auth/state'] = () => json(NEEDED);
        await wait(30000);
        routes['/auth/state'] = () => json({ ...NEEDED, problem: 'password' });
        await wait(30000);
        expect(auth.value?.problem).toBe('password');
        expect(locked.value).toBe(true);
      });

      it('the login turned off: known within 30 s', async () => {
        routes['/auth/state'] = () => json(OFF);
        await wait(29000);
        expect(count('/auth/state')).toBe(1);
        await wait(1000);
        expect(auth.value).toEqual(OFF);
      });

      it('asks at once when the page is shown again, and not while it is hidden', async () => {
        hide(true);
        await wait(120000);
        expect(count('/auth/state')).toBe(1);
        hide(false);
        await wait(0);
        expect(count('/auth/state')).toBe(2);
      });

      it('does not ask with every status answer', async () => {
        for (let i = 0; i < 5; i++) {
          status.value = { mode: 'BR_RUNNING' } as typeof status.value;
          await wait(5000);
        }
        expect(count('/auth/state')).toBe(1);
      });

      it('an ended login locks the UI and keeps the page', async () => {
        routes['/auth/state'] = () => json(NEEDED);
        await wait(30000);
        expect(locked.value).toBe(true);
        expect(pageHeld.value).toBe(false);
      });

      it('asks nothing after the stop', async () => {
        stop();
        await wait(120000);
        hide(true);
        hide(false);
        expect(count('/auth/state')).toBe(1);
      });
    });

    describe('on a status answer while locked (a login in another tab)', () => {
      it('asks again and unlocks', async () => {
        stop = startAuth();
        await settle();
        expect(locked.value).toBe(true);
        routes['/auth/state'] = () => json(LOGGED_IN);
        status.value = { mode: 'BR_RUNNING' } as typeof status.value;
        await settle();
        expect(locked.value).toBe(false);
      });
    });
  });
});
