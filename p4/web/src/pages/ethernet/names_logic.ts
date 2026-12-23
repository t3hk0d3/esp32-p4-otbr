// The mDNS and DHCP names: ported from NamesLogic (static/names.js) with today's texts.

import type { DeviceNames } from '../../api/types';

const NAME_MAX = 63;
/** esp_netif refuses longer DHCP client names. */
const DHCP_NAME_MAX = 32;

export type NamesForm = {
  hostname: string;
  follows: boolean;
  ha_name: string;
  http_advert: boolean;
  dhcp_name: string;
};
export type Part = 'mdns' | 'host';
export type NameField = 'hostname' | 'ha_name' | 'dhcp_name';

/** The form fields of each section of the page. */
export const PARTS: Record<Part, (keyof NamesForm)[]> = {
  mdns: ['hostname', 'follows', 'ha_name', 'http_advert'],
  host: ['dhcp_name'],
};

/**
 * The hostname field's hint; with two networks it says where the name resolves, that the IP address must be used
 * elsewhere, and whether the name opens this page on the Thread backbone network (`http_advert_available`: it carries
 * Admin).
 */
export function hostnameHint(
  api: Pick<DeviceNames, 'hostname_default' | 'mode' | 'http_advert_available'>,
): string {
  const base = `Letters, digits and hyphens, up to 63. Leave empty for the default ${api.hostname_default}.`;
  if (api.mode !== 'split') return base;
  const where = `${base} With two networks this name resolves on a network with Thread backbone or Thread management; on any other network open this page by its IP address.`;
  return api.http_advert_available
    ? `${where} The Thread backbone network carries Admin, so the name opens this page there.`
    : where;
}

/** The hint under the web UI advert switch. */
export function advertHint(api: Pick<DeviceNames, 'http_advert_available'>): string {
  return api.http_advert_available
    ? 'Lets network browsers and discovery apps find this page.'
    : 'Not available: the web UI is advertised only when the network with the Thread backbone also carries Admin.';
}

/** The name without a pasted ".local" (or ".local."), case kept: the board stores it in lower case. */
export function normaliseHostname(text: string): string {
  return String(text)
    .trim()
    .replace(/\.local\.?$/i, '');
}

export function utf8Bytes(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff) {
      n += 4; // a surrogate pair is one 4-byte character
      i++;
    } else n += 3;
  }
  return n;
}

/** The board's rules: an empty name, or a DNS label of at most `max`. Null when valid. */
function labelError(name: string, max: number): string | null {
  if (name === '') return null;
  if (name.length > max) return `Longer than ${max} characters.`;
  if (!/^[A-Za-z0-9-]+$/.test(name)) return 'Only letters, digits and hyphens are allowed.';
  if (name.startsWith('-') || name.endsWith('-')) return 'Must not start or end with a hyphen.';
  return null;
}

function haNameError(name: string): string | null {
  if (name === '') return 'Enter a name, or tick Same as hostname.';
  if (utf8Bytes(name) > NAME_MAX)
    return 'Longer than 63 bytes (letters outside English take 2 to 4 bytes each).';
  if (name.startsWith(' ') || name.endsWith(' ')) return 'Must not start or end with a space.';
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what the board refuses
  if (/[\u0000-\u001f\u007f]/.test(name)) return 'Must not contain control characters.';
  return null;
}

export function fromApi(body: DeviceNames): NamesForm {
  return {
    hostname: body.hostname,
    follows: !!body.ha_name_follows_hostname,
    ha_name: body.ha_name,
    http_advert: !!body.http_advert,
    dhcp_name: body.dhcp_name,
  };
}

export function validate(form: NamesForm): {
  count: number;
  errors: Partial<Record<NameField, string>>;
} {
  const errors: Partial<Record<NameField, string>> = {};
  const host = labelError(normaliseHostname(form.hostname), NAME_MAX);
  const dhcp = labelError(form.dhcp_name.trim(), DHCP_NAME_MAX);
  const ha = form.follows ? null : haNameError(form.ha_name);
  if (host) errors.hostname = host;
  if (ha) errors.ha_name = ha;
  if (dhcp) errors.dhcp_name = dhcp;
  return { count: Object.keys(errors).length, errors };
}

/** Does `b` differ from `a`: in the fields of `part`, or in any field without one. */
export function dirty(a: NamesForm, b: NamesForm, part?: Part): boolean {
  const fields = part ? PARTS[part] : [...PARTS.mdns, ...PARTS.host];
  return fields.some((f) => a[f] !== b[f]);
}

/** `saved` with the fields of `part` taken from `form`: what saving that one section sends. */
export function merge(saved: NamesForm, form: NamesForm, part: Part): NamesForm {
  const out = { ...saved };
  for (const f of PARTS[part]) (out as Record<string, unknown>)[f] = form[f];
  return out;
}

export function toBody(form: NamesForm): Record<string, unknown> {
  return {
    hostname: normaliseHostname(form.hostname),
    ha_name_follows_hostname: form.follows,
    ha_name: form.ha_name,
    http_advert: form.http_advert,
    dhcp_name: form.dhcp_name.trim(),
  };
}

/** The hostname the board means to use: the set one, or the default. */
export function effectiveHostname(body: DeviceNames): string {
  return body.hostname || body.hostname_default;
}

/** The mDNS library renamed the board after a conflict. */
export function conflict(body: DeviceNames): boolean {
  return body.hostname_live !== effectiveHostname(body);
}

type Loc = { protocol: string; hostname: string; port: string; pathname: string; search: string };

/** The same page on the new live name when this page was opened by the old live name; null otherwise. */
export function redirectTarget(loc: Loc, before: DeviceNames, after: DeviceNames): string | null {
  const host = String(loc.hostname || '').toLowerCase();
  if (host !== `${before.hostname_live}.local` || after.hostname_live === before.hostname_live)
    return null;
  return `${loc.protocol}//${after.hostname_live}.local${loc.port ? `:${loc.port}` : ''}${loc.pathname}${loc.search || ''}`;
}
