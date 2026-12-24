import { signal } from '@preact/signals';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Theme } from '../../src/lib/theme';
import { resetNames } from '../../src/pages/ethernet/names_state';
import { resetEthernet } from '../../src/pages/ethernet/network_state';
import { Shell } from '../../src/shell/shell';
import { auth, pageHeld } from '../../src/state/auth';
import { network, reachable, status } from '../../src/state/board';
import { locked } from '../../src/state/lock';
import { NAMES } from '../pages/ethernet/time_fixtures';
import { stubDialog, viewport } from '../ui/dialog_stub';

const theme: Theme = { choice: signal('system'), effective: signal('light'), cycle: () => {} };

let answerLogin: () => Response | Promise<Response>;
let fetchMock: ReturnType<typeof vi.fn>;
const json = (body: unknown, code = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status: code, headers });
const puts = () => fetchMock.mock.calls.filter((c) => (c[1] as RequestInit)?.method === 'PUT');

beforeEach(() => {
  stubDialog();
  viewport();
  sessionStorage.clear();
  resetNames();
  resetEthernet();
  auth.value = null;
  locked.value = false;
  pageHeld.value = false;
  reachable.value = true;
  status.value = null;
  network.value = null;
  answerLogin = () => json({ status: 'ok' });
  fetchMock = vi.fn(async (path: string) => {
    if (path === '/auth/login') return answerLogin();
    if (path === '/device/names') return json(NAMES);
    return json({ error: 'not_found' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  act(() => cleanup());
  locked.value = false;
  pageHeld.value = false;
  auth.value = null;
  vi.unstubAllGlobals();
});

async function open(path = '/ui/ethernet') {
  window.history.replaceState(null, '', path);
  const view = render(<Shell theme={theme} />);
  await settle();
  return view;
}
/** Lets the stubbed answers and what they render settle. */
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 0)));
async function setLocked(on: boolean) {
  await act(async () => {
    locked.value = on;
  });
}
const password = () => screen.getByLabelText('Admin password') as HTMLInputElement;
async function submit(text: string) {
  fireEvent.input(password(), { target: { value: text } });
  await act(async () => {
    fireEvent.submit(password().form as HTMLFormElement);
  });
  await settle();
}
const dialog = () => screen.queryByRole('dialog', { name: 'Log in' });

describe('LoginScreen', () => {
  describe('On a locked UI', () => {
    it('covers the page, which stays mounted and inert', async () => {
      const { container } = await open();
      const page = container.querySelector('[data-page]') as HTMLElement;
      await setLocked(true);
      expect(dialog()?.hasAttribute('open')).toBe(true);
      expect(container.querySelector('[data-page]')).toBe(page);
      expect(page.closest('[inert]')).not.toBeNull();
      expect(dialog()?.closest('[inert]')).toBeNull();
    });

    it('focuses the password field', async () => {
      await open();
      await setLocked(true);
      expect(document.activeElement).toBe(password());
    });

    it('is a form password managers know', async () => {
      await open();
      await setLocked(true);
      expect(password().type).toBe('password');
      expect(password().getAttribute('autocomplete')).toBe('current-password');
      expect(password().form?.querySelector('button[type="submit"]')).not.toBeNull();
    });

    it('names a user for password managers, out of reach of the keyboard and of screen readers', async () => {
      await open();
      await setLocked(true);
      const user = password().form?.querySelector('input[autocomplete="username"]');
      expect((user as HTMLInputElement).value).toBe('admin');
      expect((user as HTMLInputElement).hidden).toBe(true);
      expect(user?.hasAttribute('name')).toBe(false);
      expect(document.activeElement).toBe(password());
    });

    it('after a logout the board could not store: says that a restart undoes it', async () => {
      sessionStorage.setItem('otbr.logout_not_stored', '1');
      await open();
      await setLocked(true);
      expect(screen.getByText(/after a restart the old login is valid again/)).toBeTruthy();
    });

    it('stays when the browser closes the dialog (Escape twice)', async () => {
      await open();
      await setLocked(true);
      act(() => (dialog() as HTMLDialogElement).close());
      expect(dialog()?.hasAttribute('open')).toBe(true);
    });
  });

  describe('On a board where no password can be right', () => {
    const NEEDED = { enabled: true, authenticated: false, scope: null };
    const locks = (problem: 'storage' | 'password' | null) =>
      act(async () => {
        auth.value = { ...NEEDED, problem };
        locked.value = true;
      });
    const title = 'No password works';

    it.each([
      ['storage', /settings storage did not start/],
      ['password', /stored password is damaged/],
    ] as const)('%s: says why and names auth reset, without a form', async (problem, reason) => {
      sessionStorage.setItem('otbr.logout_not_stored', '1');
      const { container } = await open();
      await locks(problem);
      const box = within(screen.getByRole('dialog', { name: title }));
      expect(box.getByRole('alert').textContent).toMatch(reason);
      expect(box.getByText('auth reset').tagName).toBe('CODE');
      expect(box.queryByText(/Forgot the password/)).toBeNull();
      expect(box.queryByText(/Change the password/)).toBeNull();
      expect(container.querySelector('dialog form')).toBeNull();
    });

    it('comes and goes with the state while the UI is locked; the field then has the focus', async () => {
      await open();
      await locks(null);
      fireEvent.input(password(), { target: { value: 'typed' } });
      await locks('password');
      expect(screen.queryByLabelText('Admin password')).toBeNull();
      expect(screen.getByRole('dialog', { name: title })).toBeTruthy();
      await locks(null);
      expect(dialog()).not.toBeNull();
      expect(password().value).toBe('');
      expect(document.activeElement).toBe(password());
    });

    it('goes away when the login is turned off', async () => {
      await open();
      await locks('storage');
      await act(async () => {
        auth.value = { enabled: false, authenticated: false, scope: null, problem: null };
        locked.value = false;
      });
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  describe('On a refused password', () => {
    it.each([
      ['401', () => json({ error: 'unauthorized' }, 401), 'Wrong password.'],
      [
        '429',
        () => json({ error: 'too_many_attempts' }, 429, { 'Retry-After': '4' }),
        'Too many wrong passwords. Try again in 4 s.',
      ],
    ])('%s: says why as an alert and gives the focus back to the field', async (_n, a, text) => {
      answerLogin = a;
      await open();
      await setLocked(true);
      await submit('wrong');
      expect(screen.getByRole('alert').textContent).toBe(text);
      expect(password().getAttribute('aria-invalid')).toBe('true');
      expect(document.activeElement).toBe(password());
      expect(locked.value).toBe(true);
    });
  });

  describe('While the board checks the password', () => {
    it('sends it once', async () => {
      let answer: (r: Response) => void = () => {};
      answerLogin = () => new Promise<Response>((r) => (answer = r));
      await open();
      await setLocked(true);
      await submit('right');
      await submit('right');
      expect(fetchMock.mock.calls.filter((c) => c[0] === '/auth/login')).toHaveLength(1);
      answer(json({ status: 'ok' }));
      await settle();
    });
  });

  // Review Focus 4: a login that expires while someone edits a form.
  describe('On unlock', () => {
    it("goes away; the page's edits are still there and are not sent by themselves", async () => {
      await open();
      const host = screen.getByLabelText('Hostname', { selector: 'input' }) as HTMLInputElement;
      fireEvent.input(host, { target: { value: 'edited' } });
      host.focus();
      await setLocked(true);
      const field = password();
      await submit('right');
      expect(locked.value).toBe(false);
      expect(dialog()).toBeNull();
      expect(field.value).toBe('');
      expect(screen.getByLabelText('Hostname', { selector: 'input' })).toBe(host);
      expect(host.value).toBe('edited');
      expect(host.closest('[inert]')).toBeNull();
      expect(puts()).toEqual([]);
    });

    it('gives the focus back to the element that had it', async () => {
      await open();
      const host = screen.getByLabelText('Hostname', { selector: 'input' }) as HTMLInputElement;
      host.focus();
      await setLocked(true);
      expect(document.activeElement).not.toBe(host);
      await submit('right');
      expect(document.activeElement).toBe(host);
    });
  });

  describe('On a board that does not answer the first question', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());
    const wait = (ms: number) =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    const note = () => screen.queryByText('Connecting to the board…');

    it('says after 500 ms that it is connecting, in a live region that was there before', async () => {
      window.history.replaceState(null, '', '/ui/ethernet');
      pageHeld.value = true;
      const { container } = render(<Shell theme={theme} />);
      await wait(400);
      const region = container.querySelector('main [role="status"]');
      expect(region?.textContent).toBe('');
      await wait(200);
      expect(note()).toBe(region);
      await act(async () => {
        pageHeld.value = false;
      });
      expect(note()).toBeNull();
      expect(container.querySelector('[data-page]')).not.toBeNull();
    });
  });

  describe('On a held page (nothing of the board was read yet)', () => {
    it('mounts the page only after the login', async () => {
      pageHeld.value = true;
      locked.value = true;
      const { container } = await open();
      expect(container.querySelector('[data-page]')).toBeNull();
      await submit('right');
      expect(container.querySelector('[data-page]')).not.toBeNull();
    });
  });
});
