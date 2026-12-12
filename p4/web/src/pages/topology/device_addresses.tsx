import { Button } from '../../ui/button';
import { CopyButton } from './copy_button';
import styles from './device_dialog.module.css';
import { TONE } from './device_facts';
import { addressView } from './dialog_logic';
import type { Device } from './model';
import type { Model } from './names';
import { dialog, ping, toggleInternal } from './topology_state';

/** The dialog's addresses (B 2.5.4): the note, one line per address with Copy and Ping, the toggle, the ping output. */
export function DeviceAddresses({ m, d }: { m: Model; d: Device }) {
  const view = addressView(m, d, dialog.showInternal.value);
  const out = dialog.ping.value;
  return (
    <div class={styles.block}>
      <h3 class={styles.heading}>Addresses</h3>
      {view.note && <p class={`${styles.note} ${TONE[view.note.tone]}`}>{view.note.text}</p>}
      {view.lines.map((a, i) => (
        // A device may list one address twice: the place, not the text, keys the line.
        <div key={i} class={styles.addr}>
          <span class={a.internal ? `${styles.tag} ${styles.muted}` : styles.tag}>{a.tag}</span>
          <span class={`${styles.mono} ${styles.addrText}`}>{a.addr}</span>
          <CopyButton text={a.addr} />
          <Button onClick={() => void ping(a.addr)}>Ping</Button>
        </div>
      ))}
      {view.toggle && (
        <button type="button" class={styles.link} onClick={toggleInternal}>
          {view.toggle}
        </button>
      )}
      <div role="status" class={styles.ping}>
        {out && (
          <>
            <div class={styles.mono}>{`ping ${out.address}`}</div>
            {out.lines.map((line, i) => (
              <div key={i} class={out.error ? styles.fault : undefined}>
                {line}
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
