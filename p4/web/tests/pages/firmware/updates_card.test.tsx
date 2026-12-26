import { act, cleanup, fireEvent, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onLostWrite, onUnauthorized } from '../../../src/api/client';
import { REBOOT_TEXT } from '../../../src/pages/firmware/logic';
import { auth, startAuth } from '../../../src/state/auth';
import { locked } from '../../../src/state/lock';
import { operation } from '../../../src/state/operation';
import { RELEASE, UPDATE, u } from './fixtures';
import {
  board,
  card,
  FW_STATUS,
  line,
  open,
  paths,
  posts,
  reload,
  settle,
  setup,
  store,
} from './harness';

beforeEach(setup);
afterEach(() => {
  act(() => cleanup());
  onLostWrite(async () => false);
  onUnauthorized(() => {});
  locked.value = false;
  auth.value = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const upd = () => card('Updates from GitHub');
const text = () => screen.getByRole('region', { name: 'Updates from GitHub' }).textContent ?? '';
const install = () => upd().queryByRole('button', { name: /^Install/ }) as HTMLButtonElement | null;
const check = () => upd().getByRole('button', { name: 'Check again' }) as HTMLButtonElement;
const msg = () => line('upd-message');
async function confirm() {
  fireEvent.click(install() as HTMLButtonElement);
  await settle();
  const dialog = screen.getByRole('dialog');
  return dialog;
}
async function confirmAndGo() {
  const dialog = await confirm();
  fireEvent.click(within(dialog).getAllByRole('button').at(-1) as HTMLElement);
  await settle();
}

describe('UpdatesCard', () => {
  describe('On a page opened never checked', () => {
    it('starts a check and follows it every 5 s until it is done', async () => {
      board.updates = [
        u({ state: 'never', release: null, checked_age_s: null }),
        u({ state: 'checking' }),
        UPDATE,
      ];
      await open();
      expect(paths().slice(0, 2)).toEqual(['GET /device/update', 'GET /device/update?check=true']);
      expect(upd().getByText('Checking')).toBeTruthy();
      expect(msg().textContent).toBe('Checking GitHub for the latest release...');
      expect(check().disabled).toBe(true);
      await settle(5000);
      await settle(5000);
      expect(upd().getByText('v0.4.0 available')).toBeTruthy();
      expect(msg().textContent).toBe('');
      expect(check().disabled).toBe(false);
      expect(paths().filter((p) => p.includes('check=true'))).toHaveLength(1);
    });
  });

  describe('On a fresh check', () => {
    it('is not repeated on open', async () => {
      board.updates = [u({ checked_age_s: 30 })];
      await open();
      expect(paths()).toEqual(['GET /device/update']);
    });
  });

  describe('On a done check', () => {
    it('shows the release and what is installed', async () => {
      await open();
      expect(upd().getByText('v0.4.0 available')).toBeTruthy();
      expect(text()).toContain('just now');
      expect(text()).toContain('half a minute');
      expect(install()?.textContent).toBe('Install v0.4.0 and reboot');
      expect(text()).toContain('installed: 1.0');
      expect(text()).toContain('installed: 2.1');
      expect(upd().getByRole('link', { name: 'release notes' }).getAttribute('href')).toBe(
        RELEASE.url,
      );
      expect(upd().getByRole('link', { name: 't3hk0d3/esp32-p4-otbr' })).toBeTruthy();
    });

    it('has no Install when up to date', async () => {
      board.updates = [u({ app: 'same', rcp_differs: false })];
      await open();
      expect(install()).toBeNull();
      expect(upd().getByText('Up to date')).toBeTruthy();
    });

    it('links only https URLs; server text is text', async () => {
      board.updates = [
        u({
          repo_url: 'javascript:alert(1)',
          release: { ...RELEASE, tag: '<b>x</b>', url: 'http://x/notes' },
        }),
      ];
      await open();
      expect(upd().queryByRole('link')).toBeNull();
      expect(upd().getByText('<b>x</b> available')).toBeTruthy();
      expect(
        screen.getByRole('region', { name: 'Updates from GitHub' }).querySelector('b'),
      ).toBeNull();
    });
  });

  describe('On Check again', () => {
    it('sends check=true; a busy answer shows as an error', async () => {
      await open();
      board.checkAnswer = {
        status: 409,
        body: { error: 'busy', detail: 'another operation runs' },
      };
      fireEvent.click(check());
      await settle();
      expect(paths().filter((p) => p.includes('check=true'))).toHaveLength(1);
      expect(msg().textContent).toBe('The device is busy: another operation runs');
      expect(msg().querySelector('[data-tone="error"]')).not.toBeNull();
    });
  });

  describe('On a check failing', () => {
    it('shows the cause as an error and keeps the release', async () => {
      board.updates = [
        u({ state: 'failed', error: 'TLS handshake failed (u)', checked_age_s: 10 }),
      ];
      await open();
      expect(upd().getByText('Check failed')).toBeTruthy();
      expect(msg().textContent).toBe(
        'The check failed: TLS handshake failed (u). The board needs internet access and DNS.',
      );
      expect(text()).toContain('just now (the last check failed)');
      expect(install()).not.toBeNull();
    });
  });

  describe('On Install', () => {
    it('cancelled sends nothing', async () => {
      await open();
      const dialog = await confirm();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      await settle();
      expect(posts()).toEqual([]);
      expect(operation.value).toBeNull();
    });

    it('confirmed POSTs inside a long operation with the progress line', async () => {
      let answer: (r: Response) => void = () => {};
      board.post = () => new Promise<Response>((r) => (answer = r));
      await open();
      const dialog = await confirm();
      expect(dialog.textContent).toContain('v0.4.0');
      expect(dialog.textContent).toContain('1.0');
      fireEvent.click(within(dialog).getAllByRole('button').at(-1) as HTMLElement);
      await settle();
      expect(posts()).toEqual(['POST /device/update']);
      expect(msg().textContent).toBe(
        'The device is downloading v0.4.0 from GitHub and installing it ...',
      );
      expect(install()?.disabled).toBe(true);
      expect(check().disabled).toBe(true);
      answer(new Response(JSON.stringify({ rebooting: false }), { status: 200 }));
      await settle();
    });

    it('an older release is forced', async () => {
      board.updates = [u({ app: 'older' })];
      board.post = () => ({ status: 200, body: { rebooting: true } });
      await open();
      await confirmAndGo();
      expect(posts()).toEqual(['POST /device/update?force=1']);
    });

    it('a reboot reply stores the keys, waits for the board and reloads once', async () => {
      let probes = 0;
      board.diag = () => {
        probes += 1;
        return probes === 2 ? 'down' : { status: 200, body: { uptime_s: probes === 1 ? 101 : 3 } };
      };
      board.post = () => ({
        status: 200,
        body: { rebooting: true, rcp: 'failed', detail: 'cut off' },
      });
      await open();
      await confirmAndGo();
      expect(store.get('ota:before')).toBe('1.0');
      expect(JSON.parse(store.get('update:after') ?? '')).toEqual({ rcpFailed: 'cut off' });
      expect(msg().textContent).toBe(REBOOT_TEXT);
      expect(operation.value).not.toBeNull();
      await settle(10000);
      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('a reply without a reboot shows the radio text, refreshes and checks again', async () => {
      board.updates = [u({ app: 'same' })];
      board.post = () => ({ status: 200, body: { rebooting: false } });
      await open();
      await confirmAndGo();
      expect(msg().textContent).toBe('Radio firmware installed: 20261108T115904Z-9f3a21c.');
      expect(paths()).toContain('GET /device/status');
      expect(paths()).toContain('GET /device/update?check=true');
      expect(operation.value).toBeNull();
    });

    it('an error shows as an error and the buttons come back', async () => {
      board.post = () => ({
        status: 409,
        body: { error: 'up_to_date', detail: 'nothing to install' },
      });
      await open();
      await confirmAndGo();
      expect(msg().textContent).toBe('The device is busy: nothing to install');
      expect(install()?.disabled).toBe(false);
      expect(check().disabled).toBe(false);
    });

    it('with sessionStorage throwing still runs, without an exception', async () => {
      vi.stubGlobal('sessionStorage', {
        getItem: () => {
          throw new Error('denied');
        },
        setItem: () => {
          throw new Error('denied');
        },
        removeItem: () => {
          throw new Error('denied');
        },
      });
      board.post = () => ({ status: 200, body: { rebooting: true } });
      await open();
      await confirmAndGo();
      expect(posts()).toEqual(['POST /device/update']);
      expect(msg().textContent).toBe(REBOOT_TEXT);
    });
  });

  describe('On the reload after an update', () => {
    it('shows the note with the radio failure as an error, then clears the keys', async () => {
      store.set('ota:before', '0.9');
      store.set('update:after', JSON.stringify({ rcpFailed: 'cut off' }));
      board.updates = [u({ checked_age_s: 30 })];
      await open();
      expect(msg().textContent).toBe(
        'Update done: the board now runs 1.0 (before: 0.9). The Border Router was updated, but the radio firmware was not: cut off. Install again to update the radio firmware only.',
      );
      expect(msg().querySelector('[data-tone="error"]')).not.toBeNull();
      expect(store.size).toBe(0);
    });

    it('a rolled-back reload does not say the Border Router was updated', async () => {
      store.set('ota:before', '1.0');
      store.set('update:after', JSON.stringify({ rcpFailed: 'cut off' }));
      await open();
      expect(msg().textContent).toMatch(/^The board is back and still runs 1.0/);
      expect(msg().textContent).toContain('The radio firmware was not updated either: cut off.');
    });

    it('without a radio failure the note is plain', async () => {
      store.set('ota:before', '0.9');
      store.set('update:after', JSON.stringify({ rcpFailed: null }));
      await open();
      expect(msg().textContent).toBe('Update done: the board now runs 1.0 (before: 0.9).');
      expect(msg().querySelector('[data-tone="plain"]')).not.toBeNull();
    });

    it('a manual bundle install notes in the Border Router card', async () => {
      store.set('ota:before', '0.9');
      await open();
      expect(line('ota-message').textContent).toBe(
        'Update done: the board now runs 1.0 (before: 0.9).',
      );
      expect(store.size).toBe(0);
    });
  });

  describe('On a factory install', () => {
    const FACTORY = { ...FW_STATUS, fault_reason: 'esp-hosted firmware' };

    it('posts the installer, then the update, with the prefix', async () => {
      board.updates = [u({ app: 'same' })];
      board.post = (p) =>
        p.startsWith('/device/radio/firmware')
          ? { status: 200, body: { installed: null } }
          : { status: 200, body: { rebooting: false } };
      await open(FACTORY);
      const dialog = await confirm();
      expect(dialog.textContent).toContain('power off');
      fireEvent.click(within(dialog).getAllByRole('button').at(-1) as HTMLElement);
      await settle();
      expect(posts()).toEqual([
        `POST /device/radio/firmware?from_url=${encodeURIComponent(RELEASE.installer_url as string)}`,
        'POST /device/update',
      ]);
      expect(msg().textContent).toMatch(/^c6_installer\.bin installed\. Radio firmware installed/);
    });

    it('a connection lost when the session ended too keeps the power warning', async () => {
      board.auth = { enabled: true, authenticated: false, scope: null };
      const stopAuth = startAuth();
      await settle();
      locked.value = false;
      auth.value = { enabled: true, authenticated: true, scope: 'admin' };
      board.post = () => 'down';
      await open(FACTORY);
      await confirmAndGo();
      expect(locked.value).toBe(true);
      expect(msg().textContent).toContain('may still be installing');
      expect(msg().textContent).toContain('without powering off');
      expect(posts()).toHaveLength(1);
      stopAuth();
    });

    it("the installer's failure stops before the update", async () => {
      board.post = () => ({ status: 502, body: { error: 'fetch_failed', detail: 'x' } });
      await open(FACTORY);
      await confirmAndGo();
      expect(posts()).toHaveLength(1);
      expect(msg().textContent).toContain('no c6_installer.bin');
      expect(operation.value).toBeNull();
    });

    it('a wrong installer with a new bundle goes on to the update without the prefix', async () => {
      board.post = (p) =>
        p.startsWith('/device/radio/firmware')
          ? {
              status: 400,
              body: {
                error: 'invalid_image',
                detail: 'wrong c6_installer.bin: base-1, need base-2',
              },
            }
          : { status: 200, body: { rebooting: true } };
      await open(FACTORY);
      await confirmAndGo();
      expect(posts()[1]).toBe('POST /device/update');
      expect(msg().textContent).toBe(REBOOT_TEXT);
    });

    it('a wrong installer without a new bundle stops with both versions', async () => {
      board.updates = [u({ app: 'same' })];
      board.post = () => ({
        status: 400,
        body: { error: 'invalid_image', detail: 'wrong c6_installer.bin: base-1, need base-2' },
      });
      await open(FACTORY);
      await confirmAndGo();
      expect(posts()).toHaveLength(1);
      expect(msg().textContent).toContain('base-1');
      expect(msg().textContent).toContain('base-2');
    });
  });

  describe('On leaving during an install and coming back', () => {
    it('the progress line still shows and every install button stays disabled', async () => {
      board.post = () => new Promise<Response>(() => {});
      await open();
      await confirmAndGo();
      act(() => cleanup());
      await settle(1000);
      await open();
      expect(msg().textContent).toBe(
        'The device is downloading v0.4.0 from GitHub and installing it ...',
      );
      expect(install()?.disabled).toBe(true);
      expect(
        (
          card('Border Router').getByRole('button', {
            name: 'Install and reboot',
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(true);
    });
  });

  describe('On a phone after a manual install reload', () => {
    it('the Border Router section opens with the note', async () => {
      window.matchMedia = ((q: string) => ({
        matches: q.includes('max-width'),
        media: q,
        addEventListener: () => {},
        removeEventListener: () => {},
      })) as unknown as typeof window.matchMedia;
      store.set('ota:before', '0.9');
      await open();
      expect(line('ota-message').textContent).toBe(
        'Update done: the board now runs 1.0 (before: 0.9).',
      );
    });
  });
});
