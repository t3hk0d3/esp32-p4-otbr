import { useState } from 'preact/hooks';
import { zhaAddress } from '../../lib/ha_addresses';
import { ZHA_DO_NOT_ADD } from '../../lib/pairing';
import { ADDRESS_NEEDS_TOKEN } from '../../lib/words';
import { hrefFor } from '../../shell/nav';
import { zigbeeState } from '../../shell/status_logic';
import { auth } from '../../state/auth';
import { network, status, zigbee, zigbeeError } from '../../state/board';
import { Button } from '../../ui/button';
import { Chip } from '../../ui/chip';
import { CopyField } from '../../ui/copy_field';
import { Led } from '../../ui/led';
import { MessageLine } from '../../ui/message_line';
import { Panel } from '../../ui/panel';
import { Row } from '../../ui/row';
import { TokenDialog } from '../../ui/token_dialog';
import {
  clientView,
  type LabelValue,
  memoryView,
  networkRows,
  reasonLine,
  sharedChannel,
  stateFacts,
  trafficRows,
} from './logic';
import styles from './zigbee_page.module.css';

const BUTTON_GIVES_STEPS =
  'The button below creates one and shows the steps, also for a ZHA that is set up already.';

function Rows({ rows }: { rows: LabelValue[] }) {
  return (
    <>
      {rows.map((r) => (
        <Row key={r.label} label={r.label} value={r.value} />
      ))}
    </>
  );
}

/**
 * The Zigbee coordinator: its state in words, the path Home Assistant's ZHA connects to, the client, the network as
 * ZHA set it, radio traffic, memory and the radio firmware. It reads only the board store, which polls /device/zigbee
 * while a radio runs Zigbee.
 */
export function ZigbeePage() {
  const s = status.value;
  const z = s?.zigbee_channel ? zigbee.value : null;
  const error = zigbeeError.value;
  const shared = sharedChannel(s, z);
  const [pairing, setPairing] = useState(false);

  return (
    <div class={styles.page}>
      <h1 class={styles.title}>Coordinator</h1>
      <p class={styles.lead}>
        The Zigbee coordinator on this board. Home Assistant's ZHA connects to it and owns the
        network: devices, pairing and settings are there.
      </p>
      <MessageLine text={error} tone="error" />

      {!z && (
        <p class={styles.off}>
          Zigbee is not active: no radio runs the Zigbee coordinator.{' '}
          <a href={hrefFor('radios')}>Set a radio to Zigbee on the Radios page</a>
        </p>
      )}

      {z && <Coordinator z={z} shared={shared} onPair={() => setPairing(true)} />}
      <TokenDialog open={pairing} purpose="zha" onClose={() => setPairing(false)} />
    </div>
  );
}

function Coordinator({
  z,
  shared,
  onPair,
}: {
  z: NonNullable<typeof zigbee.value>;
  shared: number | null;
  onPair: () => void;
}) {
  const state = zigbeeState(z);
  const reason = reasonLine(z);
  const client = clientView(z);
  const memory = memoryView(z);
  const zha = zhaAddress(network.value, location.host);
  const login = auth.value;
  return (
    <>
      <section class={styles.state} aria-label={state.title}>
        <h2 class={styles.stateTitle}>
          <Led health={state.health} />
          {state.title}
        </h2>
        <p class={styles.text}>{state.line}</p>
        {reason && <p class={styles.hint}>{reason}</p>}
        <Rows rows={stateFacts(z)} />
      </section>

      {shared !== null && (
        <p class={styles.warn} role="status">
          {`Thread and Zigbee both use channel ${shared}. They share the air, so each slows the other under load: move one of them to another channel. `}
          <a href={hrefFor('radios')}>Radios</a>
        </p>
      )}

      <div class={styles.cards}>
        <Panel title="Connect Home Assistant">
          {zha.path ? (
            <>
              <p class={styles.text}>
                {login?.enabled ? (
                  `ZHA needs a path with a token. ${BUTTON_GIVES_STEPS}`
                ) : (
                  <>
                    If ZHA is not set up yet, add Zigbee Home Automation in Home Assistant, choose{' '}
                    <strong>Ziggurat</strong> as the adapter type and enter this path:
                  </>
                )}
              </p>
              <CopyField label="Path" value={zha.path} />
              <p class={styles.warn}>ZHA already uses this board? {ZHA_DO_NOT_ADD}</p>
            </>
          ) : (
            <p class={styles.warn}>{zha.note ?? 'No address to give yet.'}</p>
          )}
          <p class={styles.hint}>
            One client at a time; a new connection takes over.{' '}
            {login?.enabled
              ? ADDRESS_NEEDS_TOKEN
              : 'No login: anyone on your network can reach it.'}
          </p>
          {login && !login.enabled && zha.path && (
            <p class={styles.hint}>
              Before you turn the login on, give ZHA a path with a token. {BUTTON_GIVES_STEPS}
            </p>
          )}
          {login && (
            <p class={styles.hint}>
              <Button onClick={onPair}>Connect Home Assistant</Button>
            </p>
          )}
        </Panel>

        <section class={styles.card} aria-label="Client">
          <h2 class={styles.cardTitle}>
            Client <Chip tone={client.chip.tone}>{client.chip.text}</Chip>
          </h2>
          <Rows rows={client.rows} />
        </section>

        <Panel title="Network">
          <p class={styles.side}>as ZHA set it</p>
          <Rows rows={networkRows(z)} />
          <p class={styles.hint}>Devices, pairing and the extended PAN ID are in ZHA.</p>
        </Panel>

        <Panel title="Radio traffic">
          <p class={styles.side}>since start</p>
          <Rows rows={trafficRows(z)} />
        </Panel>

        <Panel title="Memory">
          <p class={styles.side}>PSRAM</p>
          <p class={styles.figure}>{memory.current}</p>
          <p class={styles.hint}>{memory.line}</p>
        </Panel>

        <Panel title="Firmware">
          <Row label="Radio" value={z.firmware || '-'} />
        </Panel>
      </div>
    </>
  );
}
