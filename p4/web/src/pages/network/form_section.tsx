import { useState } from 'preact/hooks';
import { status } from '../../state/board';
import { operation } from '../../state/operation';
import { Button } from '../../ui/button';
import { ConfirmDialog } from '../../ui/confirm_dialog';
import { Field } from '../../ui/field';
import { Fold } from '../../ui/fold';
import { MessageLine } from '../../ui/message_line';
import { changeState, formNetwork } from './change_state';
import {
  currentNetwork,
  type FormField,
  type FormValues,
  formActionText,
  randomNetwork,
  replaceQuestion,
  validateForm,
} from './logic';
import styles from './network_page.module.css';

/** The fixed start value of the channel; the other values are random for every visit. */
const DEFAULT_CHANNEL = '15';

const cryptoBytes = (n: number) => crypto.getRandomValues(new Uint8Array(n));
const freshValues = (channel: string): FormValues => ({ ...randomNetwork(cryptoBytes), channel });

/**
 * Form a new Thread network. The key and IDs are random for every visit and are replaced once a network has formed;
 * they live in this component only.
 */
export function FormSection() {
  const busy = operation.value !== null;
  const [values, setValues] = useState<FormValues>(() => freshValues(DEFAULT_CHANNEL));
  const [errors, setErrors] = useState<Partial<Record<FormField, string>>>({});
  const [keyShown, setKeyShown] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [asking, setAsking] = useState(false);

  const set = (field: FormField) => (e: { currentTarget: HTMLInputElement }) => {
    const value = e.currentTarget.value;
    setValues((v) => ({ ...v, [field]: value }));
  };
  const submit = () => {
    const problems = validateForm(values);
    setErrors(Object.fromEntries(problems.map((p) => [p.field, p.text])));
    if (problems.some((p) => p.field === 'extPanId')) setAdvanced(true);
    if (problems.length === 0) setAsking(true);
  };

  return (
    <>
      <p class={styles.text}>
        Create a new Thread network. The key and IDs are random for every visit; keep them unless
        you need specific values.
      </p>
      <div class={styles.actions}>
        <Button disabled={busy} onClick={() => setValues((v) => freshValues(v.channel))}>
          New random values
        </Button>
      </div>
      <div class={styles.fields}>
        <Field label="Network name (1-16 characters)" error={errors.networkName}>
          <input
            type="text"
            value={values.networkName}
            disabled={busy}
            onInput={set('networkName')}
          />
        </Field>
        <div class={styles.keyRow}>
          <Field label="Network key (32 hex characters)" error={errors.networkKey}>
            <input
              type={(keyShown ? 'text' : 'password') as 'text'}
              class={styles.mono}
              autocomplete="off"
              spellcheck={false}
              value={values.networkKey}
              disabled={busy}
              onInput={set('networkKey')}
            />
          </Field>
          <Button
            aria-label={keyShown ? 'Hide the network key' : 'Show the network key'}
            onClick={() => setKeyShown(!keyShown)}
          >
            {keyShown ? 'Hide' : 'Show'}
          </Button>
        </div>
        <Field label="PAN ID (0x0000-0xfffe)" error={errors.panId}>
          <input
            type="text"
            class={styles.mono}
            value={values.panId}
            disabled={busy}
            onInput={set('panId')}
          />
        </Field>
        <Field label="Channel (11-26)" error={errors.channel}>
          <input
            type="text"
            inputMode="numeric"
            value={values.channel}
            disabled={busy}
            onInput={set('channel')}
          />
        </Field>
      </div>
      <Fold title="Advanced Options" open={advanced} onToggle={() => setAdvanced(!advanced)}>
        <Field label="Extended PAN ID (16 hex characters)" error={errors.extPanId}>
          <input
            type="text"
            class={styles.mono}
            value={values.extPanId}
            disabled={busy}
            onInput={set('extPanId')}
          />
        </Field>
      </Fold>
      <div class={styles.actions}>
        <Button variant="primary" disabled={busy} onClick={submit}>
          Form Network
        </Button>
      </div>
      <MessageLine text={changeState.formLine.value.text} tone={changeState.formLine.value.tone} />

      <ConfirmDialog
        open={asking}
        title="Replace the network?"
        confirmLabel="Form Network"
        onCancel={() => setAsking(false)}
        onConfirm={() => {
          setAsking(false);
          // The key of the network that now runs does not stay in the form.
          void formNetwork(values).then((formed) => {
            if (!formed) return;
            setValues((v) => freshValues(v.channel));
            setKeyShown(false);
          });
        }}
      >
        <p>{replaceQuestion(formActionText(values), currentNetwork(status.value))}</p>
      </ConfirmDialog>
    </>
  );
}
