import { describe, expect, it } from 'vitest';
import { CAPTURE_KEYS } from '../../../src/lib/capture_storage';
import type { Store } from '../../../src/lib/nicknames';
import {
  addKey,
  keyFiles,
  type NetworkKey,
  parseThreadKey,
  parseZigbeeKey,
  readRemembered,
  removeKey,
} from '../../../src/pages/capture/keys';

const HEX = '00112233445566778899aabbccddeeff';
const COLONS = '00:11:22:33:44:55:66:77:88:99:aa:bb:cc:dd:ee:ff';
const OTHER = 'ffeeddccbbaa99887766554433221100';
/** Every Zigbee network uses it to hand its own key to a device that joins. */
const JOIN_KEY = '5a6967426565416c6c69616e63653039';
const JOIN_ROW = '"5a:69:67:42:65:65:41:6c:6c:69:61:6e:63:65:30:39","Normal","join key"\n';
const NUMBERS = '0, 17, 34, 51, 68, 85, 102, 119, 136, 153, 170, 187, 204, 221, 238, 255';

function memoryStore(initial?: unknown) {
  const map = new Map<string, string>();
  if (initial !== undefined)
    map.set(CAPTURE_KEYS, typeof initial === 'string' ? initial : JSON.stringify(initial));
  const store: Store = {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
  return { store, stored: () => JSON.parse(map.get(CAPTURE_KEYS) ?? 'null'), map };
}

const denied: Store = {
  getItem: () => {
    throw new Error('denied');
  },
  setItem: () => {
    throw new Error('quota');
  },
  removeItem: () => {
    throw new Error('denied');
  },
};

function added(
  list: NetworkKey[],
  add: Partial<Parameters<typeof addKey>[1]>,
  store: Store = null,
  boardKey: string | null = null,
): NetworkKey[] {
  const r = addKey(
    list,
    { kind: 'thread', text: HEX, name: '', remember: false, ...add },
    boardKey,
    store,
  );
  if (!r.ok) throw new Error(r.problem);
  return r.list;
}

describe('keys', () => {
  describe('parseThreadKey', () => {
    describe('On 32 hex digits, with or without colons, any case, spaces around', () => {
      it.each([HEX, COLONS, HEX.toUpperCase(), `  ${COLONS} \n`])(
        'gives the key for %j',
        (text) => {
          expect(parseThreadKey(text)).toEqual({ ok: true, hex: HEX });
        },
      );
    });
    describe('On the wrong length', () => {
      it('says how many digits there are', () => {
        expect(parseThreadKey(HEX.slice(4))).toEqual({
          ok: false,
          problem: 'This key has 28 hex digits. It needs 32.',
        });
      });
    });
    describe('On other characters', () => {
      it('says that only hex digits are allowed', () => {
        expect(parseThreadKey(HEX.replace('0', 'x'))).toEqual({
          ok: false,
          problem: 'A key has only hex digits: 0 to 9 and a to f.',
        });
      });
    });
    describe('On nothing', () => {
      it.each(['', '   '])('asks for the key for %j', (text) => {
        expect(parseThreadKey(text)).toEqual({ ok: false, problem: 'Enter the network key.' });
      });
    });
  });

  describe('parseZigbeeKey', () => {
    describe('On 32 hex digits', () => {
      it.each([HEX, COLONS])('gives the key for %j', (text) => {
        expect(parseZigbeeKey(text)).toEqual({ ok: true, hex: HEX });
      });
    });
    describe('On 16 numbers from 0 to 255', () => {
      it.each([
        NUMBERS,
        `[${NUMBERS}]`,
        // The block form of a YAML file, in a field that drops the line breaks.
        NUMBERS.split(', ')
          .map((n) => `    - ${n}`)
          .join(''),
      ])('gives the key for %j', (text) => {
        expect(parseZigbeeKey(text)).toEqual({ ok: true, hex: HEX });
      });
    });
    describe('On the wrong count', () => {
      it('says how many numbers there are', () => {
        expect(parseZigbeeKey('[1, 2, 3]')).toEqual({
          ok: false,
          problem: 'This key has 3 numbers. It needs 16.',
        });
      });
    });
    describe('On a number over 255', () => {
      it('names it', () => {
        expect(parseZigbeeKey(NUMBERS.replace('255', '256'))).toEqual({
          ok: false,
          problem: '256 is too large. Each number goes from 0 to 255.',
        });
      });
    });
    describe('On a list with other characters', () => {
      it('says that only numbers are allowed', () => {
        expect(parseZigbeeKey(NUMBERS.replace('17', '1f'))).toEqual({
          ok: false,
          problem: 'A list has only numbers from 0 to 255 and commas.',
        });
      });
    });
    describe('On GENERATE, which Zigbee2MQTT replaces with a key of its own', () => {
      it('says that only hex digits are allowed', () => {
        expect(parseZigbeeKey('GENERATE').ok).toBe(false);
      });
    });
  });

  describe('addKey', () => {
    describe('On a new key', () => {
      it('appends it with its name', () => {
        const list = added([], { name: ' Office ' });
        expect(added(list, { kind: 'zigbee', name: 'Lab' }).map((k) => [k.kind, k.name])).toEqual([
          ['thread', 'Office'],
          ['zigbee', 'Lab'],
        ]);
      });
      it('names it "Thread key" or "Zigbee key" when none was typed', () => {
        expect(added([], {})[0]?.name).toBe('Thread key');
        expect(added([], { kind: 'zigbee' })[0]?.name).toBe('Zigbee key');
      });
    });
    describe('On text that is no key', () => {
      it('gives the reason', () => {
        const add = { kind: 'zigbee', text: '[1]', name: '', remember: false } as const;
        expect(addKey([], add, null, null)).toEqual({
          ok: false,
          problem: 'This key has 1 number. It needs 16.',
        });
      });
    });
    describe('On a key already in the list of its kind', () => {
      it('is refused, but not for the other kind', () => {
        const list = added([], {});
        const again = { kind: 'thread', text: COLONS, name: 'x', remember: false } as const;
        expect(addKey(list, again, null, null)).toEqual({
          ok: false,
          problem: 'This key is already in the list.',
        });
        expect(added(list, { kind: 'zigbee' })).toHaveLength(2);
      });
    });
    describe("On the board's own Thread key", () => {
      it('is refused', () => {
        const add = { kind: 'thread', text: HEX, name: '', remember: false } as const;
        expect(addKey([], add, HEX, null)).toEqual({
          ok: false,
          problem: "This is this board's own key. It is always used.",
        });
      });
    });
    describe('On remember', () => {
      it('stores it in the browser', () => {
        const { store, stored } = memoryStore();
        const list = added([], { name: 'Office', remember: true }, store);
        expect(list[0]?.remembered).toBe(true);
        expect(stored()).toEqual([{ kind: 'thread', name: 'Office', hex: HEX }]);
      });
    });
    describe('On remember off', () => {
      it('stores nothing', () => {
        const { store, map } = memoryStore();
        expect(added([], {}, store)[0]?.remembered).toBe(false);
        expect(map.size).toBe(0);
      });
    });
    describe('On a browser that refuses to store', () => {
      it.each([denied, null])('adds the key as not remembered', (store) => {
        expect(added([], { remember: true }, store)[0]?.remembered).toBe(false);
      });
    });
  });

  describe('removeKey', () => {
    describe('On a remembered key', () => {
      it("deletes it from the browser's storage and keeps the others", () => {
        const { store, stored } = memoryStore();
        let list = added([], { remember: true }, store);
        list = added(list, { text: OTHER, name: 'Two', remember: true }, store);
        list = removeKey(list, list[0]?.id ?? '', store);
        expect(list.map((k) => k.name)).toEqual(['Two']);
        expect(stored()).toEqual([{ kind: 'thread', name: 'Two', hex: OTHER }]);
      });
      it('leaves no storage entry behind for the last one', () => {
        const { store, map } = memoryStore();
        const list = added([], { remember: true }, store);
        expect(removeKey(list, list[0]?.id ?? '', store)).toEqual([]);
        expect(map.size).toBe(0);
      });
    });
    describe('On a storage another tab changed in the meantime', () => {
      it('keeps what the other tab added and does not bring back what it removed', () => {
        const { store, stored, map } = memoryStore();
        let list = added([], { remember: true }, store);
        list = added(list, { text: OTHER, remember: true }, store);
        map.set(CAPTURE_KEYS, JSON.stringify([{ kind: 'zigbee', name: 'New', hex: OTHER }]));
        removeKey(list, list[0]?.id ?? '', store);
        expect(stored()).toEqual([{ kind: 'zigbee', name: 'New', hex: OTHER }]);
      });
    });
    describe('On a storage that throws', () => {
      it('still removes it from the list', () => {
        const list: NetworkKey[] = [
          { id: 'a', kind: 'thread', name: 'A', hex: HEX, remembered: true },
        ];
        expect(removeKey(list, 'a', denied)).toEqual([]);
      });
    });
  });

  describe('readRemembered', () => {
    describe('On remembered keys', () => {
      it('gives them back as remembered', () => {
        const { store } = memoryStore();
        const list = added([], { name: 'Office', remember: true }, store);
        expect(readRemembered(store)).toEqual(list);
      });
    });
    describe('On a storage that is missing or unreadable', () => {
      it.each([
        null,
        denied,
        memoryStore().store,
        memoryStore('{oops').store,
        memoryStore({}).store,
      ])('gives none', (store) => {
        expect(readRemembered(store)).toEqual([]);
      });
    });
    describe('On entries that are no keys', () => {
      it('gives the valid keys only, each once', () => {
        const good = { kind: 'zigbee', name: 'Lab', hex: HEX };
        const { store } = memoryStore([
          null,
          'x',
          { ...good, hex: `${HEX}"\n` },
          { ...good, kind: 'wifi' },
          { ...good, name: 5 },
          good,
          good,
        ]);
        expect(readRemembered(store).map((k) => k.name)).toEqual(['Lab']);
      });
    });
  });

  describe('keyFiles', () => {
    const list = () => {
      let l = added([], { text: OTHER, name: 'My "home"' });
      l = added(l, { kind: 'zigbee', name: 'Lab' });
      return added(l, { kind: 'zigbee', text: OTHER, name: 'Lab 2' });
    };
    describe('On several keys of both kinds', () => {
      it("writes one row per key into the file of its kind, the board's key first", () => {
        expect(keyFiles(HEX, list())).toEqual({
          ieee802154_keys:
            `"${COLONS}","0","Thread hash"\n` +
            '"ff:ee:dd:cc:bb:aa:99:88:77:66:55:44:33:22:11:00","0","Thread hash"\n',
          zigbee_pc_keys:
            `"${COLONS}","Normal","key 1"\n` +
            '"ff:ee:dd:cc:bb:aa:99:88:77:66:55:44:33:22:11:00","Normal","key 2"\n' +
            JOIN_ROW,
        });
      });
      it('does not contain the names', () => {
        const text = Object.values(keyFiles(HEX, list())).join('');
        expect(text).not.toContain('home');
        expect(text).not.toContain('Lab');
      });
    });
    describe("On a key in the list that turned out to be the board's", () => {
      it('writes it once', () => {
        expect(keyFiles(HEX, added([], {})).ieee802154_keys.split('\n')).toHaveLength(2);
      });
    });
    describe('On no keys', () => {
      it('writes only the key that Zigbee networks join with', () => {
        expect(keyFiles(null, [])).toEqual({ ieee802154_keys: '', zigbee_pc_keys: JOIN_ROW });
      });
    });
    describe('On the join key in the list', () => {
      it('writes it once', () => {
        const typed = added([], { kind: 'zigbee', text: JOIN_KEY });
        expect(keyFiles(null, typed).zigbee_pc_keys.split('\n')).toHaveLength(2);
      });
    });
  });
});
