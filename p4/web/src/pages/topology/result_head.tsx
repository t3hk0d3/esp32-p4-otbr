import { wallMs } from '../../lib/clock';
import { status } from '../../state/board';
import { threadGate } from '../../state/thread_gate';
import { Button } from '../../ui/button';
import { tilesView } from './names';
import { pillView } from './scan_logic';
import styles from './topology_page.module.css';
import { load, model, topologyState } from './topology_state';

/** The loaded view's head (B 2.1, B 2.4): the pill, the button that loads again, and the four tiles. */
export function ResultHead() {
  const shown = topologyState.shown.value;
  const m = model.value;
  if (!shown) return null;
  const pill = pillView(shown.stored, shown.live, wallMs());
  const blocked = threadGate(status.value, 'network') !== null;
  return (
    <>
      <div class={styles.resultBar}>
        <span
          class={`${styles.pill} ${styles[pill.tone]}`}
          role="status"
          aria-live="polite"
          data-tone={pill.tone}
        >
          {pill.text}
        </span>
        <Button variant="primary" disabled={blocked} onClick={() => void load()}>
          {pill.button}
        </Button>
      </div>
      {m && (
        <div class={styles.tiles}>
          {tilesView(m).map((tile) => (
            // Not a landmark: the visible label names the tile. The test id comes from the fixed label, never mesh text.
            <div
              key={tile.label}
              class={styles.tile}
              data-testid={`tile-${tile.label.toLowerCase().replaceAll(' ', '-')}`}
            >
              <p class={styles.tileLabel}>{tile.label}</p>
              {tile.value && <p class={styles.tileValue}>{tile.value}</p>}
              {tile.sub.map((line, i) => (
                <p key={i} class={line.mono ? `${styles.tileSub} ${styles.mono}` : styles.tileSub}>
                  {line.text}
                  {line.tag && <span class={styles.tag}>{line.tag}</span>}
                </p>
              ))}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
