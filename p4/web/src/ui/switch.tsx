import styles from './switch.module.css';

type SwitchProps = {
  label: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
};

/** An on/off control: a button with role="switch" and its label beside it. */
export function Switch({ label, checked, disabled, onChange }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      class={styles.switch}
      aria-checked={checked ? 'true' : 'false'}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span class={styles.track} aria-hidden="true">
        <span class={styles.thumb} />
      </span>
      <span>{label}</span>
    </button>
  );
}
