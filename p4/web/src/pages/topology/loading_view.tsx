import { progressView } from './scan_logic';
import styles from './topology_page.module.css';
import { topologyState } from './topology_state';

/** The loading view (B 2.3): what the scan does now, its bar when it can count, and the time since it started. */
export function LoadingView() {
  const s = topologyState;
  const view = progressView(s.progress.value);
  return (
    <section class={styles.card} aria-label="Loading topology">
      <p class={styles.headline} role="status" aria-live="polite">
        {view.text}
      </p>
      {view.percent !== null && (
        <div
          class={styles.bar}
          role="progressbar"
          aria-label="Scan progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={view.percent}
        >
          <span class={styles.fill} style={{ width: `${view.percent}%` }} />
        </div>
      )}
      <p class={styles.muted}>{s.elapsed.value}</p>
    </section>
  );
}
