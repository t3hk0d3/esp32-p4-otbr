import type { DeviceNames } from '../../api/types';
import { hrefFor } from '../../shell/nav';
import { network, status } from '../../state/board';
import { CopyField } from '../../ui/copy_field';
import { Row } from '../../ui/row';
import { haView } from '../overview/logic';
import { haFacts } from './logic';
import styles from './network_page.module.css';

const GUIDE = 'https://github.com/t3hk0d3/esp32-p4-otbr/blob/master/docs/home-assistant.md';

/** What to enter in Home Assistant's OpenThread Border Router integration, and how the board is announced. */
export function HaSection({ names }: { names: DeviceNames | null }) {
  const net = network.value;
  const view = haView({ status: status.value, network: net, names });
  const facts = haFacts(net, names);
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
      <p class={styles.hint}>{view.note}</p>
      <p class={styles.links}>
        <a href={GUIDE}>Home Assistant guide</a>
        <a href={hrefFor('ethernet')}>Names</a>
      </p>
    </>
  );
}
