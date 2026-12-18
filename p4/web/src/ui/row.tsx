import type { ComponentChildren } from 'preact';
import styles from './row.module.css';

/** The value with a break opportunity after each ':' (IPv6 addresses, EUI-64s), never inside a group. */
function breakable(value: string): ComponentChildren {
  const parts = value.split(':');
  return parts.map((part, i) => (i < parts.length - 1 ? [`${part}:`, <wbr key={i} />] : part));
}

/** A key/value row: label on the left, the value right-aligned in tabular numerals, selectable as one unit. */
export function Row({ label, value }: { label: string; value: string }) {
  return (
    <div class={styles.row}>
      <span class={styles.label}>{label}</span>
      <span class={styles.value} data-value>
        {breakable(value)}
      </span>
    </div>
  );
}
