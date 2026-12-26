import { signal } from '@preact/signals';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Theme } from '../../src/lib/theme';
import { TopBar } from '../../src/shell/top_bar';
import { auth } from '../../src/state/auth';
import { locked } from '../../src/state/lock';
import { stubDialog } from '../ui/dialog_stub';

const theme: Theme = { choice: signal('system'), effective: signal('light'), cycle: () => {} };

afterEach(() => {
  cleanup();
  auth.value = null;
  locked.value = false;
  vi.unstubAllGlobals();
});

const logOut = () => screen.queryByRole('button', { name: 'Log out' });

describe('TopBar', () => {
  describe('On no page title (wide layout, or the list on a phone)', () => {
    it('shows the project icon before the name; the link is still named "OTBR"', () => {
      render(<TopBar theme={theme} pageTitle={null} segments={[]} />);
      const brand = screen.getByRole('link', { name: 'OTBR' });
      expect(brand.getAttribute('href')).toBe('/ui/');
      const mark = brand.querySelector('svg') as SVGSVGElement;
      expect(mark.getAttribute('viewBox')).toBe('0 0 64 64');
      expect(mark.getAttribute('aria-hidden')).toBe('true');
      expect(brand.firstElementChild).toBe(mark);
      expect(brand.textContent).toBe('OTBR');
    });
  });

  describe('On a page title (a page on a phone)', () => {
    it('shows the back link and the title, not the icon', () => {
      const { container } = render(<TopBar theme={theme} pageTitle="Board" segments={[]} />);
      expect(screen.queryByRole('link', { name: 'OTBR' })).toBeNull();
      expect(screen.getByRole('heading', { level: 1, name: 'Board' })).toBeTruthy();
      expect(container.querySelector('svg[viewBox="0 0 64 64"]')).toBeNull();
    });
  });

  describe('On auth on and a session', () => {
    it('shows Log out, which loads the page anew', async () => {
      const reload = vi.spyOn(location, 'reload').mockImplementation(() => {});
      vi.stubGlobal(
        'fetch',
        vi.fn(async (path: string) =>
          path === '/auth/logout'
            ? new Response(null, { status: 204 })
            : new Response('{"enabled":true,"authenticated":false,"scope":null}'),
        ),
      );
      auth.value = { enabled: true, authenticated: true, scope: 'admin' };
      render(<TopBar theme={theme} pageTitle={null} segments={[]} />);
      fireEvent.click(logOut() as HTMLElement);
      await act(() => new Promise<void>((r) => setTimeout(r, 0)));
      expect(reload).toHaveBeenCalledTimes(1);
      reload.mockRestore();
    });

    it('says why when the logout failed', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          throw new TypeError('down');
        }),
      );
      auth.value = { enabled: true, authenticated: true, scope: 'admin' };
      render(<TopBar theme={theme} pageTitle={null} segments={[]} />);
      fireEvent.click(logOut() as HTMLElement);
      await act(() => new Promise<void>((r) => setTimeout(r, 0)));
      expect(screen.getByRole('alert').textContent).toContain('You may still be logged in.');
      expect(locked.value).toBe(false);
    });
  });

  describe('On auth off or unknown', () => {
    it.each([null, { enabled: false, authenticated: false, scope: null }])(
      'does not show Log out (%o)',
      (state) => {
        auth.value = state;
        render(<TopBar theme={theme} pageTitle={null} segments={[]} />);
        expect(logOut()).toBeNull();
      },
    );
  });

  describe('On a locked UI', () => {
    it('Ctrl+K does not open the search over the login screen', () => {
      stubDialog();
      render(<TopBar theme={theme} pageTitle={null} segments={[]} />);
      const search = screen.getByLabelText('Search pages', { selector: 'dialog' });
      locked.value = true;
      act(() => {
        fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
      });
      expect(search.hasAttribute('open')).toBe(false);
      locked.value = false;
      act(() => {
        fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
      });
      expect(search.hasAttribute('open')).toBe(true);
    });
  });
});
