import { HEALTH_WORD } from '../../shell/status_logic';
import { Led } from '../../ui/led';
import styles from './live_list.module.css';
import { boardRow, liveGroups, type OverviewData } from './logic';

/** The phone's home: the Board row, then every page as a row with its live value, grouped as in the sidebar. */
export function LiveList({ data, reachable }: { data: OverviewData; reachable: boolean }) {
  const board = boardRow(data, reachable);
  return (
    <nav class={styles.live} aria-label="Pages">
      <a class={styles.board} href={board.href}>
        <Led health={board.health} />
        <span class={styles.boardText}>
          <strong class={styles.boardTitle}>{board.title}</strong>
          {board.line && <span class={styles.boardLine}>{board.line}</span>}
        </span>
      </a>
      {liveGroups(data, reachable).map((g) => (
        <div key={g.id} class={styles.group} data-group={g.id}>
          <h2 class={styles.head}>
            {g.health && <Led health={g.health} />}
            <span>{g.label}</span>
            {g.health && (
              <span class={g.health === 'ok' ? 'visually-hidden' : styles.word}>
                {` ${HEALTH_WORD[g.health]}`}
              </span>
            )}
          </h2>
          {g.note && <p class={styles.note}>{g.note}</p>}
          <ul class={styles.list}>
            {g.rows.map((r) => (
              <li key={r.id}>
                <a
                  href={r.href}
                  class={g.off ? `${styles.row} ${styles.dim}` : styles.row}
                  data-state={g.off ? 'off' : undefined}
                >
                  <span class={styles.label}>{r.label}</span>
                  {r.value && (
                    <span class={styles.value} data-value>
                      {r.value}
                    </span>
                  )}
                </a>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}
