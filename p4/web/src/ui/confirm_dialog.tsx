import type { ComponentChildren } from 'preact';
import { Button } from './button';
import { Modal } from './modal';

type ConfirmDialogProps = {
  open: boolean;
  title: string;
  /** The confirm button keeps the name of the action that opened the dialog. */
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  /** The action runs: both buttons are off, so a second click sends nothing. */
  busy?: boolean;
  children?: ComponentChildren;
};

/**
 * A modal question (Modal): Escape, the backdrop and Cancel close it without doing anything, and keyboard focus goes
 * back to the element that had it when it opened (the button that asked).
 */
export function ConfirmDialog({
  open,
  title,
  confirmLabel,
  onConfirm,
  onCancel,
  busy = false,
  children,
}: ConfirmDialogProps) {
  return (
    <Modal
      open={open}
      title={title}
      onClose={onCancel}
      footer={
        <>
          <Button disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="primary" disabled={busy} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children}
    </Modal>
  );
}
