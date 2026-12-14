import { useEffect, useRef, useState } from 'preact/hooks';
import { readNicknames, type Store } from '../../lib/nicknames';
import { operation } from '../../state/operation';
import { usePagePoller } from '../../state/use_page_poller';
import { Button } from '../../ui/button';
import { CopyAddress } from '../../ui/copy_address';
import { Field } from '../../ui/field';
import { MessageLine } from '../../ui/message_line';
import { addBan, bansState, loadBans, removeBan } from '../router_bans/bans_state';
import { bansView, rowView, statusLine } from '../router_bans/logic';
import styles from './router_bans_section.module.css';

/** How often the list is read while the section is on screen. */
const POLL_MS = 10_000;

/** The browser's storage, or null where it cannot be reached (storage turned off). */
function storage(): Store {
  try {
    return localStorage;
  } catch {
    return null;
  }
}

/**
 * The router ban list: its count and status, one row per banned device, and a form to ban an address. The names are
 * the nicknames the Topology page stores, read once per visit; everything the board or a person wrote renders as text.
 */
export function RouterBansSection() {
  const [names] = useState(() => readNicknames(storage()));
  const [address, setAddress] = useState('');
  const [demote, setDemote] = useState(false);
  /** The entry just removed and the address whose Remove button gets the focus (null: the address field). */
  const refocus = useRef<{ gone: string; next: string | null } | null>(null);
  const table = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  usePagePoller(loadBans, POLL_MS);

  // After a remove the row is gone and the focus with it: it goes to a neighbour, or to the form when none is left.
  // Only once the operation's lock is released: until then every button is disabled and cannot take focus.
  useEffect(() => {
    const r = refocus.current;
    if (r === null || operation.value !== null) return;
    if (bansState.list.value?.bans.some((b) => b.ext_address === r.gone)) return;
    refocus.current = null;
    const next = r.next
      ? table.current?.querySelector<HTMLElement>(`button[data-ban="${r.next}"]`)
      : null;
    (next ?? field.current)?.focus();
  });

  const s = bansState;
  if (s.missing.value) return null;
  const locked = operation.value !== null;
  const list = s.list.value;
  const view = list ? bansView(list) : null;

  const remove = (index: number) => {
    const bans = view?.bans ?? [];
    const gone = (bans[index] as { ext_address: string }).ext_address;
    const neighbour = bans[index + 1] ?? bans[index - 1];
    refocus.current = { gone, next: neighbour?.ext_address ?? null };
    void removeBan(gone).then((ok) => {
      if (!ok) refocus.current = null;
    });
  };

  const add = () => {
    void addBan(address, { release: demote }).then((ok) => {
      if (ok) {
        setAddress('');
        setDemote(false);
      }
    });
  };

  return (
    <>
      <p class={styles.text}>Devices this board refuses as routers while it leads the network.</p>
      {s.readError.value && <p class={styles.problem}>The ban list could not be read.</p>}
      {view !== null && (
        <>
          <p class={styles.head}>
            <strong>{view.countText}</strong>
            <span class={styles.muted}>{list ? statusLine(list) : ''}</span>
          </p>
          {view.bans.length === 0 ? (
            <p class={styles.muted}>No device is banned.</p>
          ) : (
            <div class={styles.scroll} ref={table}>
              <table class={styles.table}>
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col">Extended address</th>
                    <th scope="col">Refusals</th>
                    <th scope="col">Last refusal</th>
                    <th scope="col">
                      <span class={styles.hidden}>Action</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {view.bans.map((ban, index) => {
                    const row = rowView(ban, names[ban.ext_address] ?? null);
                    return (
                      <tr key={ban.ext_address}>
                        <td data-label="Name">
                          <span class={row.generic ? styles.muted : styles.name}>{row.name}</span>
                          {row.routerNow && <span class={styles.tag}>Router now</span>}
                        </td>
                        <td data-label="Extended address">
                          <CopyAddress text={ban.ext_address} />
                        </td>
                        <td data-label="Refusals">{row.refused}</td>
                        <td data-label="Last refusal">{row.last}</td>
                        <td>
                          <Button
                            disabled={locked}
                            data-ban={ban.ext_address}
                            aria-label={`Remove router ban of ${row.name} (${ban.ext_address})`}
                            onClick={() => remove(index)}
                          >
                            Remove
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <form
            class={styles.form}
            onSubmit={(e) => {
              e.preventDefault();
              if (!locked && !view.full) add();
            }}
          >
            <Field
              label="Extended address"
              hint="16 hex digits; colons, dashes and spaces are fine"
            >
              <input
                type="text"
                class={styles.mono}
                ref={field}
                autocomplete="off"
                spellcheck={false}
                placeholder="e.g. f4ce36a1b2c3d4e5"
                value={address}
                onInput={(e) => setAddress(e.currentTarget.value)}
              />
            </Field>
            <label class={styles.check}>
              <input
                type="checkbox"
                checked={demote}
                onChange={(e) => setDemote(e.currentTarget.checked)}
              />
              <span>Demote it now</span>
            </label>
            <div class={styles.actions}>
              <Button variant="primary" disabled={locked || view.full} onClick={add}>
                Add
              </Button>
              {view.full && <span class={styles.muted}>The list is full.</span>}
            </div>
          </form>
        </>
      )}
      <MessageLine text={s.line.value.text} tone={s.line.value.tone} />
    </>
  );
}
