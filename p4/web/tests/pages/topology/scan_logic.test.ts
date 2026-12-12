import { describe, expect, it } from 'vitest';
import type { DeviceTopology, TopologyResult } from '../../../src/api/types';
import {
  agoText,
  clockText,
  conflictText,
  countOf,
  elapsedText,
  failedText,
  follow,
  INTERRUPTED_TEXT,
  isResult,
  LAST_KEY,
  lastLine,
  loadNames,
  NAMES_KEY,
  pickLast,
  pillView,
  probeStorage,
  progressView,
  type Store,
  type Stored,
  savedResult,
  saveName,
  saveResult,
} from '../../../src/pages/topology/scan_logic';
import { R } from './fixtures';

const MIN = 60_000;
const NOW = new Date(2026, 11, 12, 10, 19).getTime();
const AT_9_41 = new Date(2026, 11, 12, 9, 41).getTime();

/** A storage backed by a Map, with the keys it holds. */
function memoryStore(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  const store: Store = {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, String(v));
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
  return { store, map };
}

/** A storage whose every call throws, as a browser with storage turned off or full. */
const throwing: Store = {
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

function withLast(raw: string): Store {
  return memoryStore({ [LAST_KEY]: raw }).store;
}

const SMALL: TopologyResult = {
  network: {},
  routers: [{ router_id: 1, rloc16: 0x0400, responded: true, children: [{ rloc16: 0x0401 }] }],
};

describe('scan_logic', () => {
  describe('probeStorage', () => {
    describe('On a working storage', () => {
      it('is true and leaves no probe key behind', () => {
        const { store, map } = memoryStore();
        expect(probeStorage(store)).toBe(true);
        expect([...map.keys()]).toEqual([]);
      });
    });
    describe('On a storage that throws, and on null', () => {
      it('is false', () => {
        expect(probeStorage(throwing)).toBe(false);
        expect(probeStorage(null)).toBe(false);
      });
    });
  });

  describe('isResult', () => {
    describe('On an object whose routers is an array (also an empty one)', () => {
      it('is true', () => {
        expect(isResult(R)).toBe(true);
        expect(isResult({ routers: [] })).toBe(true);
      });
    });
    describe('On null, an array, a string, an object without routers, and routers that is no array', () => {
      it('is false', () => {
        for (const v of [null, [], 'x', { network: {} }, { routers: {} }])
          expect(isResult(v)).toBe(false);
      });
    });
  });

  describe('savedResult', () => {
    describe('On a result saved by saveResult', () => {
      it('gives it back with its time; the stored key is "saved_at"', () => {
        const { store, map } = memoryStore();
        saveResult(store, R, 1234);
        expect(savedResult(store)).toEqual({ savedAt: 1234, result: R });
        expect(JSON.parse(map.get('topology:last') as string).saved_at).toBe(1234);
      });
    });
    describe(
      'On an empty storage, text that is no JSON, {}, [], null, 42, a result that is no object, a saved_at that is ' +
        'no number, the key spelled savedAt, a bare result, a throwing storage, and null',
      () => {
        it('is null', () => {
          const raws = [
            'not json',
            '{}',
            '[]',
            'null',
            '42',
            JSON.stringify({ saved_at: 1, result: 'x' }),
            JSON.stringify({ saved_at: '1', result: R }),
            JSON.stringify({ savedAt: 1, result: R }),
            JSON.stringify(R),
          ];
          expect(savedResult(memoryStore().store)).toBeNull();
          for (const raw of raws) expect(savedResult(withLast(raw))).toBeNull();
          expect(savedResult(throwing)).toBeNull();
          expect(savedResult(null)).toBeNull();
        });
      },
    );
  });

  describe('saveResult', () => {
    describe('On a working storage', () => {
      it('is true', () => {
        expect(saveResult(memoryStore().store, R, 1)).toBe(true);
      });
    });
    describe('On a storage that throws (quota), and on null', () => {
      it('is false', () => {
        expect(saveResult(throwing, R, 1)).toBe(false);
        expect(saveResult(null, R, 1)).toBe(false);
      });
    });
  });

  describe('loadNames', () => {
    describe('On a stored nickname', () => {
      it('gives {ext: nickname}', () => {
        const store = memoryStore({
          [NAMES_KEY]: JSON.stringify({ d61a7c03f4e2b918: 'Hall light' }),
        }).store;
        expect(loadNames(store)).toEqual({ d61a7c03f4e2b918: 'Hall light' });
      });
    });
    describe('On empty values and values that are no strings', () => {
      it('leaves them out', () => {
        const raw = JSON.stringify({ a: '', b: 5, c: null, d: ['x'], e: 'Lamp' });
        expect(loadNames(memoryStore({ [NAMES_KEY]: raw }).store)).toEqual({ e: 'Lamp' });
      });
    });
    describe('On an empty storage, garbage, a JSON array, a throwing storage', () => {
      it('is {}', () => {
        expect(loadNames(memoryStore().store)).toEqual({});
        expect(loadNames(memoryStore({ [NAMES_KEY]: '{oops' }).store)).toEqual({});
        expect(loadNames(memoryStore({ [NAMES_KEY]: '["a"]' }).store)).toEqual({});
        expect(loadNames(throwing)).toEqual({});
      });
    });
  });

  describe('saveName', () => {
    describe('On " Hall light "', () => {
      it('stores "Hall light" under the ext address and is true', () => {
        const { store } = memoryStore();
        expect(saveName(store, 'aa', ' Hall light ')).toBe(true);
        expect(loadNames(store)).toEqual({ aa: 'Hall light' });
      });
    });
    describe('On an empty name', () => {
      it('removes that nickname only', () => {
        const { store } = memoryStore({ [NAMES_KEY]: JSON.stringify({ aa: 'A', bb: 'B' }) });
        saveName(store, 'aa', '  ');
        expect(loadNames(store)).toEqual({ bb: 'B' });
      });
    });
    describe('On the last nickname removed', () => {
      it('removes the whole key', () => {
        const { store, map } = memoryStore({ [NAMES_KEY]: JSON.stringify({ aa: 'A' }) });
        saveName(store, 'aa', '');
        expect(map.has('topology:names')).toBe(false);
      });
    });
    describe('On no ext address, and on a throwing storage', () => {
      it('is false', () => {
        expect(saveName(memoryStore().store, null, 'A')).toBe(false);
        expect(saveName(memoryStore().store, '', 'A')).toBe(false);
        expect(saveName(throwing, 'aa', 'A')).toBe(false);
      });
    });
  });

  describe('pickLast', () => {
    const saved: Stored = { savedAt: NOW - 10 * MIN, result: R };
    const other: TopologyResult = { routers: [] };

    describe('On a board state "done" with a result newer than the saved one', () => {
      it("gives the board's, timed now - age_s * 1000", () => {
        const board: DeviceTopology = { state: 'done', age_s: 60, result: other };
        expect(pickLast(saved, board, NOW)).toEqual({ savedAt: NOW - 60_000, result: other });
      });
    });
    describe('On a board result older than the saved one, a board that is running, failed or idle', () => {
      it('gives the saved one', () => {
        const boards: DeviceTopology[] = [
          { state: 'done', age_s: 3600, result: other },
          { state: 'running', result: other },
          { state: 'failed', error: 'busy' },
          { state: 'idle' },
        ];
        for (const board of boards) expect(pickLast(saved, board, NOW)).toBe(saved);
      });
    });
    describe('On nothing saved and the board idle', () => {
      it('is null', () => {
        expect(pickLast(null, { state: 'idle' }, NOW)).toBeNull();
      });
    });
    describe('On nothing saved and the board done', () => {
      it("gives the board's", () => {
        expect(pickLast(null, { state: 'done', age_s: 2, result: other }, NOW)).toEqual({
          savedAt: NOW - 2000,
          result: other,
        });
      });
    });
  });

  describe('follow', () => {
    describe('On "running"', () => {
      it('is {kind: running}', () => {
        expect(follow({ state: 'running', progress: {} }, true, true, NOW)).toEqual({
          kind: 'running',
        });
      });
    });
    describe('On "done" with a result, from the POST, age_s 5', () => {
      it('is done and live, saved at now - 5 s', () => {
        expect(follow({ state: 'done', age_s: 5, result: R }, true, true, NOW)).toEqual({
          kind: 'done',
          stored: { savedAt: NOW - 5000, result: R },
          live: true,
        });
      });
    });
    describe('On "done" from the POST with age_s 6, and with age_s 600', () => {
      it('is done and not live', () => {
        for (const age of [6, 600]) {
          expect(follow({ state: 'done', age_s: age, result: R }, true, true, NOW)).toEqual({
            kind: 'done',
            stored: { savedAt: NOW - age * 1000, result: R },
            live: false,
          });
        }
      });
    });
    describe('On "done" that arrives by polling with age_s 20', () => {
      it('is done and live', () => {
        expect(follow({ state: 'done', age_s: 20, result: R }, false, true, NOW)).toEqual({
          kind: 'done',
          stored: { savedAt: NOW - 20_000, result: R },
          live: true,
        });
      });
    });
    describe('On "done" without a result or with one that is no result', () => {
      it('is start with an empty note', () => {
        const bad = { state: 'done', age_s: 1, result: 'x' } as unknown as DeviceTopology;
        expect(follow({ state: 'done', age_s: 1 }, true, true, NOW)).toEqual({
          kind: 'start',
          note: '',
        });
        expect(follow(bad, false, true, NOW)).toEqual({ kind: 'start', note: '' });
      });
    });
    describe('On "idle" while the page was scanning, also as the POST\'s reply', () => {
      it('is start with "The scan was interrupted (the board restarted). Load again."', () => {
        const note = 'The scan was interrupted (the board restarted). Load again.';
        expect(follow({ state: 'idle' }, false, true, NOW)).toEqual({ kind: 'start', note });
        expect(follow({ state: 'idle' }, true, true, NOW)).toEqual({ kind: 'start', note });
        expect(INTERRUPTED_TEXT).toBe(note);
      });
    });
    describe('On "idle" while the page was not scanning', () => {
      it('is start with an empty note', () => {
        expect(follow({ state: 'idle' }, false, false, NOW)).toEqual({ kind: 'start', note: '' });
      });
    });
    describe('On "failed" with busy, stopped, no_memory', () => {
      it('is start with the three texts of B 1.3', () => {
        const notes = ['busy', 'stopped', 'no_memory'].map(
          (error) =>
            (follow({ state: 'failed', error }, false, true, NOW) as { note: string }).note,
        );
        expect(notes).toEqual([
          'Another mesh scan is running, try again in a few seconds',
          'The scan stopped: the Thread network went down',
          'The board ran out of memory for the scan',
        ]);
      });
    });
    describe('On "failed" with another error, and with none', () => {
      it('is start with "The scan failed (<error>)" and "The scan failed (unknown)"', () => {
        expect(follow({ state: 'failed', error: 'weird' }, true, true, NOW)).toEqual({
          kind: 'start',
          note: 'The scan failed (weird)',
        });
        expect(follow({ state: 'failed' }, true, true, NOW)).toEqual({
          kind: 'start',
          note: 'The scan failed (unknown)',
        });
      });
    });
    describe('On an unknown state', () => {
      it('is start with an empty note', () => {
        expect(follow({ state: 'paused' }, false, true, NOW)).toEqual({ kind: 'start', note: '' });
        expect(follow({}, true, true, NOW)).toEqual({ kind: 'start', note: '' });
      });
    });
  });

  describe('failedText', () => {
    describe('On "busy", "stopped" and "no_memory"', () => {
      it('is the three texts of B 1.3', () => {
        expect(['busy', 'stopped', 'no_memory'].map(failedText)).toEqual([
          'Another mesh scan is running, try again in a few seconds',
          'The scan stopped: the Thread network went down',
          'The board ran out of memory for the scan',
        ]);
      });
    });
    describe('On "weird", and on undefined', () => {
      it('is "The scan failed (weird)" and "The scan failed (unknown)"', () => {
        expect(failedText('weird')).toBe('The scan failed (weird)');
        expect(failedText(undefined)).toBe('The scan failed (unknown)');
      });
    });
  });

  describe('countOf', () => {
    describe('On (1, "router"), (6, "router"), (0, "end device")', () => {
      it('is "1 router", "6 routers", "0 end devices"', () => {
        expect([countOf(1, 'router'), countOf(6, 'router'), countOf(0, 'end device')]).toEqual([
          '1 router',
          '6 routers',
          '0 end devices',
        ]);
      });
    });
  });

  describe('conflictText', () => {
    describe('On 409 with a detail that starts "mode "', () => {
      it(`is "The Thread network isn't running (mode SNIFFER)"`, () => {
        expect(conflictText(409, 'mode SNIFFER', 'conflict')).toBe(
          "The Thread network isn't running (mode SNIFFER)",
        );
      });
    });
    describe('On 409 with "mesh diagnostics are in use"', () => {
      it('is "Another mesh scan is running, try again in a few seconds"', () => {
        expect(conflictText(409, 'mesh diagnostics are in use', 'conflict')).toBe(
          'Another mesh scan is running, try again in a few seconds',
        );
      });
    });
    describe('On another detail', () => {
      it('is the detail', () => {
        expect(conflictText(503, 'radio is resetting', 'unavailable')).toBe('radio is resetting');
      });
    });
    describe('On no detail and an error code of the board ("busy")', () => {
      it('is the code', () => {
        expect(conflictText(409, null, 'busy')).toBe('busy');
      });
    });
    describe('On no detail and the client\'s own code "http_409"', () => {
      it('is "Request failed (409)"', () => {
        expect(conflictText(409, null, 'http_409')).toBe('Request failed (409)');
      });
    });
  });

  describe('progressView', () => {
    describe('On no progress, and on routers 0', () => {
      it('is "Finding routers…" with percent null', () => {
        const view = { text: 'Finding routers…', percent: null };
        expect(progressView(undefined)).toEqual(view);
        expect(progressView({ routers: 0, queried: 0 })).toEqual(view);
      });
    });
    describe('On routers 5, queried 2', () => {
      it('is "Asking each router about its children: 2 of 5" at 40', () => {
        expect(progressView({ routers: 5, queried: 2 })).toEqual({
          text: 'Asking each router about its children: 2 of 5',
          percent: 40,
        });
      });
    });
    describe('On children total 4, queried 1', () => {
      it('is "Asking devices for their addresses: 1 of 4" at 25', () => {
        expect(
          progressView({ routers: 5, queried: 5, children: { total: 4, queried: 1 } }),
        ).toEqual({
          text: 'Asking devices for their addresses: 1 of 4',
          percent: 25,
        });
      });
    });
    describe('On info total 6 with done 3 and awake_left 2', () => {
      it('is "Asking devices for details: 3 of 6" at 50', () => {
        const info = {
          total: 6,
          answered: 3,
          sleepy_waiting: 1,
          wait_s: 200,
          awake_left: 2,
          done: 3,
        };
        expect(progressView({ routers: 5, queried: 5, info })).toEqual({
          text: 'Asking devices for details: 3 of 6',
          percent: 50,
        });
      });
    });
    describe('On info with awake_left 0, sleepy_waiting 2, wait_s 200, done 4 of 6', () => {
      it('is "Waiting for 2 sleepy devices (they answer when they next wake, up to 4 min)" at 67', () => {
        const info = {
          total: 6,
          answered: 4,
          sleepy_waiting: 2,
          wait_s: 200,
          awake_left: 0,
          done: 4,
        };
        expect(progressView({ info })).toEqual({
          text: 'Waiting for 2 sleepy devices (they answer when they next wake, up to 4 min)',
          percent: 67,
        });
      });
    });
    describe('On one sleepy device and wait_s 60, and on wait_s 0', () => {
      it('says "1 sleepy device … up to 1 min", and leaves "up to" out', () => {
        const info = { total: 6, answered: 5, sleepy_waiting: 1, awake_left: 0, done: 5 };
        expect(progressView({ info: { ...info, wait_s: 60 } }).text).toBe(
          'Waiting for 1 sleepy device (they answer when they next wake, up to 1 min)',
        );
        expect(progressView({ info: { ...info, wait_s: 0 } }).text).toBe(
          'Waiting for 1 sleepy device (they answer when they next wake)',
        );
      });
    });
    describe('On info without awake_left and done (older firmware), answered 2 of 6, sleepy_waiting 1', () => {
      it('is "Asking devices for details: 2 of 6" at 33', () => {
        const info = { total: 6, answered: 2, sleepy_waiting: 1, wait_s: 200 };
        expect(progressView({ info })).toEqual({
          text: 'Asking devices for details: 2 of 6',
          percent: 33,
        });
      });
    });
    describe('On that older shape with sleepy_waiting >= total - answered', () => {
      it('is the waiting text, the percent from answered', () => {
        const info = { total: 6, answered: 4, sleepy_waiting: 2, wait_s: 200 };
        expect(progressView({ info })).toEqual({
          text: 'Waiting for 2 sleepy devices (they answer when they next wake, up to 4 min)',
          percent: 67,
        });
      });
    });
    describe('On info total 0', () => {
      it('falls back to the address step', () => {
        const p = {
          routers: 5,
          queried: 5,
          children: { total: 4, queried: 1 },
          info: { total: 0 },
        };
        expect(progressView(p)).toEqual({
          text: 'Asking devices for their addresses: 1 of 4',
          percent: 25,
        });
      });
    });
    describe('On done over total', () => {
      it('is at most 100', () => {
        const info = { total: 6, answered: 7, sleepy_waiting: 0, awake_left: 1, done: 7 };
        expect(progressView({ info }).percent).toBe(100);
      });
    });
  });

  describe('elapsedText', () => {
    describe('On 12.9 s since the start', () => {
      it('is "Elapsed: 12 s"', () => {
        expect(elapsedText(1000, 13_900)).toBe('Elapsed: 12 s');
      });
    });
    describe('On a start in the future', () => {
      it('is "Elapsed: 0 s"', () => {
        expect(elapsedText(5000, 1000)).toBe('Elapsed: 0 s');
      });
    });
  });

  describe('clockText', () => {
    describe('On 09:05 and 23:41 local time', () => {
      it('is "09:05" and "23:41"', () => {
        expect(clockText(new Date(2026, 0, 2, 9, 5, 30).getTime())).toBe('09:05');
        expect(clockText(new Date(2026, 0, 2, 23, 41).getTime())).toBe('23:41');
      });
    });
  });

  describe('agoText', () => {
    describe('On 0 s, 59 s, 60 s, 38 min, 59 min, 60 min, 5 h, 24 h, 50 h and -5 s', () => {
      it('is "just now", "just now", "1 min ago", "38 min ago", "59 min ago", "1 h ago", "5 h ago", "1 d ago", "2 d ago", "just now"', () => {
        const ages = [
          0,
          59_000,
          60_000,
          38 * MIN,
          59 * MIN,
          60 * MIN,
          300 * MIN,
          1440 * MIN,
          3000 * MIN,
          -5000,
        ];
        expect(ages.map((age) => agoText(NOW - age, NOW))).toEqual([
          'just now',
          'just now',
          '1 min ago',
          '38 min ago',
          '59 min ago',
          '1 h ago',
          '5 h ago',
          '1 d ago',
          '2 d ago',
          'just now',
        ]);
      });
    });
  });

  describe('pillView', () => {
    const whole: TopologyResult = { ...R, partial: false };

    describe('On a live result', () => {
      it('is "Loaded at HH:MM", tone ok, button "Load again"', () => {
        expect(pillView({ savedAt: AT_9_41, result: whole }, true, NOW)).toEqual({
          text: 'Loaded at 09:41',
          tone: 'ok',
          button: 'Load again',
        });
      });
    });
    describe('On a saved result', () => {
      it('is "Saved result from HH:MM, 38 min ago", tone warn, button "Load fresh"', () => {
        expect(pillView({ savedAt: AT_9_41, result: whole }, false, NOW)).toEqual({
          text: 'Saved result from 09:41, 38 min ago',
          tone: 'warn',
          button: 'Load fresh',
        });
      });
    });
    describe('On a partial result', () => {
      it(`ends ", some routers didn't answer"`, () => {
        expect(pillView({ savedAt: AT_9_41, result: R }, true, NOW).text).toBe(
          "Loaded at 09:41, some routers didn't answer",
        );
      });
    });
  });

  describe('lastLine', () => {
    describe('On a stored result of R', () => {
      it('is "Last result: HH:MM (38 min ago), 6 routers and 7 end devices"', () => {
        expect(lastLine({ savedAt: AT_9_41, result: R }, NOW)).toBe(
          'Last result: 09:41 (38 min ago), 6 routers and 7 end devices',
        );
      });
    });
    describe('On one router and one end device', () => {
      it('says "1 router and 1 end device"', () => {
        expect(lastLine({ savedAt: AT_9_41, result: SMALL }, NOW)).toBe(
          'Last result: 09:41 (38 min ago), 1 router and 1 end device',
        );
      });
    });
    describe('On none', () => {
      it('is "No saved result in this browser yet."', () => {
        expect(lastLine(null, NOW)).toBe('No saved result in this browser yet.');
      });
    });
  });
});
