// A Thread operational dataset as hex TLVs, taken apart. The Network page and the packet capture both read datasets.

import { formatIpv6 } from './ipv6';

const NAME_TLV = 3;
const KEY_TLV = 5;
const MESH_LOCAL_PREFIX_TLV = 7;

export const hexOf = (bytes: readonly number[]) =>
  bytes.map((b) => b.toString(16).padStart(2, '0')).join('');

/** The bytes of each TLV by its type (the last one wins), or null when the text is not hex or a TLV is cut off. */
export function splitDataset(hex: string): Map<number, number[]> | null {
  if (!/^([0-9a-f]{2})*$/i.test(hex)) return null;
  const bytes = (hex.match(/../g) ?? []).map((pair) => Number.parseInt(pair, 16));
  const tlvs = new Map<number, number[]>();
  for (let at = 0; at < bytes.length; ) {
    const length = bytes[at + 1];
    if (length === undefined || at + 2 + length > bytes.length) return null;
    tlvs.set(bytes[at] as number, bytes.slice(at + 2, at + 2 + length));
    at += 2 + length;
  }
  return tlvs;
}

/** A network name's bytes as text; bytes that are not UTF-8 are shown one by one. */
export function networkName(bytes: readonly number[]): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes));
  } catch {
    return String.fromCharCode(...bytes);
  }
}

/** What a decoder needs of a network: its name, key and mesh-local prefix. Null without a usable key. */
export function networkOf(
  hex: string,
): { name: string; key: string; meshLocalPrefix: string | null } | null {
  const tlvs = splitDataset(hex);
  const key = tlvs?.get(KEY_TLV);
  if (!tlvs || key?.length !== 16) return null;
  const prefix = tlvs.get(MESH_LOCAL_PREFIX_TLV);
  const groups = [0, 2, 4, 6].map((i) => ((prefix?.[i] ?? 0) << 8) | (prefix?.[i + 1] ?? 0));
  return {
    name: networkName(tlvs.get(NAME_TLV) ?? []),
    key: hexOf(key),
    meshLocalPrefix: prefix?.length === 8 ? `${formatIpv6([...groups, 0, 0, 0, 0])}/64` : null,
  };
}
