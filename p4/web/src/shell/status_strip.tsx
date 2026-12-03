import { Led } from '../ui/led';
import type { StripSegment } from './status_logic';
import styles from './status_strip.module.css';

/** Board, Thread and Zigbee: a light, a title that says the state in words, a short line, a link to the page. */
export function StatusStrip({ segments }: { segments: StripSegment[] }) {
  return (
    <section class={styles.strip} aria-label="Status">
      {segments.map((s) => (
        <a key={s.id} class={`${styles.segment} ${styles[s.health]}`} href={s.href}>
          <Led health={s.health} />
          <span class={styles.title}>{s.title}</span>
          {s.line && <span class={styles.line}>{s.line}</span>}
        </a>
      ))}
    </section>
  );
}
