import { cloneElement, type VNode } from 'preact';
import { useId } from 'preact/hooks';
import styles from './field.module.css';

type FieldProps = {
  label: string;
  hint?: string;
  error?: string;
  /** Marks the control invalid without an error text of its own (a dialog's message line says why). */
  invalid?: boolean;
  /** One form control; Field gives it its id, aria-describedby and aria-invalid. */
  children: VNode;
};

/**
 * A label, one control, an optional hint and an error. The error is an alert keyed by its text, so the same error is
 * not announced again on every render.
 */
export function Field({ label, hint, error, invalid, children }: FieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ');
  const control = cloneElement(children, {
    id,
    'aria-describedby': describedBy || undefined,
    'aria-invalid': error || invalid ? 'true' : undefined,
  });
  return (
    <div class={styles.field}>
      <label class={styles.label} for={id}>
        {label}
      </label>
      {control}
      {hint && (
        <p class={styles.hint} id={hintId}>
          {hint}
        </p>
      )}
      {error && (
        <p key={error} class={styles.error} id={errorId} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
