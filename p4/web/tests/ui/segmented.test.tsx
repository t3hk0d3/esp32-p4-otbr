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
    it('hides the label from the eye and keeps it as the name', () => {
      render(<Segmented label="USB speed" options={OPTIONS} value="f" onChange={() => {}} />);
      expect(screen.getByText('USB speed').className).toBe('visually-hidden');
    });
  });

  describe('showLabel', () => {
    it("the label is visible text and still the group's name", () => {
      render(<Segmented label="IPv6" showLabel options={OPTIONS} value="a" onChange={() => {}} />);
      expect(screen.getByRole('group', { name: 'IPv6' })).toBeTruthy();
      expect(screen.getByText('IPv6').className).not.toContain('visually-hidden');
    });
  });

  describe('an option with disabled and a reason on the group', () => {
    const REASON = 'High speed needs another cable.';
    const option = () => screen.getByRole('button', { name: 'High speed' }) as HTMLButtonElement;
    const show = (onChange = vi.fn()) => {
      render(
        <Segmented
          label="USB speed"
          options={OPTIONS}
          value="f"
          reason={REASON}
          onChange={onChange}
        />,
      );
      return onChange;
    };

    it('has aria-disabled', () => {
      show();
      expect(option().getAttribute('aria-disabled')).toBe('true');
      expect(screen.getByRole('button', { name: 'Auto' }).hasAttribute('aria-disabled')).toBe(
        false,
      );
    });
    it('takes focus', () => {
      show();
      expect(option().disabled).toBe(false);
      expect(option().tabIndex).toBe(0);
      option().focus();
      expect(document.activeElement).toBe(option());
    });
    it('is described by the reason, which is visible text', () => {
      show();
      const id = option().getAttribute('aria-describedby') ?? '';
      const reason = document.getElementById(id);
      expect(reason?.textContent).toBe(REASON);
      expect(reason?.className).not.toContain('visually-hidden');
      expect(screen.getByRole('button', { name: 'Auto' }).hasAttribute('aria-describedby')).toBe(
        false,
      );
    });
    it('a click changes nothing', () => {
      const onChange = show();
      fireEvent.click(option());
      expect(onChange).not.toHaveBeenCalled();
    });
  });

  describe('the whole control disabled', () => {
    it('every option is natively disabled', () => {
      render(
        <Segmented label="USB speed" options={OPTIONS} value="f" disabled onChange={() => {}} />,
      );
      const buttons = screen.getAllByRole('button') as HTMLButtonElement[];
      expect(buttons.map((b) => b.disabled)).toEqual([true, true, true]);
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
