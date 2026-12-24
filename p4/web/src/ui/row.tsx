import type { ComponentChildren } from 'preact';
import styles from './row.module.css';

/** The value with a break opportunity after each ':' (IPv6 addresses, EUI-64s), never inside a group. */
function breakable(value: string): ComponentChildren {
  const parts = value.split(':');
  return parts.map((part, i) => (i < parts.length - 1 ? [`${part}:`, <wbr key={i} />] : part));
}

/**
 * A key/value row: label on the left, the value right-aligned in tabular numerals, selectable as one unit. A list has
 * one line per entry, each selectable by itself.
 */
export function Row({ label, value }: { label: string; value: string | string[] }) {
  return (
    <div class={styles.row}>
      <span class={styles.label}>{label}</span>
      {Array.isArray(value) ? (
        <span class={styles.lines} data-value>
          {value.map((line) => (
            <span key={line} class={styles.value}>
              {breakable(line)}
            </span>
          ))}
        </span>
      ) : (
        <span class={styles.value} data-value>
          {breakable(value)}
        </span>
      )}
    </div>
  );
}
