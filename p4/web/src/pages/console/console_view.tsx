import { useEffect, useRef } from 'preact/hooks';
import styles from './console_page.module.css';
import type { ConsoleRow } from './console_session';
import { atEnd } from './logic';

/**
 * The console's output: one row of text per line, whatever the line holds. It follows new rows only while it shows
 * its end, so reading older output is not interrupted.
 */
export function ConsoleView({ rows }: { rows: ConsoleRow[] }) {
  const box = useRef<HTMLDivElement>(null);
  const follow = useRef(true);

  // Runs once per change of the rows (which it does not read).
  useEffect(() => {
    const el = box.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [rows]);

  return (
    <div
      ref={box}
      class={styles.out}
      role="log"
      aria-live="polite"
      aria-label="Console output"
      onScroll={(e) => {
        follow.current = atEnd(e.currentTarget);
      }}
    >
      {rows.map((r) => (
        <div key={r.id} class={styles.row} data-kind={r.kind}>
          {r.text}
        </div>
      ))}
    </div>
  );
}
