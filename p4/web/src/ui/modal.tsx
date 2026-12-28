import type { ComponentChildren } from 'preact';
import { useEffect, useId, useRef } from 'preact/hooks';
import { locked } from '../state/lock';
import { Icon } from './icons';
import styles from './modal.module.css';

type ModalProps = {
  open: boolean;
  title: string;
  onClose: () => void;
  children?: ComponentChildren;
  footer?: ComponentChildren;
  /** Up to 49rem instead of 32rem (a dialog with two columns); never wider than the screen less its margins. */
  wide?: boolean;
  /** From the bottom of the screen, as wide as it, with a button that closes it: for a phone. */
  sheet?: boolean;
  /** A click beside it (or a text selection that ends there) does not close it: closing would lose something. */
  keepOnBackdrop?: boolean;
};

/**
 * A modal on the native <dialog> (showModal). Escape and a click on the backdrop call onClose; focus goes back to the
 * element that had it when the modal opened.
 */
export function Modal({
  open,
  title,
  onClose,
  children,
  footer,
  wide = false,
  sheet = false,
  keepOnBackdrop,
}: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const isLocked = locked.value;
  // The element that had focus when the modal opened, taken while rendering: before any effect moves focus.
  const wasOpen = useRef(false);
  if (open && !wasOpen.current) opener.current = document.activeElement as HTMLElement | null;
  wasOpen.current = open;

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.hasAttribute('open')) {
      // Not over the login screen: a later showModal() goes on top. The end of the lock runs this again.
      if (!isLocked) dialog.showModal();
    } else if (!open && dialog.hasAttribute('open')) {
      dialog.close();
    }
    if (!open && opener.current) {
      const target = opener.current;
      opener.current = null;
      if (target.isConnected) target.focus();
    }
  }, [open, isLocked]);

  // Shown only while asking: unmounting while open gives focus back too.
  useEffect(
    () => () => {
      const target = opener.current;
      opener.current = null;
      if (target?.isConnected) target.focus();
    },
    [],
  );

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the click is for the backdrop; Escape closes through the native cancel event
    <dialog
      ref={ref}
      class={`${styles.dialog} ${wide ? styles.wide : ''} ${sheet ? styles.sheet : ''}`}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        // One Escape on the login screen can reach the dialog under it too.
        if (!locked.peek()) onClose();
      }}
      onClose={() => {
        // A browser closes a dialog on the second Escape, whatever the cancel event says.
        if (open && !locked.peek() && !ref.current?.hasAttribute('open')) ref.current?.showModal();
      }}
      onClick={(e) => {
        // A click on the dialog element itself is on its backdrop: the content sits in the inner box.
        if (!keepOnBackdrop && e.target === e.currentTarget) onClose();
      }}
    >
      {open && (
        <div class={styles.box}>
          <h2 id={titleId} class={styles.title}>
            {title}
          </h2>
          {sheet && (
            <button type="button" class={styles.close} aria-label="Close" onClick={onClose}>
              <Icon name="close" />
            </button>
          )}
          <div class={styles.body}>{children}</div>
          {footer && <div class={styles.actions}>{footer}</div>}
        </div>
      )}
    </dialog>
  );
}
