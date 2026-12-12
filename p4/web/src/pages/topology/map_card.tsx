import { Panel } from '../../ui/panel';
import styles from './map.module.css';
import { legendItems, MAP_HINT } from './map_logic';
import { MeshMap } from './mesh_map';
import { clearKept, mapLayout } from './topology_state';

/** The sample drawn before each legend entry (B 2.4), by entry id; the LQI heading has none. */
const SWATCH: Partial<Record<string, string>> = {
  board: styles.swBoard,
  router: styles.swRouter,
  leader: styles.swLeader,
  otherBr: styles.swOtherBr,
  stub: styles.swStub,
  end: styles.swEnd,
  sleepy: styles.swSleepy,
  lq3: styles.swLq3,
  lq2: styles.swLq2,
  lq1: styles.swLq1,
  parent: styles.swParent,
  trel: styles.swTrel,
};

/** The LQI figures of the legend take their line's tone. */
const FIGURE_TONE: Partial<Record<string, string>> = {
  lq3: styles.ok,
  lq2: styles.warn,
  lq1: styles.fault,
};

/** The map card (B 2.4): the title `Map`, the hint, the map in a wrapper that scrolls sideways, the legend. */
export function MapCard() {
  const l = mapLayout.value;
  if (!l) return null;
  return (
    <Panel title="Map">
      <p class={styles.hint}>{MAP_HINT}</p>
      {/* The card's room beside a map narrower than the card counts as the empty map too. */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: the keyboard way to forget the kept device is Esc, on the document */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: as above; the wrapper is not a control */}
      <div
        class={styles.wrap}
        onClick={(e) => {
          if (e.target === e.currentTarget) clearKept();
        }}
      >
        <MeshMap />
      </div>
      <ul class={styles.legend}>
        {legendItems(l).map((item) => {
          const swatch = SWATCH[item.id];
          const tone = FIGURE_TONE[item.id];
          return (
            <li key={item.id} class={styles.entry}>
              {swatch && <span class={swatch} aria-hidden="true" />}
              {item.id === 'differ' && <strong class={styles.sample}>3/2</strong>}
              {tone ? <strong class={tone}>{item.text}</strong> : item.text}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
