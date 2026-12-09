import { Led } from '../ui/led';
import styles from './problem_rows.module.css';
import type { ProblemRow } from './status_logic';

/** Problems and offers: a coloured row each, its title in words and a link that acts on it. */
export function ProblemRows({ rows }: { rows: ProblemRow[] }) {
  if (rows.length === 0) return null;
  return (
    <ul class={styles.rows} aria-label="Problems">
      {rows.map((r) => (
        <li key={r.id} class={`${styles.row} ${styles[r.health]}`}>
          <Led health={r.health} />
          <div class={styles.body}>
            <strong class={styles.title}>{r.title}</strong>
            {r.text && <span class={styles.text}>{r.text}</span>}
          </div>
          <a class={styles.action} href={r.href}>
            {r.action}
          </a>
        </li>
      ))}
    </ul>
  );
}
