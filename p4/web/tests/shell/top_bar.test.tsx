import { signal } from '@preact/signals';
import { cleanup, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';
import type { Theme } from '../../src/lib/theme';
import { TopBar } from '../../src/shell/top_bar';

const theme: Theme = { choice: signal('system'), effective: signal('light'), cycle: () => {} };

afterEach(cleanup);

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
});
