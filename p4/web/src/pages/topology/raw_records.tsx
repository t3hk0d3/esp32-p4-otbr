import styles from './device_dialog.module.css';
import { PartLine } from './device_facts';
import { NO_TXT, rawButton, rawTables } from './dialog_logic';
import type { Device } from './model';
import type { Model } from './names';
import { dialog, toggleRaw } from './topology_state';

/** The raw service records (B 2.5.3): a toggle, and when open one table per record that carries a TXT string. */
export function RawRecords({ m, d }: { m: Model; d: Device }) {
  const tables = rawTables(m, d);
  if (tables.length === 0) return null;
  const open = dialog.rawOpen.value;
  return (
    <div class={styles.block}>
      <button
        type="button"
        class={styles.link}
        aria-expanded={open ? 'true' : 'false'}
        onClick={toggleRaw}
      >
        {rawButton(open, tables.length)}
      </button>
      {open &&
        tables.map((t, i) => (
          <table key={i} class={styles.raw}>
            <caption>
              <PartLine parts={t.caption} />
            </caption>
            <tbody>
              {t.rows.length === 0 ? (
                <tr>
                  <td colSpan={2} class={styles.muted}>
                    {NO_TXT}
                  </td>
                </tr>
              ) : (
                t.rows.map((r, j) => (
                  <tr key={j}>
                    <th scope="row" class={styles.mono}>
                      {r.key}
                    </th>
                    <td class={r.noValue ? styles.muted : styles.mono}>{r.value}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        ))}
    </div>
  );
}
