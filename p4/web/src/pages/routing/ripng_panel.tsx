import type { DeviceRouting } from '../../api/types';
import { Row } from '../../ui/row';
import { ripngRows } from './logic';
import styles from './routing_page.module.css';

/** RIPng: nothing to set; its counters once it runs. */
export function RipngPanel({ state }: { state: DeviceRouting }) {
  const rows = ripngRows(state);
  return (
    <>
      {rows ? (
        <div class={styles.facts}>
          {rows.map((r) => (
            <Row key={r.label} label={r.label} value={r.value} />
          ))}
        </div>
      ) : (
        <p class={styles.hint}>RIPng starts after you save with RIPng picked.</p>
      )}
      <p class={styles.hint}>
        Your router keeps the route for 3 minutes after the last update, so if the board goes away,
        traffic stops coming here after that. RIPng has no password: limit what your router accepts.
      </p>
    </>
  );
}
