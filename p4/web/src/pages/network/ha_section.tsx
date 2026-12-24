import { useState } from 'preact/hooks';
import type { DeviceNames } from '../../api/types';
import { haView } from '../../lib/ha_addresses';
import { ADDRESS_NEEDS_TOKEN } from '../../lib/words';
import { hrefFor } from '../../shell/nav';
import { auth } from '../../state/auth';
import { network, status } from '../../state/board';
import { Button } from '../../ui/button';
import { CopyField } from '../../ui/copy_field';
import { Row } from '../../ui/row';
import { TokenDialog } from '../../ui/token_dialog';
import { haFacts } from './logic';
import styles from './network_page.module.css';

const GUIDE = 'https://github.com/t3hk0d3/esp32-p4-otbr/blob/master/docs/home-assistant.md';

/** What to enter in Home Assistant's OpenThread Border Router integration, and how the board is announced. */
export function HaSection({ names }: { names: DeviceNames | null }) {
  const net = network.value;
  const view = haView({ status: status.value, network: net, names });
  const facts = haFacts(net, names);
  const login = auth.value;
  const [pairing, setPairing] = useState(false);
  return (
    <>
      <div class={styles.facts}>
        {view.url ? (
          <CopyField label="URL to enter" value={view.url} />
        ) : (
          <Row label="URL to enter" value="-" />
        )}
        <Row label="mDNS name" value={facts.mdns} />
        <Row label="Shown in Home Assistant as" value={view.shownAs ?? '-'} />
        <Row label="Announced on" value={facts.iface} />
      </div>
      <p class={styles.hint}>
        {login?.enabled && view.url && `${ADDRESS_NEEDS_TOKEN} `}
        {view.note}
      </p>
      {login && (
        <p class={styles.links}>
          <Button onClick={() => setPairing(true)}>Connect Home Assistant</Button>
        </p>
      )}
      <TokenDialog open={pairing} purpose="thread" onClose={() => setPairing(false)} />
      <p class={styles.links}>
        <a href={GUIDE}>Home Assistant guide</a>
        <a href={hrefFor('ethernet')}>Names</a>
      </p>
    </>
  );
}
