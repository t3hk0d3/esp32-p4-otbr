import { useState } from 'preact/hooks';
import { operation } from '../../state/operation';
import { Button } from '../../ui/button';
import { ConfirmDialog } from '../../ui/confirm_dialog';
import { MessageLine } from '../../ui/message_line';
import { Segmented } from '../../ui/segmented';
import { usbCost, usbHubNote, usbRestartNeeded } from './logic';
import styles from './radios_page.module.css';
import { radios, restartForUsb, setUsbSpeed } from './radios_state';

/** The USB port speed: stored now, it applies at the next restart. Hidden on a board without /device/usb. */
export function UsbSpeedCard() {
  const u = radios.usb.value;
  const [asking, setAsking] = useState(false);
  if (!u) return null;
  const busy = operation.value !== null;
  const hub = usbHubNote(u);
  const line = radios.usbLine.value;
  const restart = radios.usbPending.value || usbRestartNeeded(u);
  return (
    <section class={styles.card} aria-labelledby="usb-title">
      <h2 id="usb-title" class={styles.cardTitle}>
        USB port speed
      </h2>
      <div class={styles.usbRow}>
        <Segmented
          label="Speed"
          options={[
            { value: 'high', text: 'High-Speed' },
            { value: 'full', text: 'Full-Speed' },
          ]}
          value={u.speed}
          disabled={busy}
          onChange={(v) => void setUsbSpeed(v as 'high' | 'full')}
        />
        {restart && (
          <Button disabled={busy} onClick={() => setAsking(true)}>
            Restart now
          </Button>
        )}
      </div>
      <p class={styles.hint}>{usbCost(u)}</p>
      {hub && <p class={styles.warn}>{hub}</p>}
      <div data-testid="usb-message">
        <MessageLine text={line.text} tone={line.tone} />
      </div>
      {asking && (
        <ConfirmDialog
          open={true}
          title="Restart the board"
          confirmLabel="Restart now"
          onConfirm={() => {
            setAsking(false);
            void restartForUsb();
          }}
          onCancel={() => setAsking(false)}
        >
          <p>Restart the board now? Thread devices lose the border router for about 20 s.</p>
        </ConfirmDialog>
      )}
    </section>
  );
}
