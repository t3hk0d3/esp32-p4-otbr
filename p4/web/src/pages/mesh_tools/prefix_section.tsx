import { useState } from 'preact/hooks';
import { prefixProblem } from '../../lib/ipv6';
import { Button } from '../../ui/button';
import { ConfirmDialog } from '../../ui/confirm_dialog';
import { Field } from '../../ui/field';
import { MessageLine } from '../../ui/message_line';
import styles from './mesh_tools_page.module.css';
import { addPrefix, deletePrefix, toolsState } from './tools_state';

/** Add an on-mesh prefix to the Thread network, or delete one. The page does not list them: it works on what is typed. */
export function PrefixSection() {
  const s = toolsState;
  const [asking, setAsking] = useState(false);
  const busy = s.prefixBusy.value;

  const askDelete = () => {
    // A bad prefix shows its rule (through deletePrefix) instead of a question about nothing.
    if (prefixProblem(s.prefixText.value)) void deletePrefix();
    else setAsking(true);
  };

  return (
    <>
      <p class={styles.text}>Add or remove on-mesh prefixes from the Thread network.</p>
      <form
        class={styles.form}
        onSubmit={(e) => {
          e.preventDefault();
          void addPrefix();
        }}
      >
        <Field label="Prefix" hint="IPv6 prefix for on-mesh routing">
          <input
            type="text"
            class={styles.mono}
            autocomplete="off"
            spellcheck={false}
            placeholder="e.g. fd12:3456:789a::"
            value={s.prefixText.value}
            disabled={busy}
            onInput={(e) => {
              s.prefixText.value = e.currentTarget.value;
            }}
          />
        </Field>
        <label class={styles.check}>
          <input
            type="checkbox"
            checked={s.defaultRoute.value}
            disabled={busy}
            onChange={(e) => {
              s.defaultRoute.value = e.currentTarget.checked;
            }}
          />
          <span>Default Route</span>
        </label>
        <div class={styles.actions}>
          <Button variant="primary" disabled={busy} onClick={() => void addPrefix()}>
            Add Prefix
          </Button>
          <Button disabled={busy} onClick={askDelete}>
            Delete Prefix
          </Button>
        </div>
      </form>
      <MessageLine text={s.prefixLine.value.text} tone={s.prefixLine.value.tone} />

      <ConfirmDialog
        open={asking}
        title="Delete the prefix?"
        confirmLabel="Delete Prefix"
        onCancel={() => setAsking(false)}
        onConfirm={() => {
          setAsking(false);
          void deletePrefix();
        }}
      >
        <p>{`Delete the on-mesh prefix ${s.prefixText.value.trim()} from the Thread network?`}</p>
      </ConfirmDialog>
    </>
  );
}
