import { act, cleanup, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';
import { NAV, type NavItem } from '../../src/shell/nav';
import { PlaceholderPage } from '../../src/shell/placeholder_page';

afterEach(() => {
  act(() => cleanup());
});

/** A NAV item with an old page; no page is a placeholder any more, so the test borrows Topology's. */
const ITEM = NAV.flatMap((g) => g.items).find((i) => i.id === 'topology') as NavItem;

describe('placeholder_page', () => {
  describe('On an item with an old page', () => {
    it('shows its heading and the link "Open the old <label> page" to that page', () => {
      render(<PlaceholderPage item={ITEM} />);
      expect(screen.getByRole('heading', { name: 'Topology' })).toBeTruthy();
      expect(
        screen.getByRole('link', { name: 'Open the old Topology page' }).getAttribute('href'),
      ).toBe('/topology.html');
    });
  });
});
