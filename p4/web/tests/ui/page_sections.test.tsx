import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PageSections } from '../../src/ui/page_sections';
import { viewport } from './dialog_stub';

const realMatchMedia = window.matchMedia;
afterEach(() => {
  cleanup();
  history.replaceState(null, '', '/');
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  window.matchMedia = realMatchMedia;
});

const SECTIONS = [
  { id: 'setup', title: 'Setup', summary: 'Split', content: <p>setup body</p> },
  { id: 'names', title: 'Names', summary: 'otbr.local', content: <p>names body</p> },
  { id: 'time', title: 'Time', content: <p>time body</p> },
];

describe('PageSections', () => {
  describe('on a wide screen', () => {
    it('every section is open and the index links to each section id', () => {
      viewport({ phone: false });
      render(<PageSections sections={SECTIONS} />);
      for (const t of ['setup body', 'names body', 'time body'])
        expect(screen.getByText(t)).toBeTruthy();
      const index = screen.getByRole('navigation', { name: 'On this page' });
      const links = [...index.querySelectorAll('a')].map((a) => [
        a.textContent,
        a.getAttribute('href'),
      ]);
      expect(links).toEqual([
        ['Setup', '#setup'],
        ['Names', '#names'],
        ['Time', '#time'],
      ]);
      for (const s of SECTIONS) expect(document.getElementById(s.id)).not.toBeNull();
    });
  });

  describe('on a phone', () => {
    it('each section is a closed Fold except the first; opening one shows its content', () => {
      viewport({ phone: true });
      render(<PageSections sections={SECTIONS} />);
      expect(screen.queryByRole('navigation', { name: 'On this page' })).toBeNull();
      expect(screen.getByText('setup body')).toBeTruthy();
      expect(screen.queryByText('names body')).toBeNull();
      expect(screen.getByText('otbr.local')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: /Names/ }));
      expect(screen.getByText('names body')).toBeTruthy();
    });
  });

  describe('on a phone, a section asking for attention', () => {
    it('opens, and can still be closed', async () => {
      viewport({ phone: true });
      const view = (attention: boolean) => (
        <PageSections
          sections={[
            { id: 'a', title: 'A', content: <p>a body</p> },
            { id: 'b', title: 'B', content: <p>b body</p>, attention },
          ]}
        />
      );
      const { rerender } = render(view(false));
      expect(screen.queryByText('b body')).toBeNull();
      rerender(view(true));
      expect(screen.getByText('b body')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: /^B/ }));
      expect(screen.queryByText('b body')).toBeNull();
    });
  });

  describe('on an address with #section-id', () => {
    it.each([false, true])('opens that section and scrolls it into view (phone %s)', (phone) => {
      const scroll = vi.fn();
      Element.prototype.scrollIntoView = scroll;
      history.replaceState(null, '', '/page#time');
      viewport({ phone });
      render(<PageSections sections={SECTIONS} />);
      expect(screen.getByText('time body')).toBeTruthy();
      expect(scroll).toHaveBeenCalledTimes(1);
      expect((scroll.mock.contexts[0] as Element).id).toBe('time');
    });

    it.each(['#elsewhere', '#%E0%A4%A'])('does nothing for %s, which is no section', (hash) => {
      const scroll = vi.fn();
      Element.prototype.scrollIntoView = scroll;
      history.replaceState(null, '', `/page${hash}`);
      viewport({ phone: true });
      render(<PageSections sections={SECTIONS} />);
      expect(screen.queryByText('time body')).toBeNull();
      expect(scroll).not.toHaveBeenCalled();
    });
  });
});
