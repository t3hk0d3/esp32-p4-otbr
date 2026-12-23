import { operation } from '../../state/operation';
import { usePagePoller } from '../../state/use_page_poller';
import { Button } from '../../ui/button';
import { Chip } from '../../ui/chip';
import { Field } from '../../ui/field';
import { MessageLine } from '../../ui/message_line';
import { commissionerChip } from './logic';
import styles from './mesh_tools_page.module.css';
import { loadCommissioner, startJoiner, stopCommissioner, toolsState } from './tools_state';

const POLL_MS = 5000;

/**
 * Commission a device: let a new Thread device join with the code printed on it (its PSKd). The commissioner is
 * started for it and stays on until it is stopped here.
 */
export function CommissionSection() {
  const s = toolsState;
  const state = s.commissioner.value;
  // Read once; after that only while it is on (to see it stop by itself).
  usePagePoller(
    () => (s.commissioner.peek() === 'disabled' ? Promise.resolve(true) : loadCommissioner()),
    POLL_MS,
  );
  const chip = commissionerChip(state);
  const busy = s.commissionBusy.value || operation.value !== null;
  const waiting = s.joiners.value;

  return (
    <>
      <p class={styles.text}>
        The commissioner authenticates and authorises new Thread devices (joiners) onto the network
        using a pre-shared key for the device (PSKd).
      </p>
      <p class={styles.stateRow}>
        <span>Commissioner</span> <Chip tone={chip.tone}>{chip.text}</Chip>
        {state === 'active' && (
          <span class={styles.hint}>
            {waiting === 1 ? '1 device code waits' : `${waiting} device codes wait`}
          </span>
        )}
      </p>
      <form
        class={styles.form}
        onSubmit={(e) => {
          e.preventDefault();
          void startJoiner();
        }}
      >
        <Field
          label="PSKd (joiner credential)"
          hint="6 to 32 digits and capital letters (no I, O, Q or Z), as printed on the device or its QR code. Then start joining on the device."
        >
          <input
            type="text"
            class={styles.mono}
            autocomplete="off"
            spellcheck={false}
            placeholder="The code printed on the new device"
            value={s.pskd.value}
            disabled={busy}
            onInput={(e) => {
              s.pskd.value = e.currentTarget.value;
            }}
          />
        </Field>
        <div class={styles.actions}>
          <Button variant="primary" disabled={busy} onClick={() => void startJoiner()}>
            Start Commissioner
          </Button>
          {state !== null && state !== 'disabled' && (
            <Button disabled={busy} onClick={() => void stopCommissioner()}>
              Stop commissioner
            </Button>
          )}
        </div>
      </form>
      <MessageLine text={s.commissionLine.value.text} tone={s.commissionLine.value.tone} />
    </>
  );
}
