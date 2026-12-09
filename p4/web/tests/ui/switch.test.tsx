import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Switch } from '../../src/ui/switch';

afterEach(cleanup);

describe('Switch', () => {
  describe('on render', () => {
    it('is a labelled switch with aria-checked', () => {
      render(<Switch label="USB/IP server" checked={true} disabled={false} onChange={() => {}} />);
      const sw = screen.getByRole('switch', { name: 'USB/IP server' });
      expect(sw.getAttribute('aria-checked')).toBe('true');
    });
  });
  describe('on a click', () => {
    it('calls onChange with the new state', () => {
      const onChange = vi.fn();
      render(<Switch label="Server" checked={false} disabled={false} onChange={onChange} />);
      fireEvent.click(screen.getByRole('switch'));
      expect(onChange).toHaveBeenCalledWith(true);
    });
  });
  describe('on disabled', () => {
    it('does not call onChange', () => {
      const onChange = vi.fn();
      render(<Switch label="Server" checked={false} disabled={true} onChange={onChange} />);
      fireEvent.click(screen.getByRole('switch'));
      expect(onChange).not.toHaveBeenCalled();
    });
  });
});
