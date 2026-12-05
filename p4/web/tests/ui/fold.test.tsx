import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Fold } from '../../src/ui/fold';

afterEach(cleanup);

describe('Fold', () => {
  describe('on closed', () => {
    it('has a button with aria-expanded false and hides its content', () => {
      render(
        <Fold title="Time" summary="NTP on" open={false} onToggle={() => {}}>
          <p>inside</p>
        </Fold>,
      );
      const button = screen.getByRole('button', { name: /Time/ });
      expect(button.getAttribute('aria-expanded')).toBe('false');
      expect(screen.getByText('NTP on')).toBeTruthy();
      expect(screen.queryByText('inside')).toBeNull();
    });
  });
  describe('on open', () => {
    it('shows its content, controlled by the button', () => {
      render(
        <Fold title="Time" open={true} onToggle={() => {}}>
          <p>inside</p>
        </Fold>,
      );
      const button = screen.getByRole('button', { name: /Time/ });
      expect(button.getAttribute('aria-expanded')).toBe('true');
      const region = document.getElementById(button.getAttribute('aria-controls') ?? '');
      expect(region?.textContent).toBe('inside');
    });
  });
  describe('on a click', () => {
    it('calls onToggle', () => {
      const onToggle = vi.fn();
      render(<Fold title="Time" open={false} onToggle={onToggle} />);
      fireEvent.click(screen.getByRole('button'));
      expect(onToggle).toHaveBeenCalledTimes(1);
    });
  });
});
