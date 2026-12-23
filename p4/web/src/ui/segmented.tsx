import styles from './segmented.module.css';

type SegmentedProps<T> = {
  label: string;
  options: { value: T; text: string; disabled?: boolean }[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
};

/** A labelled row of toggle buttons, one pressed; each is a button, so Tab and Space reach it. */
export function Segmented<T>({ label, options, value, onChange, disabled }: SegmentedProps<T>) {
  return (
    <fieldset class={styles.group}>
      <legend class="visually-hidden">{label}</legend>
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          class={styles.option}
          aria-pressed={o.value === value ? 'true' : 'false'}
          disabled={disabled || o.disabled}
          onClick={() => onChange(o.value)}
        >
          {o.text}
        </button>
      ))}
    </fieldset>
  );
}
