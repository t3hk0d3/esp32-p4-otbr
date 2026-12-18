import { hrefFor } from '../../shell/nav';
import { Button } from '../../ui/button';
import { Chip } from '../../ui/chip';
import { Row } from '../../ui/row';
import { addressRows, identifierRows, joined, maskPskc, networkRows } from './logic';
import styles from './network_page.module.css';
import { networkState } from './network_state';

/** The network the board is on: name, role, channel and IDs, from /get_properties. */
export function ThreadNetworkSection() {
  const props = networkState.props.value;
  return (
    <>
      {props && !joined(props) && (
        <p class={styles.note}>
          This border router is not part of a Thread network yet.{' '}
          <a href="#join">Form or join one</a>
        </p>
      )}
      <div class={styles.facts}>
        {networkRows(props).map((r) => (
          <Row key={r.label} label={r.label} value={r.value} />
        ))}
      </div>
    </>
  );
}

/** The board's identifiers; the PSKc stays hidden until Show. */
export function IdentifiersSection() {
  const props = networkState.props.value;
  const shown = networkState.pskcShown.value;
  const rows = identifierRows(props);
  return (
    <div class={styles.facts}>
      {rows.slice(0, 3).map((r) => (
        <Row key={r.label} label={r.label} value={r.value} />
      ))}
      <div class={styles.secret}>
        <span class={styles.muted}>PSKc</span>
        <span class={styles.mono} id="network-pskc">
          {maskPskc(props?.['OpenThread:PSKc'], shown)}
        </span>
        <Button
          aria-controls="network-pskc"
          aria-pressed={shown ? 'true' : 'false'}
          onClick={() => {
            networkState.pskcShown.value = !shown;
          }}
        >
          {shown ? 'Hide' : 'Show'}
        </Button>
      </div>
      {rows.slice(3).map((r) => (
        <Row key={r.label} label={r.label} value={r.value} />
      ))}
    </div>
  );
}

/** The addresses of the Thread interface, from /ipaddr. */
export function AddressesSection() {
  const rows = addressRows(networkState.addresses.value);
  return (
    <>
      <div class={styles.scroll}>
        <table class={styles.table}>
          <thead>
            <tr>
              <th scope="col">Address</th>
              <th scope="col">Origin</th>
              <th scope="col">State</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.address}>
                <th scope="row" class={styles.mono}>
                  {r.text}
                </th>
                <td>
                  <Chip tone="plain">{r.origin}</Chip>
                </td>
                <td>
                  <Chip tone={r.state === 'preferred' ? 'ok' : 'bad'}>{r.state}</Chip>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p class={styles.links}>
        <a href={hrefFor('mesh-tools')}>Manage</a>
      </p>
    </>
  );
}
