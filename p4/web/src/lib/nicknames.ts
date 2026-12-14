// The nicknames a person gave devices on the Topology page, kept in this browser. The Mesh tools page reads them too,
// so the reader lives here, in the entry chunk, and not in either lazy page.

/** The old page's key, so the nicknames carry over. */
export const NAMES_KEY = 'topology:names';

/** The browser storage, or null when there is none. */
export type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** `{ext: nickname}`, only non-empty strings; {} for anything unreadable. Keys are own properties, `__proto__` too. */
export function readNicknames(store: Store): Record<string, string> {
  try {
    const raw = store?.getItem(NAMES_KEY);
    if (typeof raw !== 'string') return {};
    const value: unknown = JSON.parse(raw);
    if (!isObject(value)) return {};
    return Object.fromEntries(
      Object.entries(value).filter((entry): entry is [string, string] => {
        return typeof entry[1] === 'string' && entry[1] !== '';
      }),
    );
  } catch {
    return {};
  }
}
