import { network, status } from '../../state/board';
import { operation } from '../../state/operation';
import { usePagePoller } from '../../state/use_page_poller';
import { Button } from '../../ui/button';
import { MessageLine } from '../../ui/message_line';
import { type PageSection, PageSections } from '../../ui/page_sections';
import styles from './ethernet_page.module.css';
import { InterfaceCard } from './interface_card';
import { changes, ifaceIds, validate } from './logic';
import { HostnameSection, MdnsSection } from './names_section';
import { loadNames, names } from './names_state';
import { discard, eth, openReview } from './network_state';
import { ReviewCard } from './review_card';
import { SetupSection } from './setup_section';
import { ifaceRow } from './time_logic';
import { TimeSection } from './time_section';
import { loadTime, time } from './time_state';
import { TrelCard } from './trel_card';

const POLL_MS = 10000;

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** The setup, the interfaces, TREL and the review: what the board's Ethernet runs and what Apply changes. */
export function SetupAndInterfaces({
  timeServers,
}: {
  timeServers?: { iface: string; text: string } | null;
}) {
  const n = network.value;
  const d = eth.draft.value;
  const cur = eth.cur.value;
  const busy = operation.value !== null || eth.trelSending.value;
  const v = d ? validate(d) : null;
  const rows = d && cur ? changes(cur, d) : [];
  const showBar = !!v && (rows.length > 0 || v.count > 0) && !eth.review.value;
  const line = eth.netMsg.value;
  return (
    <div class={styles.stack}>
      {!!n?.fallback && (
        <p class={styles.warn}>
          {`The stored settings could not be applied (${n.error || 'unknown reason'}); the defaults are running.`}
        </p>
      )}
      <SetupSection disabled={busy} />
      {d &&
        v &&
        ifaceIds(d.mode).map((id) => (
          <InterfaceCard
            key={id}
            id={id}
            net={n}
            errors={v.ifaces[id]}
            disabled={busy}
            timeServers={timeServers?.iface === id ? timeServers.text : null}
          />
        ))}
      <p class={styles.hint}>
        {`Frames dropped for an unknown VLAN since boot: ${typeof n?.vlan_rx_dropped === 'number' ? n.vlan_rx_dropped : '-'}`}
      </p>
      {v && v.global.length > 0 && (
        <div class={styles.errors} role="alert" data-testid="global-errors">
          {v.global.map((e) => (
            <p key={e}>{e}</p>
          ))}
        </div>
      )}
      {showBar && v && (
        <div class={styles.bar} data-testid="action-bar">
          <span>
            {v.count > 0
              ? `Fix ${plural(v.count, 'problem', 'problems')} before you review the changes.`
              : `${plural(rows.length, 'change', 'changes')} not applied yet.`}
          </span>
          <Button disabled={busy} onClick={discard}>
            Discard changes
          </Button>
          <Button
            variant="primary"
            disabled={busy || v.count > 0 || rows.length === 0}
            onClick={openReview}
          >
            Review changes
          </Button>
        </div>
      )}
      <ReviewCard />
      <div data-testid="net-message">
        <MessageLine text={line.text} tone={line.tone} />
      </div>
    </div>
  );
}

/**
 * Ethernet: how the board connects (one port, or management and Thread on separate VLANs), TREL, and the names and
 * time it uses on the network. Network and status come from the board store; names and time are read every 10 s.
 * Nothing waits on Thread.
 */
export function EthernetPage() {
  usePagePoller(loadNames, POLL_MS);
  usePagePoller(loadTime, POLL_MS);
  const hasTrel = !!status.value?.trel;
  const row = ifaceRow(time.st.value);
  const sections: PageSection[] = [
    {
      id: 'setup',
      title: 'Setup and interfaces',
      content: <SetupAndInterfaces timeServers={row} />,
    },
    ...(hasTrel
      ? [
          {
            id: 'trel',
            title: 'Thread over Ethernet',
            content: <TrelCard />,
            attention: !!eth.trelMsg.value.text,
          },
        ]
      : []),
    {
      id: 'mdns',
      title: 'mDNS',
      content: <MdnsSection />,
      attention: !!names.lines.mdns.value.text,
    },
    {
      id: 'hostname',
      title: 'Hostname',
      content: <HostnameSection />,
      attention: !!names.lines.host.value.text,
    },
    { id: 'time', title: 'Time', content: <TimeSection />, attention: !!time.line.value.text },
  ];
  return (
    <div class={styles.page}>
      <h1 class={styles.title}>Ethernet</h1>
      <p class={styles.lead}>
        How the board connects to your network: one port for everything, or management and Thread
        traffic on separate VLANs of the same cable. And the names it uses on the network (mDNS and
        hostname).
      </p>
      <PageSections sections={sections} />
    </div>
  );
}
