import { cleanup, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';
import { Chip } from '../../src/ui/chip';

afterEach(cleanup);

describe('Chip', () => {
  describe('on render', () => {
    it('shows its text and carries its tone as data', () => {
      render(<Chip tone="bad">fault</Chip>);
      const chip = screen.getByText('fault');
      expect(chip.getAttribute('data-tone')).toBe('bad');
    });
  });
});
