import type { DeviceRouting } from '../../api/types';
import { Field } from '../../ui/field';
import { Row } from '../../ui/row';
import { announcedText, type Draft, ownPrefixNote, visibleSections } from './logic';
import { PickCard } from './pick_card';
import styles from './routing_page.module.css';
import { edit } from './routing_state';

type OmrPanelProps = {
  state: DeviceRouting;
  saved: Draft;
  draft: Draft;
  error?: string;
  disabled: boolean;
};

/** The OMR prefix: automatic or a custom /64, whether the board's own ULA is announced too, and what is in use. */
export function OmrPanel({ state, saved, draft, error, disabled }: OmrPanelProps) {
  const st = state.status;
  const ula = st?.ula_prefix;
  const own = ownPrefixNote(st);
  const announced = announcedText(state);
  const custom = visibleSections(draft).customPrefix;
  return (
    <>
      <p class={styles.text}>The prefix Thread devices take their routable address from.</p>
      <div class={styles.picks}>
        <PickCard
          name="Automatic"
          text="The delegated prefix while DHCPv6 PD is in use and your router gives one, otherwise the board's own ULA."
          pressed={draft.omr_mode === 'auto'}
          inUse={saved.omr_mode === 'auto'}
          disabled={disabled}
          onPick={() => edit((d) => ({ ...d, omr_mode: 'auto' }), 'omr')}
        />
        <PickCard
          name="Custom"
          text="A /64 you choose, for example from your own address space. Overrides prefix delegation."
          pressed={draft.omr_mode === 'custom'}
          inUse={saved.omr_mode === 'custom'}
          disabled={disabled}
          onPick={() => edit((d) => ({ ...d, omr_mode: 'custom' }), 'omr')}
        />
      </div>
      {custom && (
        <Field label="Custom prefix (/64)" error={error}>
          <input
            type="text"
            class={styles.mono}
            placeholder="2001:db8:1:2::/64"
            autocomplete="off"
            spellcheck={false}
            value={draft.omr_prefix}
            disabled={disabled}
            onInput={(e) => {
              const value = e.currentTarget.value;
              edit((d) => ({ ...d, omr_prefix: value }), 'omr');
            }}
          />
        </Field>
      )}
      {!custom && error && (
        <p class={styles.error} role="alert">
          {error}
        </p>
      )}
      <label class={styles.check}>
        <input
          type="checkbox"
          checked={draft.announce_ula}
          disabled={disabled}
          onChange={(e) => {
            const checked = e.currentTarget.checked;
            edit((d) => ({ ...d, announce_ula: checked }));
          }}
        />
        <span>
          <strong>Also use and announce the board's own ULA</strong>
          {' ('}
          <span class={styles.mono}>{ula || 'not known yet'}</span>
          {'). '}
          {custom
            ? 'With a custom prefix, devices get an address from both.'
            : 'In automatic mode the ULA is already the OMR prefix; this only decides whether it is announced.'}
        </span>
      </label>
      <div class={styles.facts}>
        <Row label="OMR prefix in use" value={st?.omr_prefix || 'unknown'} />
        {own !== null && <Row label="This router's prefix" value={own} />}
        <Row label="Board's own ULA" value={ula || 'unknown'} />
        <div class={styles.announced}>
          <span class={styles.muted}>Announced</span>
          {Array.isArray(announced) ? (
            <ul class={styles.list}>
              {announced.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          ) : (
            <span>{announced}</span>
          )}
        </div>
      </div>
      <p class={styles.hint}>
        Prefixes added on the Mesh tools page stay as they are and are not announced.
      </p>
    </>
  );
}
