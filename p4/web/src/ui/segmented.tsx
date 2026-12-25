import { useId } from 'preact/hooks';
import styles from './segmented.module.css';

type SegmentedProps<T> = {
  label: string;
  /** Shows the label above the buttons; without it only assistive technology reads it. */
  showLabel?: boolean;
  /** A disabled option stays reachable by Tab, does nothing, and is described by `reason`. */
  options: { value: T; text: string; disabled?: boolean }[];
  /** Why options are disabled, shown under the buttons. */
  reason?: string;
  value: T;
  onChange: (value: T) => void;
  /** The whole control: every button natively disabled. */
  disabled?: boolean;
};

/** A labelled row of toggle buttons, one pressed; each is a button, so Tab and Space reach it. */
export function Segmented<T>({
  label,
  showLabel,
  options,
  reason,
  value,
  onChange,
  disabled,
}: SegmentedProps<T>) {
  const reasonId = useId();
  return (
    <fieldset class={styles.field}>
      <legend class={showLabel ? styles.label : 'visually-hidden'}>{label}</legend>
      <div class={styles.group}>
        {options.map((o) => (
          <button
            key={String(o.value)}
            type="button"
            class={styles.option}
            aria-pressed={o.value === value ? 'true' : 'false'}
            aria-disabled={o.disabled ? 'true' : undefined}
            aria-describedby={o.disabled && reason ? reasonId : undefined}
            disabled={disabled}
            onClick={() => {
              if (!o.disabled) onChange(o.value);
            }}
          >
            {o.text}
          </button>
        ))}
      </div>
      {reason && (
        <p id={reasonId} class={styles.reason}>
          {reason}
        </p>
      )}
    </fieldset>
  );
}
