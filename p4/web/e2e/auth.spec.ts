import { expect, type Page, test } from '@playwright/test';
import { requests } from './board';

// The login screen on a stubbed board with the login on: every board route answers 401 until POST /auth/login gets the
// right password, and again once `end()` is called. The rest is the preview's recording (login off).

const PASSWORD = 'a test password';
/** The board's answer without a login. */
const REFUSED = {
  status: 401,
  json: { error: 'unauthorized', detail: 'log in or send a valid token' },
};
const WIDTHS = [
  { name: '1280 px', size: { width: 1280, height: 800 } },
  { name: '375 px', size: { width: 375, height: 812 } },
];

type Board = {
  /** The session ends (timeout, or a new password). */
  end(): void;
  /** The next write reaches the browser as a network error, as a refused upload can. */
  loseNextWrite(): void;
  writes: string[];
};

async function stubAuth(page: Page, opts: { loggedIn?: boolean } = {}): Promise<Board> {
  let session = opts.loggedIn ?? false;
  let lose = false;
  const writes: string[] = [];
  await page.route(
    (url) => /^\/(device|node|auth|get_properties)(\/|$)/.test(url.pathname),
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === '/auth/state') {
        const scope = session ? 'admin' : null;
        await route.fulfill({ json: { enabled: true, authenticated: session, scope } });
      } else if (path === '/auth/login') {
        session = (request.postDataJSON() as { password: string }).password === PASSWORD;
        await route.fulfill(
          session
            ? { json: { status: 'ok' } }
            : { status: 401, json: { error: 'unauthorized', detail: 'wrong password' } },
        );
      } else if (path === '/auth/logout') {
        session = false;
        await route.fulfill({ status: 204 });
      } else {
        const write = request.method() !== 'GET';
        if (write) writes.push(path);
        if (write && lose) {
          lose = false;
          await route.abort('connectionreset');
        } else if (session) await route.fallback();
        else await route.fulfill(REFUSED);
      }
    },
  );
  return {
    end: () => {
      session = false;
    },
    loseNextWrite: () => {
      lose = true;
    },
    writes,
  };
}

const loginScreen = (page: Page) => page.getByRole('dialog', { name: 'Log in' });
const password = (page: Page) => loginScreen(page).getByLabel('Admin password');

async function logIn(page: Page, text = PASSWORD): Promise<void> {
  await password(page).fill(text);
  await password(page).press('Enter');
}

for (const { name, size } of WIDTHS) {
  test.describe(`Login at ${name}`, () => {
    test.use({ viewport: size });

    test.describe('On a deep link without a session', () => {
      test('shows the login screen, and after the login that page', async ({ page }) => {
        await stubAuth(page);
        await page.goto('/ui/ethernet');
        await expect(loginScreen(page)).toBeVisible();
        await expect(password(page)).toBeFocused();
        await expect(page.locator('[inert] main')).toHaveCount(1);

        await logIn(page, 'wrong');
        await expect(loginScreen(page).getByRole('alert')).toHaveText('Wrong password.');
        await expect(password(page)).toBeFocused();

        await logIn(page);
        await expect(loginScreen(page)).toHaveCount(0);
        await expect(page).toHaveURL(/\/ui\/ethernet$/);
        await expect(
          page.locator('main #networks').getByRole('region', { name: 'Untagged' }),
        ).toContainText('Link up');
        await expect(page.getByText('needs a login')).toHaveCount(0);
      });
    });
  });
}

test.describe('Login', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  const mdns = (page: Page) => page.getByRole('region', { name: 'mDNS' });
  const hostname = (page: Page) => mdns(page).getByLabel('Hostname', { exact: true });

  test.describe('On a session that ends while a form is edited', () => {
    test('a lost Save shows the login screen; the edits stay, and Save is not repeated', async ({
      page,
    }) => {
      const board = await stubAuth(page, { loggedIn: true });
      await page.goto('/ui/ethernet');
      await hostname(page).fill('edited');
      board.end();
      board.loseNextWrite();
      await mdns(page).getByRole('button', { name: 'Save' }).click();
      await expect(loginScreen(page)).toBeVisible();
      await expect(loginScreen(page)).toContainText('still on the page');

      await logIn(page);
      await expect(loginScreen(page)).toHaveCount(0);
      await expect(hostname(page)).toHaveValue('edited');
      await expect(mdns(page)).toContainText(
        'The connection was lost, and the board needs a login.',
      );
      expect(board.writes).toEqual(['/device/names']);
    });

    test('the focus goes back into the field', async ({ page }) => {
      const board = await stubAuth(page, { loggedIn: true });
      await page.goto('/ui/ethernet');
      await hostname(page).fill('edited');
      board.end();
      await expect(password(page)).toBeFocused({ timeout: 15000 });
      await logIn(page);
      await expect(hostname(page)).toBeFocused();
    });
  });

  test.describe('On a dialog of the page that is open when the session ends', () => {
    test('the login screen is over it and takes the keyboard', async ({ page }) => {
      const board = await stubAuth(page, { loggedIn: true });
      await page.goto('/ui/');
      await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible();
      await page.keyboard.press('/');
      await expect(page.getByRole('dialog', { name: 'Search pages' })).toBeVisible();
      board.end();
      await expect(password(page)).toBeFocused({ timeout: 15000 });
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      await expect(password(page)).toBeFocused();
      await logIn(page);
      await expect(loginScreen(page)).toHaveCount(0);
      await expect(page.getByRole('dialog', { name: 'Search pages' })).toBeVisible();
    });
  });

  test.describe('On a board whose stored password is damaged', () => {
    test('says so instead of asking for a password, and opens after auth reset', async ({
      page,
    }) => {
      let reset = false;
      await page.route(
        (url) => /^\/(device|node|auth)(\/|$)/.test(url.pathname),
        async (route) => {
          const { pathname } = new URL(route.request().url());
          const state = { enabled: !reset, authenticated: false, scope: null };
          if (pathname === '/auth/state')
            await route.fulfill({ json: { ...state, problem: reset ? null : 'password' } });
          else if (reset) await route.fallback();
          else await route.fulfill(REFUSED);
        },
      );
      await page.goto('/ui/ethernet');
      const screen = page.getByRole('dialog', { name: 'No password works' });
      await expect(screen).toContainText('The stored password is damaged.');
      await expect(screen).toContainText('auth reset');
      await expect(page.getByLabel('Admin password')).toHaveCount(0);

      reset = true;
      await expect(screen).toHaveCount(0, { timeout: 15000 });
      await expect(page.locator('main #networks')).toContainText('Link up');
    });
  });

  test.describe('On Log out', () => {
    test('locks the UI; the password is in no address and no storage', async ({ page }) => {
      const seen = requests(page);
      await stubAuth(page);
      await page.goto('/ui/');
      await logIn(page);
      await page.getByRole('button', { name: 'Log out' }).click();
      await expect(loginScreen(page)).toBeVisible();
      await expect(password(page)).toHaveValue('');
      expect(seen.filter((r) => decodeURIComponent(r.url()).includes(PASSWORD))).toEqual([]);
      const stored = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
      expect(stored).not.toContain(PASSWORD);
    });

    /** Everything of the page: its text and markup, and what its fields hold. */
    const contents = (page: Page) =>
      page.evaluate(() =>
        [
          document.documentElement.outerHTML,
          ...[...document.querySelectorAll('input, textarea')].map(
            (f) => (f as HTMLInputElement).value,
          ),
        ].join('\n'),
      );

    test('nothing the page showed or a person typed is left, in the other tab neither, nor after Back', async ({
      page,
      context,
    }) => {
      const session = await stubAuth(page, { loggedIn: true });
      const other = await context.newPage();
      const otherSession = await stubAuth(other, { loggedIn: true });
      await other.goto('/ui/ethernet');
      await hostname(other).fill('typed-elsewhere');

      await page.goto('/ui/');
      await page.getByRole('link', { name: 'Ethernet' }).first().click();
      await hostname(page).fill('typed-here');
      const shown = page.locator('main #networks').getByText(/\d+\.\d+\.\d+\.\d+/);
      const address =
        /\d+\.\d+\.\d+\.\d+/.exec((await shown.first().textContent()) ?? '')?.[0] ??
        'no address shown';
      expect(await contents(page)).toContain(address);
      expect(await contents(page)).toContain('typed-here');

      // One board: the session ends for both tabs.
      otherSession.end();
      await page.getByRole('button', { name: 'Log out' }).click();
      for (const [tab, typed] of [
        [page, 'typed-here'],
        [other, 'typed-elsewhere'],
      ] as const) {
        await expect(loginScreen(tab)).toContainText('This board needs a login.');
        await expect(loginScreen(tab)).not.toContainText('still on the page');
        const left = await contents(tab);
        expect(left).not.toContain(address);
        expect(left).not.toContain(typed);
      }

      await page.goBack();
      await expect(loginScreen(page)).toBeVisible();
      expect(await contents(page)).not.toContain(address);
      expect(session.writes).toEqual([]);

      // After a login the page is read again, without the edit.
      await page.goForward();
      await logIn(page);
      await expect(hostname(page)).not.toHaveValue('typed-here');
    });

    test('without an answer it says so and keeps the page', async ({ page }) => {
      await stubAuth(page, { loggedIn: true });
      await page.route('**/auth/logout', (route) => route.abort('connectionreset'));
      await page.goto('/ui/ethernet');
      await hostname(page).fill('edited');
      await page.getByRole('button', { name: 'Log out' }).click();
      await expect(page.getByText('You may still be logged in.')).toBeVisible();
      await expect(loginScreen(page)).toHaveCount(0);
      await expect(hostname(page)).toHaveValue('edited');
    });
  });
});

/** A board whose Security routes work: turning the login on logs this browser in, a new password logs it out. */
async function stubSecurity(page: Page) {
  const secret = `otbr_${'Xk3v-9fQ_7'.repeat(4)}abc`;
  const tokens: Record<string, unknown>[] = [];
  let enabled = false;
  let session = false;
  let hold: Promise<void> | null = null;
  await page.route(
    (url) => /^\/(device\/auth|device\/status|auth)(\/|$)/.test(url.pathname),
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      const body = request.postDataJSON() as Record<string, unknown> | null;
      if (hold && path === '/device/auth/tokens') await hold;
      if (path === '/auth/state') {
        const scope = session ? 'admin' : null;
        await route.fulfill({ json: { enabled, authenticated: session, scope } });
      } else if (path === '/auth/login') {
        session = true;
        await route.fulfill({ json: { status: 'ok' } });
      } else if (enabled && !session) {
        await route.fulfill(REFUSED);
      } else if (path === '/device/status') {
        await route.fallback();
      } else if (path === '/device/auth/tokens') {
        const made = {
          id: `1a2b3c4${tokens.length}`,
          name: body?.name,
          scope: body?.scope,
          created: null,
        };
        tokens.push({ ...made, last_used: null, connected: false });
        await route.fulfill({ status: 201, json: { ...made, token: secret } });
      } else {
        if (body) {
          enabled = body.enabled !== false;
          session = body.enabled === true;
        }
        await route.fulfill({
          json: body
            ? { status: 'ok' }
            : { enabled, clock_set: true, tokens, sessions: session ? 1 : 0 },
        });
      }
    },
  );
  return {
    secret,
    /** The login is on, and this browser is logged in. */
    logInAtStart() {
      enabled = true;
      session = true;
    },
    /** A request for a new token gets no answer until the returned function is called. */
    holdCreate() {
      let release = () => {};
      hold = new Promise((resolve) => {
        release = resolve;
      });
      return release;
    },
    end() {
      session = false;
    },
  };
}

test.describe('Security page', () => {
  test.describe('On Escape pressed again and again while a login is needed', () => {
    // Chromium closes a dialog by force then, and one Escape can reach the page's dialog under the login screen too.
    const escapeThenLogIn = async (page: Page) => {
      await expect(password(page)).toBeFocused({ timeout: 15000 });
      for (let i = 0; i < 8; i++) {
        await page.keyboard.press('Escape');
        // The dialogs' close events come a moment later. Each key: two swaps of the dialogs look like none.
        await page.waitForTimeout(50);
        await expect(password(page)).toBeFocused({ timeout: 500 });
      }
      await password(page).fill(PASSWORD);
      // Not possible on a screen that is covered.
      await page.getByRole('button', { name: 'Log in' }).click({ timeout: 3000 });
      await expect(loginScreen(page)).toHaveCount(0);
    };

    test('a dialog with something typed is under the login screen, and there after the login', async ({
      page,
    }) => {
      const board = await stubSecurity(page);
      board.logInAtStart();
      await page.goto('/ui/security');
      await page.getByRole('button', { name: 'New token' }).click();
      const dialog = page.getByRole('dialog', { name: 'New token' });
      await dialog.getByLabel('Name').fill('Typed before');
      board.end();
      await escapeThenLogIn(page);
      await expect(dialog.getByLabel('Name')).toHaveValue('Typed before');
    });

    test('a dialog whose request still runs is under the login screen, and there after the login', async ({
      page,
    }) => {
      const board = await stubSecurity(page);
      board.logInAtStart();
      const release = board.holdCreate();
      const polled = () => page.waitForResponse((r) => r.url().endsWith('/device/status'));
      await page.goto('/ui/security');
      await page.getByRole('button', { name: 'New token' }).click();
      // The request gives up after 5 s. The status poll, every 5 s, finds the session gone about 2 s after the click.
      await polled();
      await page.waitForTimeout(3000);
      board.end();
      await page.getByRole('button', { name: 'Create token' }).click();
      const dialog = page.getByRole('dialog', { name: 'New token' });
      await escapeThenLogIn(page);
      await expect(dialog).toBeVisible();
      release();
    });
  });
});

for (const { name, size } of WIDTHS) {
  test.describe(`Security page at ${name}`, () => {
    test.use({ viewport: size });

    const main = (page: Page) => page.getByRole('main');
    const login = (page: Page) => main(page).getByRole('region', { name: 'Login' });

    test('turn the login on, create a token, see it once; a new password asks for a login', async ({
      page,
    }) => {
      const { secret } = await stubSecurity(page);
      // The board's http://<ip>/ is no secure context and has no navigator.clipboard.
      await page.addInitScript(() => {
        Object.defineProperty(Navigator.prototype, 'clipboard', { get: () => undefined });
        document.addEventListener('copy', () => {
          const field = document.activeElement as HTMLTextAreaElement;
          Reflect.set(window, 'copied', field.value);
        });
      });
      await page.goto('/ui/security');
      await expect(main(page).getByText('Open to your network', { exact: true })).toBeVisible();
      await login(page).getByLabel('New admin password').fill(PASSWORD);
      await login(page).getByLabel('Repeat password').fill(PASSWORD);
      await page.keyboard.press('Enter');
      await expect(main(page).getByText('Login on', { exact: true })).toBeVisible();
      await expect(login(page)).toContainText('1 browser logged in.');
      await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible();

      await main(page).getByRole('button', { name: 'New token' }).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByRole('radio', { name: 'Home Assistant, Thread' })).toBeFocused();
      await dialog.getByLabel('Name').press('Enter');
      const url = dialog.getByText(`:${secret}@`);
      await expect(url).toHaveText(/^http:\/\/ha:otbr_/);
      const inside = await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth);
      expect(inside).toBe(true);

      // Chromium closes a dialog by force on the second Escape in a row.
      for (let i = 0; i < 4; i++) {
        await page.keyboard.press('Escape');
        await page.waitForTimeout(50);
        await expect(url).toBeVisible();
      }
      await dialog.getByRole('button', { name: 'Copy' }).focus();

      await expect(dialog.getByRole('button', { name: 'Copy' })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(dialog.getByRole('status')).toHaveText('Copied');
      expect(await page.evaluate(() => Reflect.get(window, 'copied'))).toBe(
        await url.textContent(),
      );

      await dialog.getByRole('button', { name: 'Done' }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(main(page).getByRole('button', { name: 'New token' })).toBeFocused();
      const tokens = main(page).getByRole('region', { name: 'API tokens' });
      await expect(tokens.getByRole('listitem')).toHaveCount(1);
      expect(await page.content()).not.toContain(secret);
      const stored = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
      expect(stored).not.toContain(secret);

      await login(page).getByRole('button', { name: 'Change password' }).click();
      await page.getByRole('dialog').getByLabel('Current password').fill(PASSWORD);
      await page.getByRole('dialog').getByLabel('New admin password').fill('another password');
      await page.getByRole('dialog').getByLabel('Repeat password').fill('another password');
      await page.keyboard.press('Enter');
      await expect(loginScreen(page)).toBeVisible();
      await logIn(page, 'another password');
      await expect(loginScreen(page)).toHaveCount(0);
      await expect(login(page)).toContainText('The password is changed.');
    });
  });
}
