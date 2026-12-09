import { Button } from '../../ui/button';
import { Chip } from '../../ui/chip';
import { Field } from '../../ui/field';
import { MessageLine } from '../../ui/message_line';
import styles from './ethernet_page.module.css';
import { conflict, effectiveHostname, normaliseHostname, validate } from './names_logic';
import { discardNames, editNames, names, partDirty, saveNames } from './names_state';
import { blocked } from './network_state';

function errorOf(field: 'hostname' | 'ha_name' | 'dhcp_name'): string | undefined {
  const form = names.form.value;
  const client = form ? validate(form).errors[field] : undefined;
  return client ?? names.serverErrors.value[field];
}

function canSave(part: 'mdns' | 'host'): boolean {
  const form = names.form.value;
  const api = names.api.value;
  if (!form || !api || blocked.value || names.saving.value) return false;
  const errors = validate(form).errors;
  const bad = part === 'mdns' ? !!(errors.hostname || errors.ha_name) : !!errors.dhcp_name;
  return !bad && (partDirty(part) || (part === 'mdns' && conflict(api)));
}

/** How the board shows up over mDNS: hostname, the name in Home Assistant, and the web UI advert. */
export function MdnsSection() {
  const form = names.form.value;
  const api = names.api.value;
  const line = names.lines.mdns.value;
  const off = blocked.value || names.saving.value;
  if (!form || !api)
    return (
      <div data-testid="nm-message">
        <MessageLine text={line.text} tone={line.tone} />
      </div>
    );
  const renamed = conflict(api);
  const split = api.mode === 'split';
  const following = normaliseHostname(form.hostname).toLowerCase() || api.hostname_default;
  return (
    <div class={styles.form}>
      <p class={styles.text}>
        <Chip tone={renamed ? 'warn' : 'ok'}>{renamed ? 'Renamed' : 'Announced'}</Chip> How the
        board shows up in browsers, discovery apps and Home Assistant.
      </p>
      {renamed && (
        <p class={styles.warn}>
          {`Another device on the network already uses ${effectiveHostname(api)}.local, so the board answers as ${api.hostname_live}.local. Pick a different name, or rename the other device.`}
        </p>
      )}
      <Field
        label="Hostname"
        hint={`Letters, digits and hyphens, up to 63. Leave empty for the default ${api.hostname_default}.${split ? ' In split mode this name resolves on the Thread backbone only. Open this page by its management IP address.' : ''}`}
        error={errorOf('hostname')}
      >
        <input
          type="text"
          size={22}
          value={form.hostname}
          disabled={off}
          onInput={(e) => editNames({ hostname: (e.currentTarget as HTMLInputElement).value })}
        />
      </Field>
      <label class={styles.check}>
        <input
          type="checkbox"
          checked={form.follows}
          disabled={off}
          onChange={(e) => editNames({ follows: (e.currentTarget as HTMLInputElement).checked })}
        />{' '}
        Same as hostname
      </label>
      <Field
        label="Name in Home Assistant"
        hint="Up to 63 bytes. Thread adds a short code to the end, for example #1A2B."
        error={errorOf('ha_name')}
      >
        <input
          type="text"
          size={30}
          value={form.follows ? following : form.ha_name}
          disabled={off || form.follows}
          onInput={(e) => editNames({ ha_name: (e.currentTarget as HTMLInputElement).value })}
        />
      </Field>
      <label class={styles.check}>
        <input
          type="checkbox"
          checked={form.http_advert}
          disabled={off || !api.http_advert_available}
          onChange={(e) =>
            editNames({ http_advert: (e.currentTarget as HTMLInputElement).checked })
          }
        />{' '}
        Advertise the web UI (_http._tcp)
      </label>
      <p class={styles.hint}>
        {api.http_advert_available
          ? 'Lets network browsers and discovery apps find this page.'
          : 'Not available in split mode: the web UI is on the management VLAN, and mDNS runs only on the Thread backbone.'}
      </p>
      <div class={styles.actions}>
        <Button disabled={off || !partDirty('mdns')} onClick={() => discardNames('mdns')}>
          Discard
        </Button>
        <Button
          variant="primary"
          disabled={!canSave('mdns')}
          onClick={() => void saveNames('mdns')}
        >
          Save
        </Button>
      </div>
      <div data-testid="nm-message">
        <MessageLine text={line.text} tone={line.tone} />
      </div>
    </div>
  );
}

/** The DHCP client name the board gives the router. */
export function HostnameSection() {
  const form = names.form.value;
  const api = names.api.value;
  const line = names.lines.host.value;
  const off = blocked.value || names.saving.value;
  if (!form || !api)
    return (
      <div data-testid="hn-message">
        <MessageLine text={line.text} tone={line.tone} />
      </div>
    );
  return (
    <div class={styles.form}>
      <p class={styles.text}>
        The name the board gives your router when it asks for an address (DHCP).
      </p>
      <Field
        label="DHCP client name"
        hint={`Letters, digits and hyphens, up to 32. Leave empty for the default ${api.dhcp_name_default}. The router sees it at the lease renewal the board asks for on Save; it only matters with an automatic (DHCP) address.`}
        error={errorOf('dhcp_name')}
      >
        <input
          type="text"
          size={22}
          value={form.dhcp_name}
          disabled={off}
          onInput={(e) => editNames({ dhcp_name: (e.currentTarget as HTMLInputElement).value })}
        />
      </Field>
      <div class={styles.actions}>
        <Button disabled={off || !partDirty('host')} onClick={() => discardNames('host')}>
          Discard
        </Button>
        <Button
          variant="primary"
          disabled={!canSave('host')}
          onClick={() => void saveNames('host')}
        >
          Save
        </Button>
      </div>
      <div data-testid="hn-message">
        <MessageLine text={line.text} tone={line.tone} />
      </div>
    </div>
  );
}
