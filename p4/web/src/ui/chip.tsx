import type { ComponentChildren } from 'preact';
import styles from './chip.module.css';

type ChipProps = { tone: 'ok' | 'warn' | 'bad' | 'plain'; children: ComponentChildren };

/** A short state word in a tinted pill; the text always says the state, the colour only repeats it. */
export function Chip({ tone, children }: ChipProps) {
  return (
    <span class={`${styles.chip} ${styles[tone]}`} data-tone={tone}>
      {children}
    </span>
  );
}
