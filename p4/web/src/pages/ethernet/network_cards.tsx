import type { DeviceNetwork, NetworkInterface } from '../../api/types';
import { Button } from '../../ui/button';
import { Chip } from '../../ui/chip';
import { Row } from '../../ui/row';
import {
  carriesText,
  configuredText,
  type Draft,
  dnsServersText,
  ipv4Fact,
  ipv6Fact,
  liveInterface,
  networksHead,
  networkTitle,
  notInUseText,
  timeServersOn,
  type VlanDraft,
} from './logic';
import styles from './network_cards.module.css';
import { NetworkEditor } from './network_editor';
import { addNetwork, eth, removeNetwork, toggleEditing } from './network_state';

const ADD_REASON_ID = 'add-network-reason';

/** The errors of one network, rebuilt only when their text changes (announced once). */
function Errors({ list }: { list: string[] }) {
  if (list.length === 0) return null;
  return (
    <div key={list.join('\n')} class={styles.errors} role="alert">
      {list.map((e) => (
        <p key={e}>{e}</p>
      ))}
    </div>
  );
}

/** The lines of the "IPv6" row: an address each, the mode, the note. */
function ipv6Lines(live: NetworkInterface | null, running: VlanDraft): string[] {
  const { addresses, mode, note } = ipv6Fact(live, running);
  return [...addresses, mode, note].filter(Boolean);
}

type CardProps = {
  n: VlanDraft;
  d: Draft;
  cur: Draft | null;
  net: DeviceNetwork | null;
  removable: boolean;
  errors: string[];
  disabled: boolean;
  timeServers: { iface: string; text: string } | null;
};

/** One network of the draft: its tag, link, live addresses (or what it will be), what it carries, its editor. */
function NetworkCard({ n, d, cur, net, removable, errors, disabled, timeServers }: CardProps) {
  const running = cur?.vlans.find((c) => c.key === n.key);
  const live = liveInterface(net, running);
  const editing = !!eth.editing.value[n.key];
  const titleId = `network-${n.key}-title`;
  const configured = running ? configuredText(running) : '';
  const servers = timeServersOn(live, timeServers);
  const dns = running?.roles.includes('thread-backbone') ? dnsServersText(net) : null;
  return (
    <section class={styles.card} aria-labelledby={titleId}>
      <div class={styles.head}>
        <h3 id={titleId} class={styles.title}>
          {networkTitle(n, cur)}
        </h3>
        {running ? (
          live?.link ? (
            <Chip tone="ok">Link up</Chip>
          ) : (
            <Chip tone="bad">Link down</Chip>
          )
        ) : (
          <Chip tone="plain">Not in use yet</Chip>
        )}
        <span class={styles.grow} />
        <Button
          aria-expanded={editing ? 'true' : 'false'}
          disabled={disabled}
          onClick={() => toggleEditing(n.key)}
        >
          {editing ? 'Done' : 'Edit'}
        </Button>
        {removable && (
          <Button disabled={disabled} onClick={() => removeNetwork(n.key)}>
            Remove
          </Button>
        )}
      </div>
      {running ? (
        <div>
          <Row label="IPv4" value={ipv4Fact(live, running)} />
          {configured && <Row label="Configured" value={configured} />}
          {servers && <Row label="Time server" value={`${servers} DHCP`} />}
          <Row label="IPv6" value={ipv6Lines(live, running)} />
          {dns && <Row label="DNS servers" value={dns} />}
        </div>
      ) : (
        <p class={styles.text}>{notInUseText(n)}</p>
      )}
      <p class={styles.carries}>{carriesText(d, n.key)}</p>
      {editing && <NetworkEditor n={n} d={d} disabled={disabled} />}
      <Errors list={errors} />
    </section>
  );
}

type Props = {
  net: DeviceNetwork | null;
  /** Problems per network, in draft order. */
  errors: string[][];
  disabled: boolean;
  /** The DHCP-named time servers and the interface whose lease named them. */
  timeServers: { iface: string; text: string } | null;
};

/** The count, Add network, and one card per network of the draft. */
export function NetworkCards({ net, errors, disabled, timeServers }: Props) {
  const d = eth.draft.value;
  const cur = eth.cur.value;
  if (!d) return null;
  const head = networksHead(d);
  return (
    <div class={styles.cards}>
      <div class={styles.bar}>
        <span class={styles.muted}>{head.count}</span>
        <span class={styles.grow} />
        {head.reason && (
          <span id={ADD_REASON_ID} class={styles.muted}>
            {head.reason}
          </span>
        )}
        <Button
          disabled={disabled || !head.canAdd}
          aria-describedby={head.reason ? ADD_REASON_ID : undefined}
          onClick={addNetwork}
        >
          Add network
        </Button>
      </div>
      <div class={styles.grid}>
        {d.vlans.map((n, i) => (
          <NetworkCard
            key={n.key}
            n={n}
            d={d}
            cur={cur}
            net={net}
            removable={i > 0}
            errors={errors[i] ?? []}
            disabled={disabled}
            timeServers={timeServers}
          />
        ))}
      </div>
    </div>
  );
}
