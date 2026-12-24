import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeviceAuth, DeviceZigbee } from '../../../src/api/types';
import { SecurityPage } from '../../../src/pages/security/security_page';
import { resetSecurity } from '../../../src/pages/security/security_state';
import { auth, refreshAuth } from '../../../src/state/auth';
import { network, status, zigbee } from '../../../src/state/board';
import { locked } from '../../../src/state/lock';
import { stubDialog } from '../../ui/dialog_stub';
import { NETWORK, STATUS } from '../overview/fixtures';
import { CREATED, json, NOW, OFF, ON, SECRET, token } from './fixtures';

type Answer = (init?: RequestInit) => Response | Promise<Response>;

let board: DeviceAuth;
let loggedIn: boolean;
/** The answers by "METHOD path"; each test may replace one. */
let routes: Record<string, Answer>;
let fetchMock: ReturnType<typeof vi.fn>;

const sent = (key: string) =>
  fetchMock.mock.calls
    .filter(([path, init]) => `${init?.method ?? 'GET'} ${path}` === key)
    .map(([, init]) => (init?.body ? JSON.parse(String(init.body)) : null));

async function settle(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function open(state: DeviceAuth = board) {
  board = state;
  loggedIn = state.enabled;
  auth.value = { enabled: state.enabled, authenticated: loggedIn, scope: null };
  const view = render(<SecurityPage />);
  await settle();
  return view;
}

const type = (el: HTMLElement, value: string) => fireEvent.input(el, { target: { value } });
const region = (name: string) => within(screen.getByRole('region', { name }));
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const dialog = () => within(screen.getByRole('dialog'));
const click = async (el: HTMLElement) => {
  fireEvent.click(el);
  await settle();
};
const pressEscape = async () => {
  fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
  await settle();
};
/** An answer that comes only when the returned function is called. */
function hold(key: string): (r: Response) => void {
  let answer: (r: Response) => void = () => {};
  routes[key] = () => new Promise((resolve) => (answer = resolve));
  return (r) => answer(r);
}
const down = () => {
  throw new TypeError('down');
};

async function fillNew(first: string, second = first) {
  type(screen.getByLabelText('New admin password'), first);
  type(screen.getByLabelText('Repeat password'), second);
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW * 1000 });
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  stubDialog();
  resetSecurity();
  network.value = NETWORK;
  routes = {
    'GET /device/auth': () =>
      board.enabled && !loggedIn ? json({ error: 'unauthorized' }, 401) : json(board),
    'GET /auth/state': () =>
      json({ enabled: board.enabled, authenticated: loggedIn, scope: loggedIn ? 'admin' : null }),
    'PUT /device/auth': (init) => {
      const body = JSON.parse(String(init?.body));
      if (body.enabled === true) {
        board = { ...board, enabled: true, sessions: 1 };
        loggedIn = true;
      } else if (body.enabled === false) {
        board = { ...board, enabled: false, sessions: 0 };
        loggedIn = false;
      } else loggedIn = false;
      return json({ status: 'ok' });
    },
  };
  fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
    const id = /^\/device\/auth\/tokens\/(.+)$/.exec(path)?.[1];
    const route = routes[`${init?.method ?? 'GET'} ${path}`];
    if (route) return route(init);
    if (id && init?.method === 'DELETE') {
      board = { ...board, tokens: board.tokens.filter((t) => t.id !== id) };
      return new Response(null, { status: 204 });
    }
    return json({ error: 'not_found' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  act(() => cleanup());
  auth.value = null;
  locked.value = false;
  network.value = null;
  zigbee.value = null;
  status.value = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('SecurityPage', () => {
  describe('On login off', () => {
    it('shows "Open to your network", the warning and the turn-on form', async () => {
      await open(OFF);
      expect(screen.getByRole('heading', { level: 1, name: 'Security' })).toBeTruthy();
      expect(screen.getByText('Open to your network').dataset.tone).toBe('warn');
      const login = region('Login');
      expect(
        login.getByText('Anyone on your network can change, update or restart this board.'),
      ).toBeTruthy();
      expect(login.getByRole('button', { name: 'Turn on login' })).toBeTruthy();
      expect(login.queryByRole('button', { name: 'Turn off login' })).toBeNull();
    });

    it('lists the tokens that will keep working: a row for each, its access in its own element', async () => {
      const names = ['<img src=x>', 'HA (Read only), backup'];
      const { container } = await open({
        ...OFF,
        tokens: [
          token({ name: names[0] }),
          token({ id: '2b3c4d5e', name: names[1], scope: 'admin' }),
        ],
      });
      const list = region('Login').getByRole('list', { name: 'Tokens that keep working' });
      const rows = within(list).getAllByRole('listitem');
      expect(rows.map((row) => [...row.children].map((part) => part.textContent))).toEqual([
        ['Full control', names[1]],
        ['Thread', names[0]],
      ]);
      expect(container.querySelector('img')).toBeNull();
    });

    it('lists no tokens when there are none', async () => {
      await open({ ...OFF, tokens: [] });
      expect(region('Login').queryByRole('list')).toBeNull();
    });

    it.each([
      ['1234567', '1234567', 'New admin password', /Too short/],
      ['a'.repeat(65), 'a'.repeat(65), 'New admin password', /Too long/],
      ['ä'.repeat(33), 'ä'.repeat(33), 'New admin password', /Too long/],
      ['12345678', '12345679', 'Repeat password', /not the same/],
    ])('refuses %j and %j at "%s" and sends nothing', async (first, second, label, problem) => {
      await open(OFF);
      await fillNew(first, second);
      await click(button('Turn on login'));
      expect(screen.getByRole('alert').textContent).toMatch(problem);
      const field = screen.getByLabelText(label);
      expect(field.getAttribute('aria-invalid')).toBe('true');
      expect(document.activeElement).toBe(field);
      expect(sent('PUT /device/auth')).toEqual([]);
    });

    it.each([
      ['Zigbee runs and ZHA has no token', 'builtin-c6', [token()], true],
      ['ZHA has a token', 'builtin-c6', [token({ scope: 'zigbee' })], false],
      ['no radio runs Zigbee', null, [token()], false],
    ])('%s: says whether to pair ZHA first', async (_name, channel, tokens, shown) => {
      status.value = { ...STATUS, zigbee_channel: channel };
      await open({ ...OFF, tokens });
      const hint = region('Login').queryByText(/Pair ZHA before you turn on the login/);
      expect(hint !== null).toBe(shown);
    });

    it('the fields are for a new password', async () => {
      await open(OFF);
      for (const label of ['New admin password', 'Repeat password']) {
        const field = screen.getByLabelText(label);
        expect(field.getAttribute('type')).toBe('password');
        expect(field.getAttribute('autocomplete')).toBe('new-password');
        expect(field.hasAttribute('name')).toBe(false);
      }
    });
  });

  describe('On Turn on login while the login state is asked for (the poll)', () => {
    it('does not lock this browser, and shows the new state', async () => {
      await open(OFF);
      const answerPut = hold('PUT /device/auth');
      const answerState = hold('GET /auth/state');
      await fillNew('a new password');
      await click(button('Turn on login'));
      void refreshAuth();
      await settle();
      routes['GET /auth/state'] = () =>
        json({ enabled: true, authenticated: true, scope: 'admin' });
      board = { ...board, enabled: true, sessions: 1 };
      loggedIn = true;
      answerPut(json({ status: 'ok' }));
      answerState(json({ enabled: true, authenticated: false, scope: null }));
      await settle();
      expect(locked.value).toBe(false);
      expect(screen.getByText('Login on')).toBeTruthy();
      expect(region('Login').getByRole('status').textContent).toBe(
        'The login is on. This browser is logged in.',
      );
    });
  });

  describe('On Turn on login', () => {
    it('whose new state cannot be read at once: says that it is on as soon as the page knows', async () => {
      await open(OFF);
      const read = routes['GET /device/auth'] as Answer;
      routes['GET /device/auth'] = down;
      await fillNew('a new password');
      await click(button('Turn on login'));
      routes['GET /device/auth'] = read;
      await settle(20000);
      expect(screen.getByText('Login on')).toBeTruthy();
      expect(region('Login').getByRole('status').textContent).toBe(
        'The login is on. This browser is logged in.',
      );
    });

    it('sends the password, shows "Login on" and stays logged in', async () => {
      await open(OFF);
      await fillNew('a new password');
      button('Turn on login').focus();
      await click(button('Turn on login'));
      expect(sent('PUT /device/auth')).toEqual([{ enabled: true, password: 'a new password' }]);
      expect(screen.getByText('Login on').dataset.tone).toBe('ok');
      expect(auth.value).toMatchObject({ enabled: true, authenticated: true });
      expect(locked.value).toBe(false);
      expect(region('Login').getByRole('status').textContent).toBe(
        'The login is on. This browser is logged in.',
      );
      // The button that had the focus is gone.
      expect(screen.getByRole('region', { name: 'Login' }).contains(document.activeElement)).toBe(
        true,
      );
    });

    it('a second click while it runs sends nothing more', async () => {
      await open(OFF);
      await fillNew('a new password');
      const answer = hold('PUT /device/auth');
      await click(button('Turn on login'));
      await click(button('Turning on…'));
      expect(sent('PUT /device/auth')).toHaveLength(1);
      answer(json({ status: 'ok' }));
      await settle();
    });

    it('already on from another browser: the UI locks', async () => {
      await open(OFF);
      await fillNew('a new password');
      routes['PUT /device/auth'] = () => {
        board = { ...board, enabled: true };
        return json({ error: 'already_on' }, 409);
      };
      await click(button('Turn on login'));
      expect(locked.value).toBe(true);
    });

    it('a lost answer: asks for the state and does not say that nothing happened', async () => {
      await open(OFF);
      await fillNew('a new password');
      routes['PUT /device/auth'] = () => {
        board = { ...board, enabled: true };
        return down();
      };
      await click(button('Turn on login'));
      expect(locked.value).toBe(true);
      expect(region('Login').getByRole('status').textContent).toContain('may have been made');
    });
  });

  describe('On a damaged password while this browser is still logged in', () => {
    const openDamaged = async () => {
      await open(ON);
      await act(async () => {
        auth.value = { enabled: true, authenticated: true, scope: 'admin', problem: 'password' };
      });
    };

    it('says so and what to do here, and does not offer Change password', async () => {
      await openDamaged();
      const login = region('Login');
      expect(login.getByRole('alert').textContent).toMatch(
        /password is damaged.*Turn the login off and on again here.*Do not log out before that/,
      );
      expect(login.queryByRole('button', { name: 'Change password' })).toBeNull();
      expect(login.queryByText(/Forgot the password/)).toBeNull();
      expect(login.getByRole('button', { name: 'Turn off login' })).toBeTruthy();
    });

    it('takes an open Change password dialog away', async () => {
      await open(ON);
      await click(button('Change password'));
      await act(async () => {
        auth.value = { enabled: true, authenticated: true, scope: 'admin', problem: 'password' };
      });
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('is over once the login was turned off', async () => {
      await openDamaged();
      await click(button('Turn off login'));
      await click(dialog().getByRole('button', { name: 'Turn off login' }));
      expect(region('Login').queryByText(/damaged/)).toBeNull();
      expect(button('Turn on login')).toBeTruthy();
    });
  });

  describe('On login on', () => {
    it('shows "Login on", the logged-in browsers and both buttons', async () => {
      await open(ON);
      const login = region('Login');
      expect(screen.getByText('Login on').dataset.tone).toBe('ok');
      expect(login.getByText(/2 browsers logged in\./)).toBeTruthy();
      expect(login.getByRole('button', { name: 'Change password' })).toBeTruthy();
      expect(login.getByRole('button', { name: 'Turn off login' })).toBeTruthy();
      expect(screen.queryByText('Open to your network')).toBeNull();
    });

    it('names auth reset, and that the board is then open until the login is on again', async () => {
      await open(ON);
      const login = region('Login');
      expect(login.getByText('auth reset').tagName).toBe('CODE');
      expect(login.getByText(/open to your network until you turn it on again/)).toBeTruthy();
    });
  });

  describe('On Turn off login', () => {
    it('asks first and says what changes; Cancel sends nothing', async () => {
      await open(ON);
      await click(button('Turn off login'));
      expect(
        dialog().getByText(/Anyone on your network can then change, update or restart this board/),
      ).toBeTruthy();
      await click(dialog().getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('dialog', { name: 'Turn off login' })).toBeNull();
      expect(sent('PUT /device/auth')).toEqual([]);
    });

    it('turns it off once confirmed', async () => {
      await open(ON);
      await click(button('Turn off login'));
      await click(dialog().getByRole('button', { name: 'Turn off login' }));
      expect(sent('PUT /device/auth')).toEqual([{ enabled: false }]);
      expect(screen.getByText('Open to your network')).toBeTruthy();
      expect(auth.value?.enabled).toBe(false);
    });

    it('while it runs, Cancel and Escape do not close the question', async () => {
      await open(ON);
      const answer = hold('PUT /device/auth');
      await click(button('Turn off login'));
      await click(dialog().getByRole('button', { name: 'Turn off login' }));
      await click(dialog().getByRole('button', { name: 'Cancel' }));
      await pressEscape();
      expect(screen.getByRole('dialog', { name: 'Turn off login' })).toBeTruthy();
      answer(json({ status: 'ok' }));
      await settle();
      expect(screen.queryByRole('dialog', { name: 'Turn off login' })).toBeNull();
    });

    it('a refusal shows its reason and the login stays on', async () => {
      await open(ON);
      routes['PUT /device/auth'] = () => json({ error: 'storage_failed' }, 500);
      await click(button('Turn off login'));
      await click(dialog().getByRole('button', { name: 'Turn off login' }));
      expect(region('Login').getByText(/could not store the change/)).toBeTruthy();
      expect(screen.getByText('Login on')).toBeTruthy();
    });
  });

  describe('On a lost answer to Turn off login', () => {
    it.each([
      ['the board made the change', true, 'Open to your network'],
      ['the board did not', false, 'Login on'],
    ])('%s: shows what holds and does not say that nothing happened', async (_n, made, chip) => {
      await open(ON);
      routes['PUT /device/auth'] = () => {
        if (made) board = { ...board, enabled: false, sessions: 0 };
        return down();
      };
      await click(button('Turn off login'));
      await click(dialog().getByRole('button', { name: 'Turn off login' }));
      expect(screen.getByText(chip)).toBeTruthy();
      expect(auth.value?.enabled).toBe(!made);
      expect(region('Login').getByRole('status').textContent).toContain('may have been made');
      expect(screen.queryByRole('dialog', { name: 'Turn off login' })).toBeNull();
    });
  });

  describe('On a poll still going when the login is changed', () => {
    it('its answer from before the change is dropped', async () => {
      await open(ON);
      const before = board;
      let answerPoll = (_r: Response) => {};
      const current = routes['GET /device/auth'] as Answer;
      routes['GET /device/auth'] = () =>
        new Promise((resolve) => {
          answerPoll = resolve;
        });
      await settle(10000);
      routes['GET /device/auth'] = current;
      await click(button('Turn off login'));
      await click(dialog().getByRole('button', { name: 'Turn off login' }));
      expect(screen.getByText('Open to your network')).toBeTruthy();
      answerPoll(json(before));
      await settle();
      expect(screen.getByText('Open to your network')).toBeTruthy();
      expect(region('Login').getByRole('status').textContent).toBe('The login is off.');
    });
  });

  describe('On Change password', () => {
    const change = async (current = 'old password', next = 'a new password', repeat = next) => {
      await open(ON);
      await click(button('Change password'));
      type(dialog().getByLabelText('Current password'), current);
      await fillNew(next, repeat);
      await click(dialog().getByRole('button', { name: 'Change password' }));
    };

    it('says before the change that every browser is logged out, this one too', async () => {
      await open(ON);
      await click(button('Change password'));
      expect(dialog().getByText(/logs out every browser, this one too/)).toBeTruthy();
      expect(dialog().getByLabelText('Current password').getAttribute('autocomplete')).toBe(
        'current-password',
      );
    });

    it('sends both passwords; the UI then asks for a login', async () => {
      await change();
      expect(sent('PUT /device/auth')).toEqual([
        { password: 'a new password', current_password: 'old password' },
      ]);
      expect(locked.value).toBe(true);
      expect(screen.queryByLabelText('Current password')).toBeNull();
      expect(region('Login').getByText('The password is changed.')).toBeTruthy();
    });

    it('a wrong current password shows at its field, and the dialog stays', async () => {
      routes['PUT /device/auth'] = () => json({ error: 'wrong_password' }, 403);
      await change();
      const field = dialog().getByLabelText('Current password');
      expect(dialog().getByRole('alert').textContent).toBe('This is not the current password.');
      expect(field.getAttribute('aria-invalid')).toBe('true');
      expect(document.activeElement).toBe(field);
      expect(locked.value).toBe(false);
    });

    it('too many attempts: says how long to wait', async () => {
      routes['PUT /device/auth'] = () =>
        json({ error: 'too_many_attempts' }, 429, { 'Retry-After': '8' });
      await change();
      expect(dialog().getByText('Too many wrong passwords. Try again in 8 s.')).toBeTruthy();
    });

    it.each([
      ['', 'a new password', 'a new password', /Enter the current password/],
      ['old password', 'short', 'short', /Too short/],
      ['old password', 'a new password', 'another one', /not the same/],
    ])('refuses %j, %j, %j and sends nothing', async (current, next, repeat, problem) => {
      await change(current, next, repeat);
      expect(dialog().getByRole('alert').textContent).toMatch(problem);
      expect(sent('PUT /device/auth')).toEqual([]);
    });

    it('a lost answer: does not claim that nothing happened, and says which password counts', async () => {
      routes['PUT /device/auth'] = () => {
        loggedIn = false;
        return down();
      };
      await change();
      expect(locked.value).toBe(true);
      const line = region('Login').getByRole('status').textContent;
      expect(line).toContain('may have changed');
      expect(line).toContain('try the new one first');
    });

    it('while it runs, Cancel and Escape do not close the dialog, which gets the answer', async () => {
      const answer = hold('PUT /device/auth');
      await change();
      await click(dialog().getByRole('button', { name: 'Cancel' }));
      await pressEscape();
      answer(json({ error: 'wrong_password' }, 403));
      await settle();
      expect(dialog().getByRole('alert').textContent).toBe('This is not the current password.');
    });

    it('a click beside the dialog does not lose what was typed', async () => {
      await open(ON);
      await click(button('Change password'));
      type(dialog().getByLabelText('Current password'), 'old password');
      await click(screen.getByRole('dialog'));
      expect((dialog().getByLabelText('Current password') as HTMLInputElement).value).toBe(
        'old password',
      );
    });

    it('Cancel forgets what was typed', async () => {
      await open(ON);
      await click(button('Change password'));
      type(dialog().getByLabelText('Current password'), 'old password');
      await click(dialog().getByRole('button', { name: 'Cancel' }));
      await click(button('Change password'));
      expect((dialog().getByLabelText('Current password') as HTMLInputElement).value).toBe('');
    });
  });

  describe('On tokens', () => {
    it('lists name, access, created and last use, with Full control in amber', async () => {
      await open(ON);
      const rows = region('API tokens').getAllByRole('listitem');
      expect(rows.map((r) => r.textContent)).toEqual([
        'Home AssistantCreated 23 Dec 2026, used 10 s agoThreadDelete',
        'ZHACreated 23 Dec 2026, connected nowZigbeeDelete',
        'PrometheusCreated 23 Dec 2026, used 1 min agoRead onlyDelete',
        'Update scriptCreated 23 Dec 2026, not used since restartFull controlDelete',
      ]);
      expect(screen.getByText('Full control').dataset.tone).toBe('warn');
      expect(region('API tokens').getByText('4 of 8')).toBeTruthy();
    });

    it("while the board's clock is not set: the last use is not known", async () => {
      zigbee.value = { started: 0 } as DeviceZigbee;
      await open({ ...OFF, tokens: [token()] });
      expect(region('API tokens').getByText(/last use not known/)).toBeTruthy();
      expect(region('API tokens').queryByText(/not used since restart/)).toBeNull();
    });

    it('without any says so', async () => {
      await open({ ...OFF, tokens: [] });
      expect(region('API tokens').getByText(/No tokens yet/)).toBeTruthy();
      expect(region('API tokens').getByText('0 of 8')).toBeTruthy();
    });
  });

  describe('On Delete', () => {
    it('asks first, naming the token and what stops working', async () => {
      await open(ON);
      await click(button('Delete Home Assistant'));
      expect(screen.getByRole('dialog', { name: 'Delete Home Assistant' })).toBeTruthy();
      expect(dialog().getByText(/loses its connection until it gets a new token/)).toBeTruthy();
      expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false);
    });

    it('deletes it once confirmed and puts the focus on New token', async () => {
      await open(ON);
      await click(button('Delete ZHA'));
      await click(dialog().getByRole('button', { name: 'Delete' }));
      await settle();
      expect(sent('DELETE /device/auth/tokens/2b3c4d5e')).toHaveLength(1);
      expect(screen.queryByRole('button', { name: 'Delete ZHA' })).toBeNull();
      expect(region('API tokens').getByText('3 of 8')).toBeTruthy();
      expect(document.activeElement).toBe(button('New token'));
    });

    it('while it runs, Cancel and Escape do not close the question', async () => {
      await open(ON);
      const answer = hold('DELETE /device/auth/tokens/2b3c4d5e');
      await click(button('Delete ZHA'));
      await click(dialog().getByRole('button', { name: 'Delete' }));
      await click(dialog().getByRole('button', { name: 'Cancel' }));
      await pressEscape();
      expect(screen.getByRole('dialog', { name: 'Delete ZHA' })).toBeTruthy();
      answer(new Response(null, { status: 204 }));
      await settle();
      expect(screen.queryByRole('dialog', { name: 'Delete ZHA' })).toBeNull();
    });

    it('a token that is already gone counts as deleted', async () => {
      await open(ON);
      routes['DELETE /device/auth/tokens/2b3c4d5e'] = () => {
        board = { ...board, tokens: board.tokens.filter((t) => t.id !== '2b3c4d5e') };
        return json({ error: 'not_found' }, 404);
      };
      await click(button('Delete ZHA'));
      await click(dialog().getByRole('button', { name: 'Delete' }));
      expect(screen.queryByRole('button', { name: 'Delete ZHA' })).toBeNull();
      expect(region('API tokens').getByRole('status').textContent).toBe('ZHA is deleted.');
    });

    it.each([
      ['the board deleted it', true],
      ['the board did not', false],
    ])(
      'a lost answer, %s: lists what holds and does not say that nothing happened',
      async (_n, made) => {
        await open(ON);
        routes['DELETE /device/auth/tokens/2b3c4d5e'] = () => {
          if (made) board = { ...board, tokens: board.tokens.filter((t) => t.id !== '2b3c4d5e') };
          return down();
        };
        await click(button('Delete ZHA'));
        await click(dialog().getByRole('button', { name: 'Delete' }));
        expect(screen.queryByRole('button', { name: 'Delete ZHA' }) === null).toBe(made);
        expect(region('API tokens').getByRole('status').textContent).toContain(
          'may have been made',
        );
      },
    );

    // The two details of the board (device_api_map_auth_error in auth_json.c).
    it.each([
      'deleted, but not stored: the token is valid again after a restart',
      'the token is deleted, but a restart loses the other tokens: the storage is full',
    ])('storage_failed, "%s": the token is gone, and the line says that', async (detail) => {
      await open(ON);
      routes['DELETE /device/auth/tokens/2b3c4d5e'] = () => {
        board = { ...board, tokens: board.tokens.filter((t) => t.id !== '2b3c4d5e') };
        return json({ error: 'storage_failed', detail }, 500);
      };
      await click(button('Delete ZHA'));
      await click(dialog().getByRole('button', { name: 'Delete' }));
      expect(screen.queryByRole('button', { name: 'Delete ZHA' })).toBeNull();
      expect(region('API tokens').getByRole('status').textContent).toBe(
        `ZHA is deleted. The board says: ${detail}.`,
      );
    });

    it('storage_failed: the line comes with the list the board has now', async () => {
      await open(ON);
      routes['DELETE /device/auth/tokens/2b3c4d5e'] = () =>
        json({ error: 'storage_failed', detail: 'x' }, 500);
      await click(button('Delete ZHA'));
      const answer = hold('GET /device/auth');
      await click(dialog().getByRole('button', { name: 'Delete' }));
      expect(region('API tokens').getByRole('status').textContent).toBe('');
      answer(json({ ...ON, tokens: [token()] }));
      await settle();
      expect(region('API tokens').getByRole('status').textContent).toContain('ZHA is deleted.');
      expect(region('API tokens').getByText('1 of 8')).toBeTruthy();
    });

    it('a failure keeps it and shows why', async () => {
      await open(ON);
      routes['DELETE /device/auth/tokens/2b3c4d5e'] = () =>
        json({ error: 'busy', detail: 'try later' }, 503);
      await click(button('Delete ZHA'));
      await click(dialog().getByRole('button', { name: 'Delete' }));
      expect(button('Delete ZHA')).toBeTruthy();
      expect(region('API tokens').getByText(/try later/)).toBeTruthy();
    });
  });

  describe('On New token', () => {
    it('a token on screen stays when the board says once that it has no such route', async () => {
      routes['POST /device/auth/tokens'] = () => json(CREATED, 201);
      await open(ON);
      await click(button('New token'));
      await click(button('Create token'));
      routes['GET /device/auth'] = () => json({ error: 'not_found' }, 404);
      await settle(10000);
      expect(screen.queryByRole('region', { name: 'API tokens' })).toBeNull();
      expect(screen.getByText(`http://ha:${SECRET}@192.168.1.117`)).toBeTruthy();
    });

    it('opens the dialog, and the list is read again when it closes', async () => {
      await open(ON);
      await click(button('New token'));
      const reads = sent('GET /device/auth').length;
      await click(screen.getByRole('button', { name: 'Cancel' }));
      expect(sent('GET /device/auth').length).toBe(reads + 1);
    });
  });

  describe('On older firmware (404)', () => {
    it('says that this firmware has no login yet, and asks once', async () => {
      routes['GET /device/auth'] = () => json({ error: 'not_found' }, 404);
      await open(OFF);
      expect(screen.getByText(/This firmware has no login yet/)).toBeTruthy();
      expect(screen.getByRole('link', { name: 'Firmware' }).getAttribute('href')).toBe(
        '/ui/firmware',
      );
      expect(screen.queryByRole('region', { name: 'Login' })).toBeNull();
      await settle(60000);
      expect(sent('GET /device/auth')).toHaveLength(1);
    });
  });

  describe('On a failed read', () => {
    it('shows why and keeps the last state', async () => {
      await open(ON);
      routes['GET /device/auth'] = down;
      await settle(10000);
      expect(screen.getByText(/could not be read/)).toBeTruthy();
      expect(screen.getByText('Login on')).toBeTruthy();
    });
  });

  describe('On a login turned off from another browser after a change here', () => {
    it('the line of that change goes away', async () => {
      await open(OFF);
      await fillNew('a new password');
      await click(button('Turn on login'));
      expect(region('Login').getByText(/The login is on\./)).toBeTruthy();
      board = { ...board, enabled: false };
      await settle(10000);
      expect(screen.getByText('Open to your network')).toBeTruthy();
      expect(region('Login').queryByText(/The login is on\./)).toBeNull();
    });
  });

  describe('On a login turned off from another browser', () => {
    it('shows it within 10 s, and the rest of the UI learns it', async () => {
      await open(ON);
      board = { ...board, enabled: false };
      await settle(10000);
      expect(screen.getByText('Open to your network')).toBeTruthy();
      expect(auth.value?.enabled).toBe(false);
    });
  });
});
