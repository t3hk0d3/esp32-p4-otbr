import type { DeviceNetwork } from '../../api/types';
import { Button } from '../../ui/button';
import { Chip } from '../../ui/chip';
import { Field } from '../../ui/field';
import { Row } from '../../ui/row';
import { Segmented } from '../../ui/segmented';
import styles from './ethernet_page.module.css';
import { API_NAMES, IFACE_NAMES, type IfaceId, ifaceIds, ipText, vlanText } from './logic';
import { edit, eth, toggleEditing } from './network_state';

const ROLES: Record<IfaceId, string> = {
  single:
    'Carries everything: web UI, device API, Thread backbone and the REST API for Home Assistant.',
  mgmt: 'Web UI and device API. Never announced over mDNS, and nothing is forwarded to or from it.',
  thread_bb: 'Thread backbone, REST API for Home Assistant, and mDNS.',
};

/** The errors of one interface, rebuilt only when their text changes (announced once). */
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

type Props = {
  id: IfaceId;
  net: DeviceNetwork | null;
  errors: string[];
  disabled: boolean;
  /** "10.0.10.1, 10.0.10.2" when this interface's DHCP lease names the time servers. */
  timeServers?: string | null;
};

/** One interface of the draft's mode: VLAN and Link chips, its live facts or a summary, and its editor. */
export function InterfaceCard({ id, net, errors, disabled, timeServers }: Props) {
  const d = eth.draft.value;
  const cur = eth.cur.value;
  if (!d) return null;
  const i = d[id];
  const inUse = !!cur && ifaceIds(cur.mode).includes(id);
  const editing = !!eth.editing.value[id];
  const live = net?.interfaces?.find((x) => x.name === API_NAMES[id]);
  const running = cur?.[id];
  const titleId = `if-${id}-title`;
  const set = (fn: (x: typeof i) => void) =>
    edit((draft) => {
      fn(draft[id]);
    });

  let configured = '';
  if (running && !running.dhcp) {
    const parts = [
      running.gw && `gateway ${running.gw}`,
      running.dns && `DNS ${running.dns}`,
    ].filter(Boolean);
    configured = parts.length ? parts.join(', ') : 'no gateway or DNS server';
  }

  return (
    <section class={styles.card} aria-labelledby={titleId}>
      <div class={styles.cardHead}>
        <h2 id={titleId} class={styles.cardTitle}>
          {IFACE_NAMES[id]}
        </h2>
        <Chip tone="plain">{vlanText(i)}</Chip>
        {inUse ? (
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
          onClick={() => toggleEditing(id)}
        >
          {editing ? 'Done' : 'Edit'}
        </Button>
      </div>
      <p class={styles.hint}>{ROLES[id]}</p>

      {!editing && inUse && (
        <div>
          <Row
            label="IPv4"
            value={`${live?.ipv4 || 'none yet'} ${running?.dhcp ? 'from DHCP' : 'static'}`}
          />
          {configured && <Row label="Configured" value={configured} />}
          {timeServers && <Row label="Time server" value={`${timeServers} DHCP`} />}
          <div class={styles.v6}>
            <span class={styles.muted}>IPv6</span>
            <span class={styles.v6list}>
              {live?.ipv6?.length ? live.ipv6.map((a) => <span key={a}>{a}</span>) : 'none'}
            </span>
          </div>
        </div>
      )}
      {!editing && !inUse && (
        <p
          class={styles.text}
        >{`Not in use yet. After you apply: ${vlanText(i)}, IPv4 ${ipText(i)}.`}</p>
      )}

      {editing && (
        <div class={styles.editor}>
          <Segmented
            label="VLAN"
            options={[
              { value: false, text: 'Untagged' },
              { value: true, text: 'Tagged' },
            ]}
            value={i.tagged}
            disabled={disabled}
            onChange={(v) =>
              set((x) => {
                x.tagged = v;
              })
            }
          />
          {i.tagged && (
            <Field label="VLAN ID (1–4094)">
              <input
                type="text"
                inputMode="numeric"
                size={8}
                value={i.vlan}
                disabled={disabled}
                onInput={(e) => {
                  const v = (e.currentTarget as HTMLInputElement).value;
                  set((x) => {
                    x.vlan = v;
                  });
                }}
              />
            </Field>
          )}
          <Segmented
            label="IPv4 address"
            options={[
              { value: true, text: 'Automatic (DHCP)' },
              { value: false, text: 'Static' },
            ]}
            value={i.dhcp}
            disabled={disabled}
            onChange={(v) =>
              set((x) => {
                x.dhcp = v;
              })
            }
          />
          {!i.dhcp && (
            <div class={styles.fields}>
              {(
                [
                  ['cidr', 'Address and prefix length', '192.168.1.10/24'],
                  ['gw', 'Gateway (optional)', '192.168.1.1'],
                  ['dns', 'DNS server (optional)', '192.168.1.1'],
                ] as const
              ).map(([key, label, placeholder]) => (
                <Field key={key} label={label}>
                  <input
                    type="text"
                    placeholder={placeholder}
                    value={i[key]}
                    disabled={disabled}
                    onInput={(e) => {
                      const v = (e.currentTarget as HTMLInputElement).value;
                      set((x) => {
                        x[key] = v;
                      });
                    }}
                  />
                </Field>
              ))}
            </div>
          )}
          <p class={styles.hint}>
            IPv6 addresses come from your router's advertisements; there is nothing to set.
          </p>
        </div>
      )}
      <Errors list={errors} />
    </section>
  );
}
