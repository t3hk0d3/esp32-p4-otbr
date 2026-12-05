import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Modal } from '../../src/ui/modal';
import { stubDialog } from './dialog_stub';

beforeEach(stubDialog);
afterEach(cleanup);

describe('Modal', () => {
  describe('on open', () => {
    it('is a dialog labelled by its title, with its content and footer', () => {
      render(
        <Modal
          open={true}
          title="Configure"
          onClose={() => {}}
          footer={<button type="button">Save</button>}
        >
          <p>body</p>
        </Modal>,
      );
      const dialog = screen.getByRole('dialog', { name: 'Configure' });
      expect(dialog.hasAttribute('open')).toBe(true);
      expect(screen.getByText('body')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
    });
  });

  describe('on Escape', () => {
    it('calls onClose', () => {
      const onClose = vi.fn();
      render(<Modal open={true} title="Configure" onClose={onClose} />);
      fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  describe('on a backdrop click', () => {
    it('calls onClose', () => {
      const onClose = vi.fn();
      render(
        <Modal open={true} title="Configure" onClose={onClose}>
          <p>body</p>
        </Modal>,
      );
      fireEvent.click(screen.getByRole('dialog'));
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  describe('on a click inside', () => {
    it('does not close', () => {
      const onClose = vi.fn();
      render(
        <Modal open={true} title="Configure" onClose={onClose}>
          <p>body</p>
        </Modal>,
      );
      fireEvent.click(screen.getByText('body'));
      expect(onClose).not.toHaveBeenCalled();
    });
  });
});
