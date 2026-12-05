import { cleanup, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';
import { MessageLine } from '../../src/ui/message_line';

afterEach(cleanup);

describe('MessageLine', () => {
  describe('on render', () => {
    it('is a polite live status with its text and tone', () => {
      render(<MessageLine text="Saved." tone="plain" />);
      const line = screen.getByRole('status');
      expect(line.getAttribute('aria-live')).toBe('polite');
      expect(line.textContent).toBe('Saved.');
      expect(line.getAttribute('data-tone')).toBe('plain');
    });
    it('stays in the page when empty, so the next text is announced', () => {
      render(<MessageLine text="" tone="error" />);
      expect(screen.getByRole('status').textContent).toBe('');
    });
  });
});
