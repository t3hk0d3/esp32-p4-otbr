// The network keys the packet analyzer gets: what a person typed, what this browser remembers, and Wireshark's files.

import { CAPTURE_KEYS } from '../../lib/capture_storage';
import { hexOf } from '../../lib/dataset';
import type { Store } from '../../lib/nicknames';

export type KeyKind = 'thread' | 'zigbee';
/** `hex` is 32 lowercase digits. `id` holds the key too: it is for comparing, never for showing. */
export type NetworkKey = {
  id: string;
  kind: KeyKind;
  name: string;
  hex: string;
  remembered: boolean;
};
export type ParsedKey = { ok: true; hex: string } | { ok: false; problem: string };
type StoredKey = Pick<NetworkKey, 'kind' | 'name' | 'hex'>;

const HEX_DIGITS = 32;
const KEY_BYTES = 16;
/** "ZigBeeAlliance09", which is public: with it a Zigbee network hands its own key to a device that joins. */
const ZIGBEE_JOIN_KEY = '5a6967426565416c6c69616e63653039';
const DEFAULT_NAMES: Record<KeyKind, string> = { thread: 'Thread key', zigbee: 'Zigbee key' };

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export function parseThreadKey(text: string): ParsedKey {
  const hex = text.replace(/[\s:]/g, '').toLowerCase();
  if (hex === '') return { ok: false, problem: 'Enter the network key.' };
  if (!/^[0-9a-f]+$/.test(hex))
    return { ok: false, problem: 'A key has only hex digits: 0 to 9 and a to f.' };
  if (hex.length !== HEX_DIGITS)
    return {
      ok: false,
      problem: `This key has ${count(hex.length, 'hex digit')}. It needs ${HEX_DIGITS}.`,
    };
  return { ok: true, hex };
}

/** Like a Thread key, or the numbers of a Zigbee2MQTT configuration: `[1, 2, …]`, or lines that start with "-". */
export function parseZigbeeKey(text: string): ParsedKey {
  if (!/[,[\]]|^\s*-/.test(text)) return parseThreadKey(text);
  if (/[^\d\s,[\]-]/.test(text))
    return { ok: false, problem: 'A list has only numbers from 0 to 255 and commas.' };
  const numbers = (text.match(/\d+/g) ?? []).map(Number);
  const tooLarge = numbers.find((n) => n > 255);
  if (tooLarge !== undefined)
    return { ok: false, problem: `${tooLarge} is too large. Each number goes from 0 to 255.` };
  if (numbers.length !== KEY_BYTES)
    return {
      ok: false,
      problem: `This key has ${count(numbers.length, 'number')}. It needs ${KEY_BYTES}.`,
    };
  return { ok: true, hex: hexOf(numbers) };
}

const idOf = (key: { kind: KeyKind; hex: string }) => `${key.kind}:${key.hex}`;

function isStoredKey(value: unknown): value is StoredKey {
  if (value === null || typeof value !== 'object') return false;
  const { kind, name, hex } = value as Record<string, unknown>;
  return (
    (kind === 'thread' || kind === 'zigbee') &&
    typeof name === 'string' &&
    typeof hex === 'string' &&
    /^[0-9a-f]{32}$/.test(hex)
  );
}

function readStored(store: Store): StoredKey[] {
  try {
    const value: unknown = JSON.parse(store?.getItem(CAPTURE_KEYS) ?? '[]');
    if (!Array.isArray(value)) return [];
    const keys = value.filter(isStoredKey);
    return keys.filter((key, i) => keys.findIndex((k) => idOf(k) === idOf(key)) === i);
  } catch {
    return [];
  }
}

/** Whether the browser took it. The storage is read right before, so what another tab changed is kept. */
function changeStored(store: Store, change: (stored: StoredKey[]) => StoredKey[]): boolean {
  if (!store) return false;
  try {
    const next = change(readStored(store));
    if (next.length === 0) store.removeItem(CAPTURE_KEYS);
    else store.setItem(CAPTURE_KEYS, JSON.stringify(next));
    return true;
  } catch {
    return false;
  }
}

export function addKey(
  list: NetworkKey[],
  add: { kind: KeyKind; text: string; name: string; remember: boolean },
  boardKey: string | null,
  store: Store,
): { ok: true; list: NetworkKey[] } | { ok: false; problem: string } {
  const parsed = add.kind === 'thread' ? parseThreadKey(add.text) : parseZigbeeKey(add.text);
  if (!parsed.ok) return parsed;
  const { hex } = parsed;
  const id = idOf({ kind: add.kind, hex });
  if (add.kind === 'thread' && hex === boardKey)
    return { ok: false, problem: "This is this board's own key. It is always used." };
  if (list.some((key) => key.id === id))
    return { ok: false, problem: 'This key is already in the list.' };
  const key: StoredKey = {
    kind: add.kind,
    name: add.name.trim() || DEFAULT_NAMES[add.kind],
    hex,
  };
  const remembered =
    add.remember && changeStored(store, (stored) => [...stored.filter((k) => idOf(k) !== id), key]);
  return { ok: true, list: [...list, { id, ...key, remembered }] };
}

export function removeKey(list: NetworkKey[], id: string, store: Store): NetworkKey[] {
  if (list.some((key) => key.id === id && key.remembered))
    changeStored(store, (stored) => stored.filter((key) => idOf(key) !== id));
  return list.filter((key) => key.id !== id);
}

export function readRemembered(store: Store): NetworkKey[] {
  return readStored(store).map(({ kind, name, hex }) => ({
    id: idOf({ kind, hex }),
    kind,
    name: name.trim() || DEFAULT_NAMES[kind],
    hex,
    remembered: true,
  }));
}

const withColons = (hex: string) => (hex.match(/../g) ?? []).join(':');

/**
 * Wireshark's two key tables, with the key that Zigbee networks join with. They hold no name a person typed: only
 * checked hex and our own words get in.
 */
export function keyFiles(
  boardKey: string | null,
  list: NetworkKey[],
): Record<'ieee802154_keys' | 'zigbee_pc_keys', string> {
  const of = (kind: KeyKind) => list.filter((key) => key.kind === kind).map((key) => key.hex);
  const thread = [...new Set([...(boardKey ? [boardKey] : []), ...of('thread')])];
  const zigbee = of('zigbee').filter((hex) => hex !== ZIGBEE_JOIN_KEY);
  return {
    ieee802154_keys: thread.map((hex) => `"${withColons(hex)}","0","Thread hash"\n`).join(''),
    zigbee_pc_keys: [
      ...zigbee.map((hex, i) => `"${withColons(hex)}","Normal","key ${i + 1}"\n`),
      `"${withColons(ZIGBEE_JOIN_KEY)}","Normal","join key"\n`,
    ].join(''),
  };
}
