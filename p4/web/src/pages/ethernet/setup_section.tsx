import { Chip } from '../../ui/chip';
import styles from './ethernet_page.module.css';
import type { Mode } from './logic';
import { eth, pickMode } from './network_state';

const CARDS: { mode: Mode; name: string; text: string; art: string }[] = [
  {
    mode: 'single',
    name: 'Single port',
    text: 'One untagged connection for the web UI, the device API and Thread. Right for most homes.',
    art: 'Board — untagged — Your network',
  },
  {
    mode: 'split',
    name: 'Split management and Thread',
    text: 'Two VLANs on one cable: management on one, Thread and Home Assistant on the other. Needs a switch that carries tagged VLANs.',
    art: 'Board — management / Thread — VLAN switch',
  },
];

/** The two setups: pressed follows the draft, "In use now" the running mode. */
export function SetupSection({ disabled }: { disabled: boolean }) {
  const d = eth.draft.value;
  const running = eth.cur.value?.mode;
  return (
    <div class={styles.setups}>
      {CARDS.map((c) => (
        <button
          key={c.mode}
          type="button"
          class={styles.setup}
          aria-pressed={d?.mode === c.mode ? 'true' : 'false'}
          disabled={disabled}
          onClick={() => pickMode(c.mode)}
        >
          <span class={styles.setupHead}>
            <strong>{c.name}</strong>
            {running === c.mode && <Chip tone="ok">In use now</Chip>}
          </span>
          <span class={styles.art} aria-hidden="true">
            {c.art}
          </span>
          <span class={styles.hint}>{c.text}</span>
        </button>
      ))}
    </div>
  );
}
