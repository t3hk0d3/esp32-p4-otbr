import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { useState } from 'preact/hooks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { locked } from '../../src/state/lock';
import { Modal } from '../../src/ui/modal';
import { stubDialog } from './dialog_stub';

beforeEach(stubDialog);
afterEach(() => {
  // In act(), so the unmounted modal's effect cleanup runs now: it moves focus, and would do so in a later test.
  act(() => cleanup());
  locked.value = false;
});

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

  describe('on open while the UI is locked', () => {
    it('does not go over the login screen, and opens after the login', async () => {
      locked.value = true;
      const { container } = render(<Modal open={true} title="Configure" onClose={() => {}} />);
      await act(async () => {});
      const dialog = container.querySelector('dialog') as HTMLDialogElement;
      expect(dialog.hasAttribute('open')).toBe(false);
      await act(async () => {
        locked.value = false;
      });
      expect(dialog.hasAttribute('open')).toBe(true);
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

  describe('on Escape while the UI is locked', () => {
    it('does not call onClose: the key was for the login screen over it', () => {
      const onClose = vi.fn();
      render(<Modal open={true} title="Configure" onClose={onClose} />);
      locked.value = true;
      fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
      expect(onClose).not.toHaveBeenCalled();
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

  describe('on a backdrop click with keepOnBackdrop', () => {
    it('does not close; Escape does', () => {
      const onClose = vi.fn();
      render(<Modal open={true} keepOnBackdrop title="Configure" onClose={onClose} />);
      fireEvent.click(screen.getByRole('dialog'));
      expect(onClose).not.toHaveBeenCalled();
      fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  describe('on the browser closing it (a second Escape) while the page keeps it open', () => {
    it('opens it again', () => {
      render(<Modal open={true} title="Busy" onClose={() => {}} />);
      const dialog = screen.getByRole('dialog') as HTMLDialogElement;
      dialog.close();
      expect(dialog.hasAttribute('open')).toBe(true);
    });

    it('while the UI is locked: stays closed, and opens again after the login', async () => {
      render(<Modal open={true} title="Busy" onClose={() => {}} />);
      const dialog = screen.getByRole('dialog') as HTMLDialogElement;
      await act(async () => {
        locked.value = true;
      });
      expect(dialog.hasAttribute('open')).toBe(true);
      dialog.close();
      expect(dialog.hasAttribute('open')).toBe(false);
      await act(async () => {
        locked.value = false;
      });
      expect(dialog.hasAttribute('open')).toBe(true);
    });

    it('while the UI is locked, and the page closes it too: stays closed after the login', async () => {
      const { container, rerender } = render(<Modal open={true} title="Busy" onClose={() => {}} />);
      await act(async () => {
        locked.value = true;
      });
      const dialog = container.querySelector('dialog') as HTMLDialogElement;
      dialog.close();
      await act(async () => rerender(<Modal open={false} title="Busy" onClose={() => {}} />));
      await act(async () => {
        locked.value = false;
      });
      expect(dialog.hasAttribute('open')).toBe(false);
    });

    it('stays closed once the page closes it', async () => {
      const { container, rerender } = render(<Modal open={true} title="Busy" onClose={() => {}} />);
      await act(async () => rerender(<Modal open={false} title="Busy" onClose={() => {}} />));
      expect(container.querySelector('dialog')?.hasAttribute('open')).toBe(false);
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

  describe('On wide', () => {
    it('has the wide class; without it the class is absent', () => {
      // One tree: useId is unique only within a render root.
      render(
        <>
          <Modal open={true} wide={true} title="Wide" onClose={() => {}} />
          <Modal open={true} title="Plain" onClose={() => {}} />
        </>,
      );
      expect(screen.getByRole('dialog', { name: 'Wide' }).className).toContain('wide');
      expect(screen.getByRole('dialog', { name: 'Plain' }).className).not.toContain('wide');
    });
  });

  describe('On a wide modal and on a plain one', () => {
    it('close with Esc and a backdrop click as before', () => {
      for (const wide of [true, false]) {
        const onClose = vi.fn();
        render(<Modal open={true} wide={wide} title="Configure" onClose={onClose} />);
        const dialog = screen.getByRole('dialog');
        fireEvent(dialog, new Event('cancel', { cancelable: true }));
        fireEvent.click(dialog);
        expect(onClose).toHaveBeenCalledTimes(2);
        act(() => cleanup());
      }
    });
  });

  describe('on unmounting while open', () => {
    it('gives focus back to the element that opened it', () => {
      function Host() {
        const [show, setShow] = useState(false);
        return (
          <>
            <button type="button" onClick={() => setShow(true)}>
              Open
            </button>
            {show && (
              <Modal open={true} title="Ask" onClose={() => setShow(false)}>
                <button type="button" onClick={() => setShow(false)}>
                  Done
                </button>
              </Modal>
            )}
          </>
        );
      }
      render(<Host />);
      const opener = screen.getByRole('button', { name: 'Open' });
      opener.focus();
      act(() => {
        fireEvent.click(opener);
      });
      const done = screen.getByRole('button', { name: 'Done' });
      done.focus();
      act(() => {
        fireEvent.click(done);
      });
      expect(document.activeElement).toBe(opener);
    });
  });
});
