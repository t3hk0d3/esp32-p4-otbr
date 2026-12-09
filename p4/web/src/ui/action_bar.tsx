import styles from './action_bar.module.css';
import { Button } from './button';

type Action = { label: string; onClick: () => void };

type ActionBarProps = {
  /** What waits, such as "2 unsaved changes". */
  text: string;
  /** The way back, such as "Discard changes". */
  secondary: Action;
  /** The one action the bar asks for, such as "Save". */
  primary: Action;
  disabled?: boolean;
  /** Accessible name of the bar. */
  label?: string;
};

/** A bar that stays at the bottom of the window while a form has changes that are not saved. */
export function ActionBar({
  text,
  secondary,
  primary,
  disabled = false,
  label = 'Unsaved changes',
}: ActionBarProps) {
  return (
    <section class={styles.bar} aria-label={label}>
      <span class={styles.text}>{text}</span>
      <Button disabled={disabled} onClick={secondary.onClick}>
        {secondary.label}
      </Button>
      <Button variant="primary" disabled={disabled} onClick={primary.onClick}>
        {primary.label}
      </Button>
    </section>
  );
}
