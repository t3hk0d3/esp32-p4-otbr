import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ActionBar } from '../../src/ui/action_bar';

afterEach(() => {
  act(() => cleanup());
});

describe('ActionBar', () => {
  describe('On render', () => {
    it('shows the text and both buttons, the primary last', () => {
      render(
        <ActionBar
          text="2 unsaved changes"
          secondary={{ label: 'Discard changes', onClick: () => {} }}
          primary={{ label: 'Save', onClick: () => {} }}
        />,
      );
      expect(screen.getByText('2 unsaved changes')).toBeTruthy();
      expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual([
        'Discard changes',
        'Save',
      ]);
    });
  });

  describe('On a click', () => {
    it("calls that button's action", () => {
      const save = vi.fn();
      const discard = vi.fn();
      render(
        <ActionBar
          text="1 unsaved change"
          secondary={{ label: 'Discard changes', onClick: discard }}
          primary={{ label: 'Save', onClick: save }}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      expect(save).toHaveBeenCalledTimes(1);
      expect(discard).not.toHaveBeenCalled();
    });
  });

  describe('On disabled', () => {
    it('disables both buttons', () => {
      render(
        <ActionBar
          text="1 unsaved change"
          disabled
          secondary={{ label: 'Discard changes', onClick: () => {} }}
          primary={{ label: 'Save', onClick: () => {} }}
        />,
      );
      for (const b of screen.getAllByRole('button'))
        expect((b as HTMLButtonElement).disabled).toBe(true);
    });
  });
});
