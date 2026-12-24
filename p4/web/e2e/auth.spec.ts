import { expect, type Page, test } from '@playwright/test';
import { requests } from './board';

// The login screen on a stubbed board with the login on: every board route answers 401 until POST /auth/login gets the
// right password, and again once `end()` is called. The rest is the preview's recording (login off).

const PASSWORD = 'a test password';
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
        else await route.fulfill({ status: 401, json: { error: 'unauthorized' } });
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
  });
});
