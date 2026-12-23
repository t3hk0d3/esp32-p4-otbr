import { Field } from '../../ui/field';
import { Segmented } from '../../ui/segmented';
import type { VlanDraft } from './logic';
import styles from './network_editor.module.css';
import { edit } from './network_state';

const STATIC_FIELDS = [
  ['cidr', 'Address and prefix length', '192.168.1.10/24'],
  ['gw', 'Gateway (optional)', '192.168.1.1'],
  ['dns', 'DNS server (optional)', '192.168.1.1'],
] as const;

/** Tagging and IPv4 of one network of the draft. */
export function NetworkEditor({ n, disabled }: { n: VlanDraft; disabled: boolean }) {
  const set = (fn: (x: VlanDraft) => void) =>
    edit((d) => {
      const x = d.vlans.find((v) => v.key === n.key);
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
        label="IPv4 address"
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
      <p class={styles.hint}>
        IPv6 addresses come from your router's advertisements; there is nothing to set.
      </p>
    </div>
  );
}
