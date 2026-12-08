import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PageLoadError } from '../../src/shell/page_load_error';

afterEach(() => {
  act(() => cleanup());
});

describe('PageLoadError', () => {
  describe('On Reload', () => {
    it('calls the reload it was given', () => {
      const reload = vi.fn();
      render(<PageLoadError reload={reload} />);
      fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
      expect(reload).toHaveBeenCalledTimes(1);
    });
  });
});
