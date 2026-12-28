import { signal } from '@preact/signals';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Theme } from '../../src/lib/theme';
import { NAV } from '../../src/shell/nav';
import { SearchBox } from '../../src/shell/search_box';
import { TopBar } from '../../src/shell/top_bar';
import { holdLeaving } from '../../src/state/leave';

const all = NAV.flatMap((g) => g.items);

afterEach(() => {
  act(() => cleanup());
  document.body.innerHTML = '';
});

function theme(): Theme {
  return { choice: signal('system'), effective: signal('light'), cycle: () => {} };
}

function mountBox(onClose = vi.fn()) {
  window.history.replaceState(null, '', '/ui/');
  render(
    <LocationProvider scope="/ui/">
      <SearchBox open onClose={onClose} />
    </LocationProvider>,
  );
  return { onClose, input: screen.getByRole('combobox') as HTMLInputElement };
}

function mountBar() {
  window.history.replaceState(null, '', '/ui/');
  return render(
    <LocationProvider scope="/ui/">
      <input aria-label="elsewhere" />
      {/* biome-ignore lint/a11y/useSemanticElements: a contenteditable region is what the key handler must skip */}
      <div contentEditable role="textbox" tabIndex={0} aria-label="editable" />
      <select aria-label="pick">
        <option>a</option>
      </select>
      <TopBar theme={theme()} pageTitle={null} segments={[]} />
    </LocationProvider>,
  );
}

/** The search combobox (the test page has a select, which is a combobox too). */
const box = () => screen.getByRole('combobox', { name: 'Search pages' });

const key = (target: Element | Document, init: KeyboardEventInit) =>
  fireEvent.keyDown(target, { bubbles: true, cancelable: true, ...init });

describe('SearchBox', () => {
  describe('on a page that holds', () => {
    it('closes, and goes only when the page lets it', () => {
      const ask = vi.fn();
      const release = holdLeaving(ask);
      const { input, onClose } = mountBox();
      fireEvent.input(input, { target: { value: 'logs' } });
      key(input, { key: 'Enter' });
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(location.pathname).toBe('/ui/');
      release();
      act(() => ask.mock.calls[0]?.[0]());
      expect(location.pathname).toBe('/ui/logs');
    });
  });

  describe('when open', () => {
    it('has a combobox with focus, wired to a listbox of every page', () => {
      const { input } = mountBox();
      expect(document.activeElement).toBe(input);
      expect(input.getAttribute('aria-expanded')).toBe('true');
      const list = screen.getByRole('listbox');
      expect(input.getAttribute('aria-controls')).toBe(list.id);
      expect(screen.getAllByRole('option')).toHaveLength(all.length);
    });

    it('highlights the first option through aria-activedescendant', () => {
      const { input } = mountBox();
      const first = screen.getAllByRole('option')[0];
      expect(first?.getAttribute('aria-selected')).toBe('true');
      expect(input.getAttribute('aria-activedescendant')).toBe(first?.id);
    });
  });

  describe('when closed', () => {
    it('renders no options', () => {
      render(
        <LocationProvider scope="/ui/">
          <SearchBox open={false} onClose={() => {}} />
        </LocationProvider>,
      );
      expect(screen.queryByRole('option')).toBeNull();
    });
  });

  describe('on typing', () => {
    it('filters the options and highlights the first', () => {
      const { input } = mountBox();
      fireEvent.input(input, { target: { value: 'vlan' } });
      const opts = screen.getAllByRole('option');
      expect(opts.map((o) => o.textContent)).toEqual([expect.stringContaining('Ethernet')]);
      expect(opts[0]?.getAttribute('aria-selected')).toBe('true');
    });
  });

  describe('on Enter', () => {
    it('navigates to the first result and closes', () => {
      const { input, onClose } = mountBox();
      fireEvent.input(input, { target: { value: 'eth' } });
      key(input, { key: 'Enter' });
      expect(window.location.pathname).toBe('/ui/ethernet');
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('navigates to the highlighted result after ArrowDown', () => {
      const { input } = mountBox();
      key(input, { key: 'ArrowDown' });
      key(input, { key: 'Enter' });
      expect(window.location.pathname).toBe(all[1]?.route);
    });

    it('does nothing when there are no results', () => {
      const { input, onClose } = mountBox();
      fireEvent.input(input, { target: { value: 'zzzqqq' } });
      key(input, { key: 'Enter' });
      expect(onClose).not.toHaveBeenCalled();
      expect(window.location.pathname).toBe('/ui/');
    });
  });

  describe('on a click on an option', () => {
    it('navigates there and closes', () => {
      const { onClose } = mountBox();
      fireEvent.click(screen.getByRole('option', { name: /Logs/ }));
      expect(window.location.pathname).toBe('/ui/logs');
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  describe('on ArrowDown / ArrowUp', () => {
    it('moves the highlighted result and stops at the ends', () => {
      const { input } = mountBox();
      const sel = () =>
        screen.getAllByRole('option').findIndex((o) => o.getAttribute('aria-selected') === 'true');
      key(input, { key: 'ArrowDown' });
      expect(sel()).toBe(1);
      expect(input.getAttribute('aria-activedescendant')).toBe(
        screen.getAllByRole('option')[1]?.id,
      );
      key(input, { key: 'ArrowUp' });
      expect(sel()).toBe(0);
      key(input, { key: 'ArrowUp' });
      expect(sel()).toBe(0);
      for (let n = 0; n < all.length + 3; n += 1) key(input, { key: 'ArrowDown' });
      expect(sel()).toBe(all.length - 1);
    });
  });

  describe('on Escape', () => {
    it('asks to close', () => {
      const { input, onClose } = mountBox();
      key(input, { key: 'Escape' });
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  describe('on no results', () => {
    it('says "No page matches"', () => {
      const { input } = mountBox();
      fireEvent.input(input, { target: { value: 'zzzqqq' } });
      expect(screen.getByText('No page matches')).toBeTruthy();
      expect(screen.queryByRole('option')).toBeNull();
      expect(input.hasAttribute('aria-activedescendant')).toBe(false);
    });
  });
});

describe('TopBar search', () => {
  it('has a "Search pages" button whose tooltip shows the shortcut', () => {
    mountBar();
    const b = screen.getByRole('button', { name: 'Search pages' });
    expect(b.getAttribute('title')).toContain('/');
    expect(b.getAttribute('title')).toContain('Ctrl+K');
  });

  describe('on a click on the button', () => {
    it('opens the box with focus in the input', () => {
      mountBar();
      fireEvent.click(screen.getByRole('button', { name: 'Search pages' }));
      expect(document.activeElement).toBe(box());
    });
  });

  describe('on "/" pressed outside a text field', () => {
    it('opens with focus in the input and prevents the "/" being typed', () => {
      mountBar();
      const ev = new KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true });
      act(() => {
        document.body.dispatchEvent(ev);
      });
      expect(ev.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(box());
    });
  });

  describe('on "/" typed inside a text field', () => {
    it.each([['elsewhere'], ['pick'], ['editable']])('does not open from %s', (name) => {
      mountBar();
      const el = screen.getByLabelText(name) as HTMLElement;
      el.focus();
      key(el, { key: '/' });
      expect(screen.queryByRole('combobox', { name: 'Search pages' })).toBeNull();
    });
  });

  describe('on Ctrl+K or Cmd+K', () => {
    it.each([['ctrlKey'], ['metaKey']])('opens anywhere, even in a text field, with %s', (mod) => {
      mountBar();
      const field = screen.getByLabelText('elsewhere') as HTMLElement;
      field.focus();
      const ev = new KeyboardEvent('keydown', {
        key: 'k',
        [mod]: true,
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        field.dispatchEvent(ev);
      });
      expect(ev.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(box());
    });
  });

  describe('on Escape', () => {
    it('closes and returns focus to where it was', () => {
      mountBar();
      const field = screen.getByLabelText('elsewhere') as HTMLElement;
      field.focus();
      key(field, { key: 'k', ctrlKey: true });
      key(box(), { key: 'Escape' });
      expect(screen.queryByRole('combobox', { name: 'Search pages' })).toBeNull();
      expect(document.activeElement).toBe(field);
    });
  });

  describe('on Enter', () => {
    it('navigates and closes', () => {
      mountBar();
      key(document.body, { key: '/' });
      const input = box();
      fireEvent.input(input, { target: { value: 'logs' } });
      key(input, { key: 'Enter' });
      expect(window.location.pathname).toBe('/ui/logs');
      expect(screen.queryByRole('combobox', { name: 'Search pages' })).toBeNull();
    });
  });

  describe('on unmount', () => {
    it('removes the key listener', () => {
      const add = vi.spyOn(document, 'addEventListener');
      const remove = vi.spyOn(document, 'removeEventListener');
      mountBar();
      act(() => cleanup());
      const added = add.mock.calls.filter((c) => c[0] === 'keydown');
      expect(added.length).toBeGreaterThan(0);
      for (const [, fn] of added) {
        expect(remove.mock.calls.some((c) => c[0] === 'keydown' && c[1] === fn)).toBe(true);
      }
      add.mockRestore();
      remove.mockRestore();
    });
  });
});
