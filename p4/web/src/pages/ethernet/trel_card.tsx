import { network, status } from '../../state/board';
import { operation } from '../../state/operation';
import { Chip } from '../../ui/chip';
import { MessageLine } from '../../ui/message_line';
import { Row } from '../../ui/row';
import { Segmented } from '../../ui/segmented';
import styles from './ethernet_page.module.css';
import { trelView } from './logic';
import { eth, setTrel } from './network_state';

/** TREL: Thread mesh links over Ethernet. Hidden in a build without TREL (status.trel null). */
export function TrelCard() {
  const v = trelView(status.value?.trel, network.value?.mode ?? 'single');
  if (!v.available) return null;
  const on = eth.draft.value?.trel ?? status.value?.trel?.enabled ?? false;
  const disabled = eth.trelSending.value || operation.value !== null;
  const line = eth.trelMsg.value;
  return (
    <section class={styles.card} aria-labelledby="trel-card-title">
      <div class={styles.cardHead}>
        <h2 id="trel-card-title" class={styles.cardTitle}>
          TREL
        </h2>
        <Chip tone={v.tone}>{v.chip}</Chip>
        <Chip tone="plain">{v.where}</Chip>
      </div>
      <p class={styles.hint}>
        Carries Thread mesh links over Ethernet to other border routers of the same Thread network
        on this link. Thread devices still use the radio.
      </p>
      <Segmented
        label="TREL"
        options={[
          { value: false, text: 'Off' },
          { value: true, text: 'On' },
        ]}
        value={on}
        disabled={disabled}
        onChange={(x) => void setTrel(x)}
      />
      <div class={styles.stats}>
        <Row label="Peers" value={v.peersOther ? `${v.peers} ${v.peersOther}` : v.peers} />
        <Row label="Sent" value={v.tx} />
        <Row label="Received" value={v.rx} />
        <Row label="Send failures" value={v.failures} />
      </div>
      {v.peerList.length > 0 && (
        <div class={styles.scroll}>
          <table class={styles.table}>
            <thead>
              <tr>
                <th scope="col">Extended address</th>
                <th scope="col">Network (ext. PAN ID)</th>
                <th scope="col">Preference</th>
                <th scope="col">Address</th>
              </tr>
            </thead>
            <tbody>
              {v.peerList.map((p) => (
                <tr key={`${p.ext_address}-${p.address}`}>
                  <td class={styles.mono}>{p.ext_address}</td>
                  <td>
                    {p.panId} <Chip tone={p.tone}>{p.network}</Chip>
                  </td>
                  <td>
                    {p.prefParts.length
                      ? p.prefParts.map((part, n) =>
                          part.low ? (
                            <span key={n} class={styles.low} data-low>
                              {part.text}
                            </span>
                          ) : (
                            <span key={n}>{part.text}</span>
                          ),
                        )
                      : '-'}
                  </td>
                  <td class={styles.mono}>{p.address}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {v.hint && <p class={styles.hint}>{v.hint}</p>}
      <div data-testid="trel-message">
        <MessageLine text={line.text} tone={line.tone} />
      </div>
    </section>
  );
}
