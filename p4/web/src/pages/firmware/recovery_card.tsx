import { useState } from 'preact/hooks';
import { hrefFor } from '../../shell/nav';
import { status } from '../../state/board';
import { operation } from '../../state/operation';
import { Button } from '../../ui/button';
import { Chip } from '../../ui/chip';
import { ConfirmDialog } from '../../ui/confirm_dialog';
import { MessageLine } from '../../ui/message_line';
import styles from './firmware_page.module.css';
import { fw, recoverRadio, showRadioConsole } from './firmware_state';
import { jumperOff, jumperPresent, jumperWaits } from './logic';

const JUMPER_DOC =
  'https://github.com/t3hk0d3/esp32-p4-otbr/blob/master/docs/maintenance-jumper.md';

/** Radio recovery over the maintenance jumper: rewrite the radio's base image, and its console. */
export function RecoveryCard() {
  const s = status.value;
  const off = jumperOff(s);
  const waits = jumperWaits(s);
  const fitted = !off && !waits && jumperPresent(s);
  const failed = !!s?.jumper?.recovery_failed;
  const busy = operation.value !== null;
  const [asking, setAsking] = useState(false);
  const line = fw.lines.recover.value;
  const log = fw.log.value;
  return (
    <div class={styles.card}>
      <p class={styles.text}>
        <Chip tone={fitted ? 'warn' : 'plain'}>
          {fitted
            ? failed
              ? 'Jumper fitted, last recovery failed'
              : 'Jumper fitted'
            : off
              ? 'Jumper off in settings'
              : waits
                ? 'Jumper on after a restart'
                : 'Jumper not fitted'}
        </Chip>
      </p>
      {fitted ? (
        <>
          <p class={styles.text}>
            Recover rewrites the radio co-processor base image through its ROM loader and restarts
            it. If the Radio Co-Processor card then shows no installed firmware, install it again.
            Remove the jumper when you are done.
          </p>
          <div class={styles.actions}>
            <Button disabled={busy} onClick={() => setAsking(true)}>
              Recover radio
            </Button>
            <Button disabled={busy} onClick={() => void showRadioConsole()}>
              Show radio console
            </Button>
          </div>
          <div data-testid="recover-message">
            <MessageLine text={line.text} tone={line.tone} />
          </div>
          {log !== null && (
            <pre class={styles.log} data-testid="radio-log">
              {log}
            </pre>
          )}
        </>
      ) : off ? (
        <p class={styles.text}>
          The maintenance jumper is off in settings. Turn it on in the built-in radio's settings on
          the Radios page, then restart. <a href={hrefFor('radios')}>Open Radios</a>
        </p>
      ) : waits ? (
        <p class={styles.text}>
          The maintenance jumper is on in settings, but the board has not restarted since. Restart
          the board to use the jumper. <a href={hrefFor('board')}>Open Board</a>
        </p>
      ) : (
        <p class={styles.text}>
          If the radio does not start even after a radio firmware update, fit the maintenance jumper
          and reload this page. The board can then rewrite the radio co-processor from scratch and
          show its console.{' '}
          <a href={JUMPER_DOC} target="_blank" rel="noopener">
            How to fit the jumper
          </a>
        </p>
      )}
      {asking && (
        <ConfirmDialog
          open={true}
          title="Recover the radio"
          confirmLabel="Recover radio"
          onConfirm={() => {
            setAsking(false);
            void recoverRadio();
          }}
          onCancel={() => setAsking(false)}
        >
          <p>
            Rewrite the radio co-processor base image over the maintenance jumper? The Thread
            network stops while it runs; the radio firmware may have to be installed again
            afterwards.
          </p>
        </ConfirmDialog>
      )}
    </div>
  );
}
