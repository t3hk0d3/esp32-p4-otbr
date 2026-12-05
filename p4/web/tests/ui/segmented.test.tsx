import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Segmented } from '../../src/ui/segmented';

afterEach(cleanup);

const OPTIONS = [
  { value: 'a', text: 'Auto' },
  { value: 'f', text: 'Full speed' },
  { value: 'h', text: 'High speed', disabled: true },
];

describe('Segmented', () => {
  describe('on render', () => {
    it('is a labelled group of buttons with aria-pressed on the chosen one', () => {
      render(<Segmented label="USB speed" options={OPTIONS} value="f" onChange={() => {}} />);
      expect(screen.getByRole('group', { name: 'USB speed' })).toBeTruthy();
      const pressed = screen
        .getAllByRole('button')
        .map((b) => [b.textContent, b.getAttribute('aria-pressed')]);
      expect(pressed).toEqual([
        ['Auto', 'false'],
        ['Full speed', 'true'],
        ['High speed', 'false'],
      ]);
    });
    it('disables a disabled option', () => {
      render(<Segmented label="USB speed" options={OPTIONS} value="f" onChange={() => {}} />);
      expect(
        (screen.getByRole('button', { name: 'High speed' }) as HTMLButtonElement).disabled,
      ).toBe(true);
    });
  });

  describe('on a click', () => {
    it('calls onChange with the value', () => {
      const onChange = vi.fn();
      render(<Segmented label="USB speed" options={OPTIONS} value="f" onChange={onChange} />);
      fireEvent.click(screen.getByRole('button', { name: 'Auto' }));
      expect(onChange).toHaveBeenCalledWith('a');
    });
  });
});
