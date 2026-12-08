import type { DeviceRouting } from '../../api/types';
import { Button } from '../../ui/button';
import { Chip } from '../../ui/chip';
import { Field } from '../../ui/field';
import { bgpNote, type Draft, type ErrorKey, MAX_PEERS, sessionRows } from './logic';
import styles from './routing_page.module.css';
import { edit } from './routing_state';

type BgpPanelProps = {
  state: DeviceRouting;
  draft: Draft;
  errors: Partial<Record<ErrorKey, string>>;
  disabled: boolean;
};

/** BGP: this board's ASN, router ID and hold time, up to two peers, and the sessions as the board reports them. */
export function BgpPanel({ state, draft, errors, disabled }: BgpPanelProps) {
  const routerId = state.status?.bgp?.router_id;
  const note = bgpNote(state);
  const sessions = sessionRows(state);
  const setPeer = (i: number, change: Partial<Draft['peers'][number]>) =>
    edit(
      (d) => ({ ...d, peers: d.peers.map((p, at) => (at === i ? { ...p, ...change } : p)) }),
      'peers',
    );
  return (
    <>
      <fieldset class={styles.group}>
        <legend>This board</legend>
        <div class={styles.fields}>
          <Field label="Local ASN" error={errors.asn}>
            <input
              type="text"
              inputMode="numeric"
              value={draft.local_asn}
              disabled={disabled}
              onInput={(e) => {
                const value = e.currentTarget.value;
                edit((d) => ({ ...d, local_asn: value }), 'asn');
              }}
            />
          </Field>
          <Field label="Router ID (optional)" error={errors.routerid}>
            <input
              type="text"
              placeholder={routerId ? `${routerId} (from IPv4)` : 'from IPv4'}
              value={draft.router_id}
              disabled={disabled}
              onInput={(e) => {
                const value = e.currentTarget.value;
                edit((d) => ({ ...d, router_id: value }), 'routerid');
              }}
            />
          </Field>
          <Field label="Hold time (s)" error={errors.hold}>
            <input
              type="text"
              inputMode="numeric"
              value={draft.hold_time}
              disabled={disabled}
              onInput={(e) => {
                const value = e.currentTarget.value;
                edit((d) => ({ ...d, hold_time: value }), 'hold');
              }}
            />
          </Field>
        </div>
      </fieldset>

      <fieldset class={styles.group}>
        <legend>Peers (up to 2)</legend>
        {draft.peers.map((p, i) => (
          // A peer row is its position: a key by value would remount the row on every keystroke.
          <div key={i} class={styles.peer}>
            <Field label="Peer address">
              <input
                type="text"
                class={styles.mono}
                value={p.address}
                disabled={disabled}
                onInput={(e) => setPeer(i, { address: e.currentTarget.value })}
              />
            </Field>
            <Field label="Peer ASN">
              <input
                type="text"
                inputMode="numeric"
                value={p.asn}
                disabled={disabled}
                onInput={(e) => setPeer(i, { asn: e.currentTarget.value })}
              />
            </Field>
            <Button
              disabled={disabled}
              onClick={() =>
                edit((d) => ({ ...d, peers: d.peers.filter((_, at) => at !== i) }), 'peers')
              }
            >
              Remove
            </Button>
          </div>
        ))}
        {errors.peers && (
          <p class={styles.error} role="alert">
            {errors.peers}
          </p>
        )}
        <p class={styles.hint}>
          Same ASN as this board: iBGP. Different: eBGP. No password: lwIP has no TCP-MD5, so limit
          this peer with a prefix-list on the router. Routes the peer sends are counted and dropped.
        </p>
        <Button
          disabled={disabled || draft.peers.length >= MAX_PEERS}
          onClick={() =>
            edit((d) => ({ ...d, peers: [...d.peers, { address: '', asn: '' }] }), 'peers')
          }
        >
          Add peer
        </Button>
      </fieldset>

      <h3 class={styles.sub} id="routing-sessions">
        Sessions
      </h3>
      {note && <p class={styles.hint}>{note}</p>}
      {sessions.length > 0 && (
        <div class={styles.scroll}>
          <table class={styles.table} aria-labelledby="routing-sessions">
            <thead>
              <tr>
                <th scope="col">Peer</th>
                <th scope="col">State</th>
                <th scope="col">Up for</th>
                <th scope="col" class={styles.num}>
                  Received (dropped)
                </th>
                <th scope="col">Last error</th>
              </tr>
            </thead>
            <tbody>
              {sessions.map((s) => (
                <tr key={s.address}>
                  <td class={styles.mono}>
                    {s.address}
                    {s.as && <span class={styles.as}>{s.as}</span>}
                  </td>
                  <td>
                    <Chip tone={s.chip.tone}>{s.chip.text}</Chip>
                  </td>
                  <td>{s.upFor}</td>
                  <td class={styles.num}>{s.dropped}</td>
                  <td>{s.lastError ?? <span class={styles.muted}>none</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p class={styles.hint}>Refreshes every 5 seconds.</p>
    </>
  );
}
