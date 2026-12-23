// Service records and device info as texts (B 4.4, B 4.6): pure. Everything here comes from the mesh and stays
// text: nothing builds markup, and nothing throws on a damaged record.

import type { SrpHost, SrpService, TopologyInfo, TopologyNetwork } from '../../api/types';
import { type Device, parsePrefix, parseV6, underPrefix } from './model';
import { countOf } from './scan_logic';

/* ---- TXT decoding ---- */

/** One TXT entry: `value` is the text when printable UTF-8, else the bytes; both null for a key-only entry. */
export type TxtEntry = { key: string; value: string | number[] | null; bytes: number[] | null };

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** The bytes of a base64 string, or null when it is no valid base64. */
export function b64Bytes(text: unknown): number[] | null {
  if (typeof text !== 'string' || text.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) {
    return null;
  }
  const out: number[] = [];
  for (let i = 0; i < text.length; i += 4) {
    let n = 0;
    let pad = 0;
    for (let j = 0; j < 4; j++) {
      const c = text.charAt(i + j);
      if (c === '=') pad++;
      n = n * 64 + (c === '=' ? 0 : B64.indexOf(c));
    }
    out.push((n >> 16) & 255);
    if (pad < 2) out.push((n >> 8) & 255);
    if (pad < 1) out.push(n & 255);
  }
  return out;
}

/** Bytes as lower-case hex ("7e287c8b8b140ee6"). */
export function hexText(bytes: number[]): string {
  return bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
}

const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** UTF-8 bytes as text, or null when they are no valid UTF-8 or hold a control character. */
export function utf8Text(bytes: number[]): string | null {
  let text: string;
  try {
    text = UTF8.decode(new Uint8Array(bytes));
  } catch {
    return null;
  }
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this rejects
  return /[\u0000-\u001f\u007f]/.test(text) ? null : text;
}

/**
 * The entries of TXT RDATA (length-prefixed "key=value" strings, base64) in order. Strings without a printable key
 * are skipped; a length running past the end ends the list. Empty or invalid base64: [].
 */
export function txtEntries(base64: unknown): TxtEntry[] {
  const raw = b64Bytes(base64) ?? [];
  const out: TxtEntry[] = [];
  let i = 0;
  while (i < raw.length) {
    const len = raw[i] as number;
    if (i + 1 + len > raw.length) break;
    const s = raw.slice(i + 1, i + 1 + len);
    i += 1 + len;
    const eq = s.indexOf(0x3d); // '='
    const key = utf8Text(eq < 0 ? s : s.slice(0, eq));
    if (!key) continue;
    if (eq < 0) {
      out.push({ key, value: null, bytes: null });
      continue;
    }
    const bytes = s.slice(eq + 1);
    const text = utf8Text(bytes);
    out.push({ key, value: text ?? bytes, bytes });
  }
  return out;
}

/** The text of the first entry with `key`; null when it is absent, key-only or binary. */
export function txtText(entries: TxtEntry[], key: string): string | null {
  const e = entries.find((x) => x.key === key);
  return e && typeof e.value === 'string' ? e.value : null;
}

/** The whole number of the first entry with `key` (digits only), else null. */
export function txtInt(entries: TxtEntry[], key: string): number | null {
  const v = txtText(entries, key);
  return v !== null && /^\d+$/.test(v) ? Number.parseInt(v, 10) : null;
}

/* ---- summaries ---- */

export type ServiceView = {
  instance: string;
  type: string;
  port: number | null;
  source: number | null;
  txtTruncated: boolean;
  entries: TxtEntry[];
};

export interface EsphomeSummary {
  kind: 'ESPHome';
  name: string | null;
  version: string | null;
  board: string | null;
  platform: string | null;
  project: string | null;
  projectVersion: string | null;
  encrypted: boolean;
  apiPort: number | null;
  webPort: number | null;
}

export interface MatterSummary {
  kind: 'Matter';
  fabrics: { fabric: string; node: string }[];
  sii: number | null;
  sai: number | null;
  sat: number | null;
  icd: number | null;
  tcp: number | null;
  commissionable: {
    vendorId: number | null;
    productId: number | null;
    deviceType: number | null;
    deviceName: string | null;
  } | null;
}

export interface HomekitSummary {
  kind: 'HomeKit';
  name: string;
  model: string | null;
  category: string | null;
  paired: boolean | null;
}

export interface BorderRouterSummary {
  kind: 'Border router';
  name: string | null;
  vendor: string | null;
  model: string | null;
  threadVersion: string | null;
  ext: string | null;
}

export type Summary = { services: ServiceView[] } & (
  | EsphomeSummary
  | MatterSummary
  | HomekitSummary
  | BorderRouterSummary
  | { kind: null }
);

/** HAP accessory categories: index = `ci` (1 to 36); index 0 is no category. */
export const HAP_CATEGORY: readonly string[] = [
  '',
  'Other',
  'Bridge',
  'Fan',
  'Garage Door Opener',
  'Lightbulb',
  'Door Lock',
  'Outlet',
  'Switch',
  'Thermostat',
  'Sensor',
  'Security System',
  'Door',
  'Window',
  'Window Covering',
  'Programmable Switch',
  'Range Extender',
  'IP Camera',
  'Video Doorbell',
  'Air Purifier',
  'Heater',
  'Air Conditioner',
  'Humidifier',
  'Dehumidifier',
  'Apple TV',
  'HomePod',
  'Speaker',
  'AirPort',
  'Sprinkler',
  'Faucet',
  'Shower Head',
  'Television',
  'Target Controller',
  'Wi-Fi Router',
  'Audio Receiver',
  'TV Set Top Box',
  'TV Streaming Stick',
];

/** The service types a border router advertises on the LAN; their xa entry is its ext address. */
export const BR_TYPES: readonly string[] = ['_meshcop._udp', '_trel._udp'];

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function textOr(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function numberOrNull(v: unknown): number | null {
  return typeof v === 'number' ? v : null;
}

/** The services of a host with their decoded TXT; entries that are no object are skipped. */
function hostServices(host: SrpHost | null | undefined): ServiceView[] {
  const list: unknown[] = isObject(host) && Array.isArray(host.services) ? host.services : [];
  return list.filter(isObject).map((raw) => {
    const s = raw as Partial<SrpService>;
    return {
      instance: textOr(s.instance),
      type: textOr(s.type),
      port: numberOrNull(s.port),
      source: numberOrNull(s.source),
      txtTruncated: s.txt_truncated === true,
      entries: txtEntries(s.txt),
    };
  });
}

function ofType(services: ServiceView[], type: string): ServiceView[] {
  return services.filter((s) => s.type === type);
}

/** The extended address in a meshcop or TREL service's 8-byte xa entry (lower-case hex), or null. */
export function xaOf(service: ServiceView): string | null {
  const e = service.entries.find((x) => x.key === 'xa' && x.bytes !== null && x.bytes.length === 8);
  return e?.bytes ? hexText(e.bytes) : null;
}

function describeEsphome(api: ServiceView, services: ServiceView[]): EsphomeSummary {
  const e = api.entries;
  const web = ofType(services, '_http._tcp')[0];
  return {
    kind: 'ESPHome',
    name: txtText(e, 'friendly_name'),
    version: txtText(e, 'version'),
    board: txtText(e, 'board'),
    platform: txtText(e, 'platform'),
    project: txtText(e, 'project_name'),
    projectVersion: txtText(e, 'project_version'),
    encrypted: txtText(e, 'api_encryption') !== null,
    apiPort: api.port,
    webPort: web ? web.port : null,
  };
}

const MATTER_TIMING = [
  ['sii', 'SII'],
  ['sai', 'SAI'],
  ['sat', 'SAT'],
  ['icd', 'ICD'],
  ['tcp', 'T'],
] as const;

/** Operational instances "<fabric>-<node>" give the fabrics; each timing comes from the first record that has it. */
function describeMatter(operational: ServiceView[], commissionable: ServiceView[]): MatterSummary {
  const out: MatterSummary = {
    kind: 'Matter',
    fabrics: [],
    sii: null,
    sai: null,
    sat: null,
    icd: null,
    tcp: null,
    commissionable: null,
  };
  for (const s of [...operational, ...commissionable]) {
    const m = /^([0-9A-Fa-f]{16})-([0-9A-Fa-f]{16})$/.exec(s.instance);
    if (m && s.type === '_matter._tcp')
      out.fabrics.push({ fabric: m[1] as string, node: m[2] as string });
    for (const [field, key] of MATTER_TIMING) {
      if (out[field] === null) out[field] = txtInt(s.entries, key);
    }
  }
  const first = commissionable[0];
  if (first) {
    const e = first.entries;
    const vp = /^(\d+)(?:\+(\d+))?$/.exec(txtText(e, 'VP') ?? '');
    out.commissionable = {
      vendorId: vp ? Number.parseInt(vp[1] as string, 10) : null,
      productId: vp?.[2] ? Number.parseInt(vp[2], 10) : null,
      deviceType: txtInt(e, 'DT'),
      deviceName: txtText(e, 'DN'),
    };
  }
  return out;
}

function describeHomekit(hap: ServiceView): HomekitSummary {
  const ci = txtInt(hap.entries, 'ci');
  const sf = txtInt(hap.entries, 'sf');
  return {
    kind: 'HomeKit',
    name: hap.instance,
    model: txtText(hap.entries, 'md'),
    category:
      ci !== null && ci >= 1 && ci < HAP_CATEGORY.length ? (HAP_CATEGORY[ci] as string) : null,
    paired: sf === null ? null : (sf & 1) === 0,
  };
}

function describeBorderRouter(br: ServiceView, services: ServiceView[]): BorderRouterSummary {
  const meshcop = ofType(services, '_meshcop._udp')[0] ?? br;
  return {
    kind: 'Border router',
    name: meshcop.type === '_meshcop._udp' ? meshcop.instance : null,
    vendor: txtText(meshcop.entries, 'vn'),
    model: txtText(meshcop.entries, 'mn'),
    threadVersion: txtText(meshcop.entries, 'tv'),
    ext: xaOf(meshcop) ?? xaOf(br),
  };
}

/**
 * A summary of an SRP host from its service records; the first kind found wins: ESPHome, Matter, HomeKit, Border
 * router, else kind null. `services` always lists every service with its TXT entries.
 */
export function describe(host: SrpHost): Summary {
  const services = hostServices(host);
  const esphome = ofType(services, '_esphomelib._tcp')[0];
  const matter = ofType(services, '_matter._tcp');
  const matterc = ofType(services, '_matterc._udp');
  const hap = ofType(services, '_hap._udp')[0];
  const br = services.find((s) => BR_TYPES.includes(s.type));
  if (esphome) return { ...describeEsphome(esphome, services), services };
  if (matter.length || matterc.length) return { ...describeMatter(matter, matterc), services };
  if (hap) return { ...describeHomekit(hap), services };
  if (br) return { ...describeBorderRouter(br, services), services };
  return { kind: null, services };
}

/* ---- device info ---- */

export type StackInfo = { vendor: string; chip: string; sdk: string; version: string | null };

/** A Thread stack version string of a known stack as {vendor, chip, sdk, version}, else null. */
export function stackInfo(text: unknown): StackInfo | null {
  if (typeof text !== 'string') return null;
  let m = /^SL-OPENTHREAD\/([^;_\s]*)[^;]*;\s*([^;]*?)\s*;/.exec(text);
  if (m?.[2]) {
    return { vendor: 'Silicon Labs', chip: m[2], sdk: 'SL-OpenThread', version: m[1] || null };
  }
  m = /^openthread-esp32\/[^;]*;\s*([^;]*?)\s*;/.exec(text);
  if (m?.[1]) return { vendor: 'Espressif', chip: m[1], sdk: 'OpenThread', version: null };
  m = /^OPENTHREAD\/[^;]*;\s*([^;]*?)\s*;/.exec(text);
  if (m?.[1]) return { vendor: 'OpenThread', chip: m[1], sdk: 'OpenThread', version: null };
  return null;
}

/** "Silicon Labs EFR32 · SL-OpenThread 2.4.2.0" of a known stack string ("" when unknown). */
export function stackSummary(text: unknown): string {
  const st = stackInfo(text);
  if (!st) return '';
  const head = `${st.vendor} ${st.chip}`;
  return st.version ? `${head} · ${st.sdk} ${st.version}` : head;
}

/** A trimmed string; "" for anything else. */
export function infoText(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

/** The vendor name without OpenThread's reference-device "RD:" prefix; "" when there is none. */
export function vendorOf(info: TopologyInfo | null | undefined): string {
  return isObject(info) ? infoText(info.vendor_name).replace(/^RD:/, '').trim() : '';
}

/** "<vendor> <model>" when both are known, else null. */
export function infoName(info: TopologyInfo | null | undefined): string | null {
  const vendor = vendorOf(info);
  const model = isObject(info) ? infoText(info.vendor_model) : '';
  return vendor !== '' && model !== '' ? `${vendor} ${model}` : null;
}

/** The URL when it is an http(s) one, else null: anything else is shown as text, never as a link. */
export function appUrl(url: unknown): string | null {
  return typeof url === 'string' && /^https?:\/\/\S+$/i.test(url) ? url : null;
}

/**
 * The dialog's Hardware fact: vendor and model; a lone one followed by the stack summary; else the stack summary;
 * null when nothing is known.
 */
export function hardwareText(info: TopologyInfo | null): string | null {
  const name = infoName(info);
  if (name !== null) return name;
  const stack = isObject(info) ? stackSummary(info.thread_stack_version) : '';
  const lone = [vendorOf(info), isObject(info) ? infoText(info.vendor_model) : ''].filter(
    (x) => x !== '',
  );
  if (lone.length) return stack ? `${lone.join(' ')} · ${stack}` : lone.join(' ');
  return stack || null;
}

/* ---- texts ---- */

/** A duration in ms as "800 ms" or "2.5 s" (one decimal at most). */
export function msText(ms: number): string {
  return ms < 1000 ? `${ms} ms` : `${Math.round(ms / 100) / 10} s`;
}

/** The grey line under a name in the table; without a kind, the device's known stack ("Silicon Labs EFR32"). */
export function kindLine(summary: Summary | null, d: Device | null): string {
  if (!summary || summary.kind === null) {
    const st = d?.info ? stackInfo(d.info.thread_stack_version) : null;
    return st ? `${st.vendor} ${st.chip}` : '';
  }
  const parts: string[] = [];
  if (summary.kind === 'ESPHome') {
    parts.push(summary.version ? `ESPHome ${summary.version}` : 'ESPHome');
    if (summary.board) parts.push(summary.board);
  } else if (summary.kind === 'Matter') {
    parts.push('Matter');
    if (summary.fabrics.length) parts.push(countOf(summary.fabrics.length, 'fabric'));
    else if (summary.commissionable) parts.push('pairing mode');
  } else if (summary.kind === 'HomeKit') {
    parts.push('HomeKit');
    if (summary.category) parts.push(summary.category);
    if (summary.paired !== null) parts.push(summary.paired ? 'paired' : 'not paired');
  } else {
    parts.push('Border router');
    if (summary.vendor) parts.push(summary.vendor);
    if (summary.threadVersion) parts.push(`Thread ${summary.threadVersion}`);
  }
  return parts.join(' · ');
}

/** The dialog's Device fact; "" when there is nothing to say. */
export function deviceText(summary: Summary | null): string {
  if (!summary) return '';
  switch (summary.kind) {
    case 'ESPHome': {
      const platform = summary.platform ? ` (${summary.platform})` : '';
      const on = summary.board ? ` on ${summary.board}${platform}` : '';
      return `ESPHome${summary.version ? ` ${summary.version}` : ''}${on}`;
    }
    case 'Matter':
      if (summary.fabrics.length) {
        return `Matter, paired with ${countOf(summary.fabrics.length, 'controller')}`;
      }
      return summary.commissionable ? 'Matter, in pairing mode' : 'Matter';
    case 'HomeKit': {
      const bits = [`HomeKit${summary.category ? ` ${summary.category}` : ''}`];
      if (summary.model) bits.push(summary.model);
      if (summary.paired !== null) bits.push(summary.paired ? 'paired' : 'not paired');
      return bits.join(', ');
    }
    case 'Border router': {
      const parts = [summary.vendor, summary.model];
      if (summary.threadVersion) parts.push(`Thread ${summary.threadVersion}`);
      return parts.filter((x) => x).join(' · ');
    }
    default:
      return '';
  }
}

/** Matter's retry timing: "800 ms idle, 2 s active, active for 4 s after traffic"; "" when none is known. */
export function timingText(summary: Summary | null): string {
  if (summary?.kind !== 'Matter') return '';
  const parts: string[] = [];
  if (summary.sii !== null) parts.push(`${msText(summary.sii)} idle`);
  if (summary.sai !== null) parts.push(`${msText(summary.sai)} active`);
  if (summary.sat !== null) parts.push(`active for ${msText(summary.sat)} after traffic`);
  return parts.join(', ');
}

/** The first of `addresses` under one of the network's OMR prefixes (the text as given), or null. */
export function omrAddress(
  addresses: string[],
  network: TopologyNetwork | null | undefined,
): string | null {
  const omr = isObject(network) && Array.isArray(network.omr_prefixes) ? network.omr_prefixes : [];
  const prefixes = omr
    .map(parsePrefix)
    .filter((p): p is { g: number[]; len: number } => p !== null);
  for (const a of Array.isArray(addresses) ? addresses : []) {
    const g = parseV6(a);
    if (g !== null && prefixes.some((p) => underPrefix(g, p))) return a;
  }
  return null;
}
