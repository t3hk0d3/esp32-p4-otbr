import type { Health } from '../shell/status_logic';
import styles from './led.module.css';

type LedProps = {
  health: Health;
  /** Accessible name, for a light with no word next to it; without one the light is decorative. */
  label?: string;
  /** Lit on the dark top bar, which needs the bright status colours in both themes. */
  onBar?: boolean;
};

/** A status light. Never the only sign of a state: a word sits next to it, or `label` names it. */
export function Led({ health, label, onBar = false }: LedProps) {
  const cls = `${styles.led} ${styles[health]} ${onBar ? styles.onBar : ''}`;
  if (label)
    return <span class={cls} data-health={health} role="img" aria-label={label} title={label} />;
  return <span class={cls} data-health={health} aria-hidden="true" />;
}
