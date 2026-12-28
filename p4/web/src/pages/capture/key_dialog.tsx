import { useId, useRef, useState } from 'preact/hooks';
import { Button } from '../../ui/button';
import { Field } from '../../ui/field';
import { Modal } from '../../ui/modal';
import { addNetworkKey, captureSession } from './capture_session';
import type { KeyKind } from './keys';
import styles from './keys_panel.module.css';

const KINDS: Record<KeyKind, { title: string; hint: string }> = {
  thread: { title: 'Add a Thread network key', hint: '32 hex digits, with or without colons.' },
  zigbee: {
    title: 'Add a Zigbee network key',
    hint: 'Hex as ZHA shows it, or the list of numbers from the Zigbee2MQTT configuration.',
  },
};

/** Adds one key. Open as long as it is shown. */
export function KeyDialog({ kind, onClose }: { kind: KeyKind; onClose: () => void }) {
  const [problem, setProblem] = useState('');
  const key = useRef<HTMLInputElement>(null);
  const name = useRef<HTMLInputElement>(null);
  const remember = useRef<HTMLInputElement>(null);
  const form = useId();
  const phase = captureSession.phase.value;
  const { title, hint } = KINDS[kind];

  const submit = (e: Event) => {
    e.preventDefault();
    const found = addNetworkKey({
      kind,
      text: key.current?.value ?? '',
      name: name.current?.value ?? '',
      remember: remember.current?.checked ?? false,
    });
    if (!found) {
      onClose();
      return;
    }
    setProblem(found);
    key.current?.focus();
  };

  return (
    <Modal
      open
      keepOnBackdrop
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form={form} variant="primary">
            Add key
          </Button>
        </>
      }
    >
      <form id={form} onSubmit={submit}>
        <Field label="Network key" hint={hint} error={problem}>
          <input
            ref={key}
            class={styles.key}
            type="text"
            autocomplete="off"
            autocapitalize="off"
            spellcheck={false}
            onInput={() => setProblem('')}
          />
        </Field>
        <Field label="Name" hint="Optional. Only for you to tell the keys apart.">
          <input ref={name} type="text" maxLength={64} autocomplete="off" />
        </Field>
        <label class={styles.remember}>
          <input ref={remember} type="checkbox" aria-describedby={`${form}-stored`} />
          Remember this key in this browser
        </label>
        <p id={`${form}-stored`} class={styles.muted}>
          The key is stored unencrypted. Anyone who can use this browser can read it. Leave this off
          on a shared computer.
        </p>
        {(phase === 'starting' || phase === 'capturing') && (
          <p>
            Changing the keys restarts the packet analyzer. The capture goes on, and the frames
            already received are decoded again.
          </p>
        )}
      </form>
    </Modal>
  );
}
