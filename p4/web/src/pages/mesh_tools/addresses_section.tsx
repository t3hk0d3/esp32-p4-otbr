import { useEffect, useState } from 'preact/hooks';
import { Button } from '../../ui/button';
import { Chip } from '../../ui/chip';
import { ConfirmDialog } from '../../ui/confirm_dialog';
import { Field } from '../../ui/field';
import { MessageLine } from '../../ui/message_line';
import { addressRows } from '../network/logic';
import styles from './mesh_tools_page.module.css';
import { addAddress, loadAddresses, removeAddress, toolsState } from './tools_state';

const ORIGIN_TONE: Record<string, 'ok' | 'warn' | 'plain'> = { manual: 'ok', thread: 'warn' };

/** The Thread interface's unicast addresses, and adding or removing a manual one. */
export function AddressesSection() {
  const s = toolsState;
  const [removing, setRemoving] = useState<string | null>(null);
  const rows = addressRows(s.addresses.value);
  const problem = s.addressesProblem.value;
  const busy = s.addressBusy.value;

  // Read once per visit; Refresh and every change read again.
  useEffect(() => {
    void loadAddresses();
  }, []);

  return (
    <>
      <div class={styles.subHead}>
        <p class={styles.text}>IPv6 unicast addresses of the Thread interface.</p>
        <Button disabled={s.addressesLoading.value} onClick={() => void loadAddresses()}>
          {s.addressesLoading.value ? 'Loading...' : 'Refresh'}
        </Button>
      </div>
      {problem ? (
        <p class={styles.warn} role="status">
          {problem}
        </p>
      ) : rows.length === 0 ? (
        <p class={styles.hint}>{s.addresses.value === null ? 'Loading...' : 'No addresses'}</p>
      ) : (
        <div class={styles.scroll}>
          <table class={styles.table}>
            <thead>
              <tr>
                <th scope="col">Address</th>
                <th scope="col">Origin</th>
                <th scope="col">Status</th>
                <th scope="col">
                  <span class={styles.hidden}>Action</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.address}>
                  <th scope="row" class={styles.mono}>
                    {r.text}
                  </th>
                  <td>
                    <Chip tone={ORIGIN_TONE[r.origin] ?? 'plain'}>{r.origin}</Chip>
                  </td>
                  <td>
                    <Chip tone={r.state === 'preferred' ? 'ok' : 'bad'}>{r.state}</Chip>
                  </td>
                  <td>
                    {r.origin === 'manual' && (
                      <Button
                        disabled={busy}
                        aria-label={`Remove ${r.address}`}
                        onClick={() => setRemoving(r.address)}
                      >
                        Remove
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <form
        class={styles.form}
        onSubmit={(e) => {
          e.preventDefault();
          void addAddress();
        }}
      >
        <Field
          label="IPv6 address"
          hint="Add a manually-assigned unicast IPv6 address to the Thread interface."
        >
          <input
            type="text"
            class={styles.mono}
            autocomplete="off"
            spellcheck={false}
            placeholder="e.g. 2001::dead:beef:cafe"
            value={s.addressText.value}
            disabled={busy}
            onInput={(e) => {
              s.addressText.value = e.currentTarget.value;
            }}
          />
        </Field>
        <div class={styles.actions}>
          <Button variant="primary" disabled={busy} onClick={() => void addAddress()}>
            Add Address
          </Button>
        </div>
      </form>
      <MessageLine text={s.addressLine.value.text} tone={s.addressLine.value.tone} />

      <ConfirmDialog
        open={removing !== null}
        title="Remove the address?"
        confirmLabel="Remove"
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          const address = removing;
          setRemoving(null);
          if (address) void removeAddress(address);
        }}
      >
        <p>{`Remove the address ${removing ?? ''} from the Thread interface?`}</p>
      </ConfirmDialog>
    </>
  );
}
