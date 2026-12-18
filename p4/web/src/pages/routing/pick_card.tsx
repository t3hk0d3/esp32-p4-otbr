import { Chip } from '../../ui/chip';
import styles from './routing_page.module.css';

type PickCardProps = {
  name: string;
  text: string;
  pressed: boolean;
  /** The stored setting: marked "In use now". */
  inUse: boolean;
  disabled: boolean;
  onPick: () => void;
};

/** One choice of a pick-one row: a button that shows what is picked (not saved yet) and what is stored. */
export function PickCard({ name, text, pressed, inUse, disabled, onPick }: PickCardProps) {
  return (
    <button
      type="button"
      class={styles.pick}
      aria-pressed={pressed ? 'true' : 'false'}
      disabled={disabled}
      onClick={onPick}
    >
      <span class={styles.pickHead}>
        <strong>{name}</strong>
        {inUse && <Chip tone="ok">In use now</Chip>}
      </span>
      <span class={styles.hint}>{text}</span>
    </button>
  );
}
