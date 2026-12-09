import type { DevicePins, PinRole } from '../../api/types';
import { Field } from '../../ui/field';
import { pinOptions, type WiringDraft } from './wired_logic';
import styles from './wiring.module.css';

type Props = {
  /** The board's header; null while it is being read. */
  table: DevicePins | null;
  draft: WiringDraft;
  /** The wired radio being rewired (its own pins stay selectable); null in the Add dialog. */
  ownId: string | null;
  disabled: boolean;
  /** The field to mark invalid. */
  invalid: PinRole | 'name' | null;
  /** Under a panel that is titled "Wiring" already: the first group's own title is kept for screen readers only. */
  inPanel?: boolean;
  onChange: (draft: WiringDraft) => void;
};

const LABELS: Record<PinRole, string> = {
  tx: 'Board TX → radio RX',
  rx: 'Board RX ← radio TX',
  reset: 'Reset (active low)',
  rts: 'Board RTS → radio CTS',
  cts: 'Board CTS ← radio RTS',
};

/** The pin dropdowns of a wired radio: TX and RX, and the optional reset line and RTS/CTS pair. */
export function WiringFields({ table, draft, ownId, disabled, invalid, inPanel, onChange }: Props) {
  if (!table) return <p class={styles.note}>Reading the board's pins…</p>;
  const pin = (role: PinRole) => (
    <Field label={LABELS[role]} invalid={invalid === role}>
      <select
        class={styles.select}
        value={draft[role]}
        disabled={disabled}
        onChange={(e) =>
          onChange({ ...draft, [role]: (e.currentTarget as HTMLSelectElement).value })
        }
      >
        {pinOptions(table, role, draft, ownId).map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.text}
          </option>
        ))}
      </select>
    </Field>
  );
  return (
    <>
      <fieldset class={styles.group}>
        <legend class={inPanel ? 'visually-hidden' : styles.legend}>Wiring</legend>
        {pin('tx')}
        {pin('rx')}
      </fieldset>
      <fieldset class={styles.group}>
        <legend class={styles.legend}>Optional</legend>
        {pin('reset')}
        <fieldset class={styles.pair}>
          <legend class={styles.pairTitle}>RTS / CTS</legend>
          {pin('rts')}
          {pin('cts')}
        </fieldset>
      </fieldset>
    </>
  );
}
