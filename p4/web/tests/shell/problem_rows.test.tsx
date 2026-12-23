import { cleanup, render, screen, within } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';
import { ProblemRows } from '../../src/shell/problem_rows';
import type { ProblemRow } from '../../src/shell/status_logic';

afterEach(cleanup);

const ROWS: ProblemRow[] = [
  {
    id: 'radio-fault',
    health: 'fault',
    title: 'Radio fault',
    text: 'The radio stopped answering.',
    href: '/ui/radios',
    action: 'Open Radios',
  },
  {
    id: 'update',
    health: 'warn',
    title: 'Firmware 0.8.0 available',
    text: 'You run 0.7.0',
    href: '/ui/firmware',
    action: 'Update',
  },
];

describe('ProblemRows', () => {
  describe('on no rows', () => {
    it('renders nothing', () => {
      const { container } = render(<ProblemRows rows={[]} />);
      expect(container.textContent).toBe('');
    });
  });

  describe('on rows', () => {
    it('shows each title, text, light and its action link in order', () => {
      render(<ProblemRows rows={ROWS} />);
      const items = within(screen.getByRole('list', { name: 'Problems' })).getAllByRole('listitem');
      expect(items.length).toBe(2);
      const [fault, offer] = items as [HTMLElement, HTMLElement];
      expect(within(fault).getByText('Radio fault')).toBeTruthy();
      expect(within(fault).getByText('The radio stopped answering.')).toBeTruthy();
      expect(fault.querySelector('[data-health="fault"]')).not.toBeNull();
      expect(within(fault).getByRole('link', { name: 'Open Radios' }).getAttribute('href')).toBe(
        '/ui/radios',
      );
      expect(offer.querySelector('[data-health="warn"]')).not.toBeNull();
      expect(within(offer).getByRole('link', { name: 'Update' }).getAttribute('href')).toBe(
        '/ui/firmware',
      );
    });
  });
});
