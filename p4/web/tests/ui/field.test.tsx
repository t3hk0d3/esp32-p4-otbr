import { cleanup, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';
import { Field } from '../../src/ui/field';

afterEach(cleanup);

describe('Field', () => {
  describe('on render with a hint', () => {
    it('labels the control and points aria-describedby at the hint', () => {
      render(
        <Field label="Hostname" hint="Letters, digits and dashes.">
          <input type="text" />
        </Field>,
      );
      const input = screen.getByLabelText('Hostname');
      const ids = (input.getAttribute('aria-describedby') ?? '').split(' ');
      const texts = ids.map((id) => document.getElementById(id)?.textContent);
      expect(texts).toContain('Letters, digits and dashes.');
      expect(input.getAttribute('aria-invalid')).toBeNull();
    });
  });

  describe('on an error', () => {
    it('sets aria-invalid and describes the control with an alert', () => {
      render(
        <Field label="Hostname" error="Too long.">
          <input type="text" />
        </Field>,
      );
      const input = screen.getByLabelText('Hostname');
      expect(input.getAttribute('aria-invalid')).toBe('true');
      const alert = screen.getByRole('alert');
      expect(alert.textContent).toBe('Too long.');
      expect((input.getAttribute('aria-describedby') ?? '').split(' ')).toContain(alert.id);
    });
  });

  describe('on error text unchanged across renders', () => {
    it('the alert element is not replaced', () => {
      const view = (hint: string) => (
        <Field label="Hostname" hint={hint} error="Too long.">
          <input type="text" />
        </Field>
      );
      const { rerender } = render(view('a'));
      const first = screen.getByRole('alert');
      rerender(view('b'));
      expect(screen.getByRole('alert')).toBe(first);
    });
  });

  describe('on error text changed', () => {
    it('the alert element is rebuilt', () => {
      const view = (error: string) => (
        <Field label="Hostname" error={error}>
          <input type="text" />
        </Field>
      );
      const { rerender } = render(view('Too long.'));
      const first = screen.getByRole('alert');
      rerender(view('Not allowed.'));
      expect(screen.getByRole('alert')).not.toBe(first);
    });
  });
  describe('on invalid without an error text', () => {
    it('sets aria-invalid and shows no alert', () => {
      render(
        <Field label="Pin" invalid={true}>
          <select />
        </Field>,
      );
      expect(screen.getByLabelText('Pin').getAttribute('aria-invalid')).toBe('true');
      expect(screen.queryByRole('alert')).toBeNull();
    });
  });
});
