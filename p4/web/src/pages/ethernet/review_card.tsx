import { network, status } from '../../state/board';
import { operation } from '../../state/operation';
import { Button } from '../../ui/button';
import styles from './ethernet_page.module.css';
import { changes, reachText, reviewWarnings, taggedVlans } from './logic';
import { apply, backToEditing, eth, setAck } from './network_state';

/** What Apply changes, what to look out for, what happens then, the tagged-VLAN tick, and Apply. */
export function ReviewCard() {
  const d = eth.draft.value;
  const cur = eth.cur.value;
  if (!d || !cur || !eth.review.value) return null;
  const rows = changes(cur, d);
  const tagged = taggedVlans(d);
  // Zigbee runs when the status names its radio channel, as the Overview reads it.
  const warnings = reviewWarnings(cur, d, !!status.value?.zigbee_channel, network.value);
  const busy = operation.value !== null || eth.trelSending.value;
  const canApply = rows.length > 0 && (tagged.length === 0 || eth.ack.value) && !busy;
  return (
    <section class={styles.card} aria-labelledby="review-title">
      <h2 id="review-title" class={styles.cardTitle}>
        Review and apply
      </h2>
      <div class={styles.scroll}>
        <table class={styles.table}>
          <thead>
            <tr>
              <th scope="col">Setting</th>
              <th scope="col">Now</th>
              <th scope="col">After apply</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.what}>
                <th scope="row">{r.what}</th>
                <td>{r.from}</td>
                <td>{r.to}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {warnings.length > 0 && (
        <div class={styles.warn} data-testid="review-warnings">
          {warnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
        </div>
      )}
      <h3 class={styles.sub}>What happens when you apply</h3>
      <ol class={styles.steps}>
        <li>
          The board saves the new settings as a trial and reboots. This page loses its connection.
        </li>
        <li>{`Open the device page again at ${reachText(d)}.`}</li>
        <li>
          Press <strong>Keep new settings</strong> within 5 minutes. If you don't, or the board
          can't be reached, it goes back to the current settings by itself.
        </li>
      </ol>
      {tagged.length > 0 && (
        <label class={styles.ack}>
          <input
            type="checkbox"
            checked={eth.ack.value}
            disabled={busy}
            onChange={(e) => setAck((e.currentTarget as HTMLInputElement).checked)}
          />{' '}
          {`The switch port this board is plugged into carries ${tagged.map((v) => `VLAN ${v}`).join(' and ')} as tagged VLANs. Without that the board can't be reached until it goes back.`}
        </label>
      )}
      <p class={styles.hint}>
        Locked out? Wait 5 minutes for the revert, or run <code>net reset</code> on the USB console
        to go back to a single untagged port with DHCP.
      </p>
      <div class={styles.actions}>
        <Button disabled={busy} onClick={backToEditing}>
          Back to editing
        </Button>
        <Button variant="primary" disabled={!canApply} onClick={() => void apply()}>
          Apply and reboot
        </Button>
      </div>
    </section>
  );
}
