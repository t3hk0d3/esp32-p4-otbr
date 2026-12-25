import { Field } from '../../ui/field';
import { Segmented } from '../../ui/segmented';
import { type Draft, ipv6Choice, ipv6Hint, type VlanDraft } from './logic';
import styles from './network_editor.module.css';
import { edit } from './network_state';

const STATIC_FIELDS = [
  ['cidr', 'Address and prefix length', '192.168.1.10/24'],
  ['gw', 'Gateway (optional)', '192.168.1.1'],
  ['dns', 'DNS server (optional)', '192.168.1.1'],
] as const;

type Props = { n: VlanDraft; d: Draft; disabled: boolean };

/** Tagging, IPv4 and IPv6 of one network of the draft. */
export function NetworkEditor({ n, d, disabled }: Props) {
  const v6 = ipv6Choice(d, n.key);
  const set = (fn: (x: VlanDraft) => void) =>
    edit((draft) => {
      const x = draft.vlans.find((v) => v.key === n.key);
      if (x) fn(x);
    });
  return (
    <div class={styles.editor}>
      <Segmented
        label="VLAN"
        options={[
          { value: false, text: 'Untagged' },
          { value: true, text: 'Tagged' },
        ]}
        value={n.tagged}
        disabled={disabled}
        onChange={(v) =>
          set((x) => {
            x.tagged = v;
          })
        }
      />
      {n.tagged && (
        <Field label="VLAN ID (1–4094)">
          <input
            type="text"
            inputMode="numeric"
            size={8}
            value={n.vlan}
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
        label="IPv4"
        showLabel
        options={[
          { value: true, text: 'Automatic (DHCP)' },
          { value: false, text: 'Static' },
        ]}
        value={n.dhcp}
        disabled={disabled}
        onChange={(v) =>
          set((x) => {
            x.dhcp = v;
          })
        }
      />
      {!n.dhcp && (
        <div class={styles.fields}>
          {STATIC_FIELDS.map(([key, label, placeholder]) => (
            <Field key={key} label={label}>
              <input
                type="text"
                placeholder={placeholder}
                value={n[key]}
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
      {v6 && (
        <Segmented
          label="IPv6"
          showLabel
          options={v6.options}
          reason={v6.reason}
          value={v6.value}
          disabled={disabled}
          onChange={(v) =>
            set((x) => {
              x.ipv6 = v;
            })
          }
        />
      )}
      {v6?.value === 'static' && (
        <div class={styles.fields}>
          <Field label="IPv6 address">
            <input
              type="text"
              placeholder="fd00:20::5"
              value={n.ipv6addr}
              disabled={disabled}
              onInput={(e) => {
                const v = (e.currentTarget as HTMLInputElement).value;
                set((x) => {
                  x.ipv6addr = v;
                });
              }}
            />
          </Field>
        </div>
      )}
      <p class={styles.hint}>{ipv6Hint(d, n.key)}</p>
    </div>
  );
}
