import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Analyzer, AnalyzerStopped } from '../../../src/pages/capture/analyzer_client';
import {
  clearFilters,
  captureDecode as decode,
  FILTER_STOPPED,
  findAddresses,
  resetDecode,
  selectFrame,
  selectNeighbour,
  setFilter,
  setFollowing,
  setInView,
  showNotDecrypted,
  showRows,
  toggleQuick,
  workingFilter,
} from '../../../src/pages/capture/capture_decode';
import { DEFAULT_QUICK } from '../../../src/pages/capture/filters';
import { FrameWindow } from '../../../src/pages/capture/frame_window';
import {
  ACK,
  CONTROL,
  type FakeAnalyzer,
  fakeAnalyzer,
  fakeRecord,
  UNREADABLE,
} from './fake_analyzer';

// The session, reduced to its hooks: what it holds is set by the test.
const session = vi.hoisted(() => ({
  window: null as unknown,
  running: null as unknown,
  frames: () => {},
  analyzer: (_: unknown) => {},
  capture: () => {},
  stops: [] as unknown[],
}));
vi.mock('../../../src/pages/capture/capture_session', () => ({
  onFrames: (hook: () => void) => {
    session.frames = hook;
  },
  onAnalyzer: (hook: (a: unknown) => void) => {
    session.analyzer = hook;
  },
  onCapture: (hook: () => void) => {
    session.capture = hook;
  },
  currentCapture: () => session.window && { window: session.window, analyzer: session.running },
  reportStopped: (analyzer: Analyzer, error: AnalyzerStopped) => {
    if (analyzer !== session.running) return;
    session.stops.push(error.cause);
    use(null);
  },
}));

let window: FrameWindow;
let analyzer: FakeAnalyzer;
let lastId: number;

function use(next: FakeAnalyzer | null): void {
  session.running = next;
  session.analyzer(next);
}
/** Another analyzer takes the place of the last one, as after "Restart analyzer" or for new keys. */
function restart(set: Partial<FakeAnalyzer> = {}): void {
  (session.running as FakeAnalyzer | null)?.stop();
  use(null);
  analyzer = Object.assign(fakeAnalyzer(), { teachers: analyzer.teachers }, set);
  use(analyzer);
}
function begin(limits = { keep: 10, trimAt: 15, stoppedMax: 30 }): void {
  window = new FrameWindow(new Uint8Array(24), limits);
  session.window = window;
  lastId = 0;
  session.capture();
}
/** Frames arrive, in one piece. */
function arrive(count: number, flags = 0): void {
  window.add(Array.from({ length: count }, () => fakeRecord(++lastId, flags)));
  if (!session.running) window.trimStopped();
  session.frames();
}
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
/** Long enough for the next opening. */
const opened = () => pass(1000);
const shown = () => decode.rows.value.items.map((row) => row.number);
const asked = (word: string) => analyzer.log.filter((request) => request.startsWith(`${word} `));
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

beforeEach(() => {
  vi.useFakeTimers();
  session.stops = [];
  session.window = null;
  session.running = null;
  resetDecode();
  analyzer = fakeAnalyzer();
  use(analyzer);
  begin();
});
afterEach(() => {
  session.window = null;
  use(null);
  resetDecode();
  vi.useRealTimers();
});

describe('capture_decode', () => {
  describe('openings', () => {
    describe('Frames arrive', () => {
      it('opens the first at once, and then at most once a second', async () => {
        arrive(2);
        await pass(0);
        expect(shown()).toEqual([1, 2]);
        for (let i = 0; i < 9; i++) {
          arrive(1);
          await pass(100);
        }
        expect(analyzer.log.filter((r) => /^(replace|append)/.test(r))).toEqual(['replace 2']);
        await pass(100);
        expect(asked('append')).toEqual(['append 9']);
        expect(decode.counts.value).toEqual({
          received: 11,
          held: 11,
          gone: 0,
          matched: 11,
          notDecrypted: 0,
          undecoded: 0,
          withheld: 0,
        });
      });

      it('counts them before they are decoded', async () => {
        arrive(2);
        await pass(0);
        arrive(3);
        expect(decode.counts.value).toMatchObject({ received: 5, held: 5, undecoded: 3 });
      });

      it('waits 4 times the last opening time when that is longer', async () => {
        analyzer.takes = { replace: 500, append: 500 };
        arrive(1);
        await pass(500);
        arrive(1);
        await pass(1400);
        expect(asked('append')).toEqual([]);
        await pass(200);
        expect(asked('append')).toEqual(['append 1']);
      });

      it('counts the frames that are not decrypted, whatever the filter', async () => {
        setFilter('every 5');
        arrive(3);
        arrive(2, UNREADABLE);
        await pass(0);
        expect(decode.counts.value).toMatchObject({ matched: 1, notDecrypted: 2 });
      });

      it("shows the capture's time", async () => {
        arrive(3);
        await pass(0);
        expect(decode.rows.value.items.map((row) => row.time)).toEqual([0, 1, 2]);
      });

      it('keeps the selected frame', async () => {
        arrive(3);
        await pass(0);
        selectFrame(2);
        await pass(0);
        const { view } = decode.selected.value ?? {};
        expect(decode.selected.value).toMatchObject({ number: 2, hasNext: true });
        arrive(3);
        await opened();
        expect(decode.selected.value?.number).toBe(2);
        expect(decode.selected.value?.view).toBe(view);
        expect(asked('frame')).toEqual(['frame 2']);
      });
    });

    describe('Timers stood still for minutes', () => {
      it('opens once', async () => {
        arrive(1);
        await pass(0);
        for (let i = 0; i < 5; i++) arrive(1);
        vi.setSystemTime(Date.now() + 300_000);
        await opened();
        await opened();
        expect(asked('append')).toEqual(['append 5']);
      });
    });

    describe('Stood still for minutes during an opening', () => {
      it('goes on after 15 s at most', async () => {
        arrive(1);
        await pass(0);
        analyzer.takes.append = 300_000;
        arrive(1);
        await opened();
        await pass(300_000);
        analyzer.takes.append = 0;
        arrive(5);
        await pass(14_000);
        expect(asked('append')).toEqual(['append 1']);
        await pass(1100);
        expect(asked('append')).toEqual(['append 1', 'append 5']);
      });
    });

    describe('Capture ended', () => {
      it('decodes the last frames', async () => {
        arrive(1);
        await pass(0);
        arrive(2);
        await opened();
        expect(shown()).toEqual([1, 2, 3]);
        await pass(60_000);
        expect(asked('append')).toEqual(['append 2']);
      });
    });

    describe('New capture', () => {
      it('starts counts, rows and selection over', async () => {
        arrive(3);
        await pass(0);
        selectFrame(2);
        await pass(0);
        session.window = null;
        session.capture();
        expect(decode.rows.value.items).toEqual([]);
        expect(decode.selected.value).toBeNull();
        expect(decode.following.value).toBe(true);
        expect(decode.counts.value).toMatchObject({ received: 0, held: 0, matched: 0 });
      });

      it('gives the analyzer a file without the old frames', async () => {
        arrive(3);
        await pass(0);
        begin();
        lastId = 100;
        arrive(2);
        await pass(0);
        expect(analyzer.ids()).toEqual([101, 102]);
        expect(shown()).toEqual([1, 2]);
      });

      it('drops an answer about the old frames', async () => {
        analyzer.takes = { rows: 100 };
        arrive(3);
        await pass(50);
        begin();
        await pass(900);
        expect(decode.rows.value.items).toEqual([]);
        expect(decode.counts.value).toMatchObject({ received: 0, matched: 0 });
        arrive(1);
        await pass(1000);
        expect(shown()).toEqual([1]);
      });
    });
  });

  describe('trimming', () => {
    /** 14 frames, then the 15th that makes the window let 5 leave. */
    const fill = async (before: () => void | Promise<void> = () => {}) => {
      arrive(14);
      await pass(0);
      await before();
      arrive(1);
      await opened();
    };

    describe('Window is full', () => {
      it('asks for the origins, then gives the analyzer the new file', async () => {
        analyzer.teachers = [2, 4];
        await fill();
        expect(asked('origins')).toEqual(['origins 5']);
        expect(asked('replace')).toEqual(['replace 14', 'replace 12']);
        expect(analyzer.ids()).toEqual([2, 4, ...range(6, 15)]);
      });

      it('reports how many frames have left, and counts no hidden one', async () => {
        analyzer.teachers = [2, 4];
        await fill();
        expect(decode.counts.value).toEqual({
          received: 15,
          held: 10,
          gone: 5,
          matched: 10,
          notDecrypted: 0,
          undecoded: 0,
          withheld: 0,
        });
      });

      it("gives numbers, times and texts in the capture's numbers", async () => {
        analyzer.teachers = [2];
        await fill();
        const [first] = decode.rows.value.items;
        expect(first).toMatchObject({ number: 6, time: 5, source: '6', info: 'Reassembled in #6' });
      });

      it('appends only new frames afterwards', async () => {
        await fill();
        arrive(2);
        await opened();
        expect(asked('append').at(-1)).toBe('append 2');
        expect(analyzer.ids()).toEqual(range(6, 17));
      });

      it('keeps frames that arrive meanwhile for the next opening', async () => {
        arrive(14);
        await pass(0);
        analyzer.takes = { origins: 100 };
        arrive(1);
        await pass(1050);
        expect(analyzer.log.at(-1)).toBe('origins 5');
        arrive(3);
        await pass(5000);
        expect(analyzer.ids()).toEqual(range(6, 18));
        expect(decode.counts.value).toMatchObject({ gone: 5, undecoded: 0 });
      });
    });

    describe('Following', () => {
      it('shows the last matching rows', async () => {
        showRows(0, 4);
        await fill();
        expect(shown()).toEqual([12, 13, 14, 15]);
        expect(decode.rows.value.from).toBe(6);
      });
    });

    describe('Not following', () => {
      it('shows the same frames as before, and says how far the rows moved', async () => {
        await fill(async () => {
          setFollowing(false);
          showRows(8, 3);
          await pass(0);
          expect(shown()).toEqual([9, 10, 11]);
        });
        expect(shown()).toEqual([9, 10, 11]);
        expect(decode.rows.value).toMatchObject({ from: 3, moved: -5 });
      });

      it('counts only the rows that match', async () => {
        await fill(async () => {
          setFilter('every 2');
          setFollowing(false);
          await pass(0);
          showRows(4, 2);
          await pass(0);
          expect(shown()).toEqual([10, 12]);
        });
        expect(shown()).toEqual([10, 12]);
        expect(decode.rows.value.moved).toBe(-2);
      });

      it('shows the oldest ones left when they have left', async () => {
        await fill(async () => {
          setFollowing(false);
          showRows(1, 3);
          await pass(0);
        });
        expect(shown()).toEqual([6, 7, 8]);
      });
    });

    describe('Frame selected, or rows asked for, while it runs', () => {
      it.each(['origins', 'replace', 'rows'])(
        'shows that frame and those rows (%s)',
        async (op) => {
          arrive(14);
          setFollowing(false);
          showRows(0, 3);
          await pass(0);
          arrive(1);
          analyzer.log = [];
          analyzer.takes = { [op]: 200 };
          await pass(1100);
          expect(asked(op)).not.toEqual([]);
          selectFrame(9);
          showRows(7, 3);
          await pass(3000);
          expect(decode.selected.value).toMatchObject({ number: 9, gone: false });
          expect(decode.selected.value?.view?.views[0]?.bytes).toEqual(new Uint8Array([9]));
          expect(shown()).toEqual([8, 9, 10]);
        },
      );
    });

    describe('Selected frame stays', () => {
      it('knows its new place', async () => {
        await fill(async () => {
          selectFrame(9);
          await pass(0);
          expect(decode.selected.value?.index).toBe(8);
        });
        expect(decode.selected.value).toMatchObject({ number: 9, gone: false, index: 3 });
      });
    });

    describe('Selected frame leaves', () => {
      it('keeps its fields and bytes, and is marked as gone', async () => {
        await fill(async () => {
          selectFrame(3);
          await pass(0);
        });
        expect(decode.selected.value).toMatchObject({
          number: 3,
          gone: true,
          index: null,
          hasPrevious: false,
          hasNext: true,
        });
        expect(decode.selected.value?.view?.views[0]?.bytes).toEqual(new Uint8Array([3]));
      });
    });
  });

  describe('analyzer stops', () => {
    describe('During a capture', () => {
      it('keeps the rows shown and counts the frames that are not decoded', async () => {
        arrive(3);
        await pass(0);
        analyzer.stopsAt = (request) => (request.startsWith('append') ? 'crash' : undefined);
        arrive(2);
        await opened();
        expect(session.stops).toEqual(['crash']);
        arrive(4);
        await pass(5000);
        expect(shown()).toEqual([1, 2, 3]);
        expect(decode.counts.value).toMatchObject({ received: 9, undecoded: 6, withheld: 2 });
      });
    });
  });

  describe('after a restart', () => {
    describe('Stopped while idle, or for new keys', () => {
      it('gives it all frames on the page', async () => {
        arrive(3);
        await pass(0);
        restart();
        await pass(0);
        expect(analyzer.ids()).toEqual([1, 2, 3]);
        expect(decode.counts.value.withheld).toBe(0);
      });

      it('says that it decodes again until the rows are there', async () => {
        expect(decode.reopening.value).toBe(false);
        arrive(3);
        await pass(0);
        expect(decode.reopening.value).toBe(false);
        restart({ takes: { replace: 100 } });
        await pass(50);
        expect(decode.reopening.value).toBe(true);
        await pass(50);
        expect(decode.reopening.value).toBe(false);
      });

      it('leaves nothing out when it was replaced while it opened', async () => {
        analyzer.takes = { replace: 100 };
        arrive(3);
        await pass(50);
        restart();
        await pass(0);
        expect(analyzer.ids()).toEqual([1, 2, 3]);
        expect(session.stops).toEqual([]);
      });

      it('decodes the selected frame again, and shows the same rows', async () => {
        arrive(9);
        await pass(0);
        selectFrame(5);
        showRows(3, 3);
        await pass(0);
        restart();
        await pass(0);
        expect(asked('frame')).toEqual(['frame 5']);
        expect(shown()).toEqual([4, 5, 6]);
      });

      it('shows the oldest rows when frames left while it was stopped', async () => {
        arrive(9);
        setFollowing(false);
        showRows(3, 3);
        await pass(0);
        analyzer.stop();
        use(null);
        arrive(25);
        expect(decode.counts.value).toMatchObject({ received: 34, held: 10, gone: 24 });
        expect(decode.counts.value.undecoded).toBe(10);
        restart();
        await pass(0);
        expect(shown()).toEqual([25, 26, 27]);
        expect(decode.counts.value.undecoded).toBe(0);
      });
    });

    describe('Crashed while opening', () => {
      it.each([
        ['append', 'crash'],
        ['rows', 'crash'],
        ['append', 'silent'],
      ] as const)(
        'gives it those of the failed batch as empty records (%s, %s)',
        async (op, how) => {
          arrive(3);
          await pass(0);
          analyzer.stopsAt = (request) => (request.startsWith(op) ? how : undefined);
          arrive(2);
          await opened();
          arrive(1);
          restart();
          await pass(0);
          expect(analyzer.ids()).toEqual([1, 2, 3, 0, 0, 6]);
          expect(decode.counts.value).toMatchObject({ withheld: 2, undecoded: 0 });
          expect(shown()).toEqual(range(1, 6));
          expect(decode.rows.value.items.map((row) => row.withheld)).toEqual([
            false,
            false,
            false,
            true,
            true,
            false,
          ]);
        },
      );

      it('does so too for the file after older frames left', async () => {
        arrive(14);
        await pass(0);
        analyzer.stopsAt = (request) => (request === 'replace 10' ? 'crash' : undefined);
        arrive(1);
        await opened();
        restart();
        await pass(0);
        expect(analyzer.ids()).toEqual([...range(6, 14), 0]);
      });

      it('has no fields for a frame that was left out', async () => {
        arrive(3);
        await pass(0);
        analyzer.stopsAt = (request) => (request.startsWith('append') ? 'crash' : undefined);
        arrive(1);
        await opened();
        restart();
        await pass(0);
        selectFrame(4);
        await pass(0);
        expect(decode.selected.value).toMatchObject({ number: 4, failed: true, view: null });
        expect(asked('frame')).toEqual([]);
      });
    });

    describe('Crashed on the fields of one frame', () => {
      const crashOnTwo = async () => {
        arrive(3);
        await pass(0);
        analyzer.stopsAt = (request) => (request === 'frame 2' ? 'crash' : undefined);
        selectFrame(2);
        await pass(0);
      };

      it('marks that frame as failed and leaves no frame out', async () => {
        await crashOnTwo();
        expect(decode.selected.value).toMatchObject({ number: 2, failed: true, view: null });
        restart();
        await pass(0);
        expect(decode.counts.value.withheld).toBe(0);
      });

      it('asks for it again only when it is selected again', async () => {
        await crashOnTwo();
        restart();
        await opened();
        expect(asked('frame')).toEqual([]);
        expect(decode.selected.value?.failed).toBe(true);
        selectFrame(2);
        await pass(0);
        expect(decode.selected.value).toMatchObject({ failed: false, view: { number: 2 } });
      });
    });

    describe('Crashed on a filter', () => {
      it('opens without that filter when it was cleared meanwhile', async () => {
        arrive(3);
        await pass(0);
        analyzer.stopsAt = (request) => (request.startsWith('rows') ? 'crash' : undefined);
        setFilter('every 2');
        await pass(0);
        expect(session.stops).toEqual(['crash']);
        clearFilters();
        restart();
        await pass(0);
        expect(shown()).toEqual([1, 2, 3]);
        expect(decode.counts.value.withheld).toBe(0);
      });

      const crashOnEverySecond = (a: FakeAnalyzer) => {
        const { rows } = a;
        a.rows = (filter, from, count) => {
          if (filter.includes('every 2')) a.stopsAt = () => 'crash';
          return rows(filter, from, count);
        };
      };

      it('goes back to the last filter that worked, says why, and leaves no frame out', async () => {
        arrive(9);
        setFilter('every 3');
        await pass(0);
        crashOnEverySecond(analyzer);
        setFilter('every 2');
        await pass(0);
        expect(session.stops).toEqual(['crash']);
        expect(decode.stoppedByFilter.value).toBe(true);
        arrive(3);
        restart();
        crashOnEverySecond(analyzer);
        await opened();
        expect(session.stops).toEqual(['crash']);
        expect(shown()).toEqual([3, 6, 9, 12]);
        expect(decode.counts.value.withheld).toBe(0);
        expect(decode.filterText.value).toBe('every 2');
        expect(decode.filterProblem.value).toBe(FILTER_STOPPED);
        expect(decode.stoppedByFilter.value).toBe(false);
      });

      it('does not ask for it again when a quick filter changes', async () => {
        arrive(4);
        await pass(0);
        crashOnEverySecond(analyzer);
        setFilter('every 2');
        await pass(0);
        restart();
        crashOnEverySecond(analyzer);
        toggleQuick('hide_acks');
        await opened();
        expect(session.stops).toEqual(['crash']);
        expect(shown()).toEqual([1, 2, 3, 4]);
      });

      it('blames it also when an opening asks for the rows first', async () => {
        arrive(2);
        await pass(0);
        analyzer.takes.check = 1000;
        crashOnEverySecond(analyzer);
        setFilter('every 2');
        arrive(2);
        await opened();
        expect(session.stops).toEqual(['crash']);
        restart();
        await opened();
        expect(analyzer.ids()).toEqual([1, 2, 3, 4]);
      });

      it('refuses one that stops it while it is checked', async () => {
        arrive(2);
        await pass(0);
        analyzer.stopsAt = (request) => (request.startsWith('check') ? 'crash' : undefined);
        setFilter('every 2');
        await pass(0);
        restart();
        await opened();
        expect(shown()).toEqual([1, 2]);
        expect(decode.filterProblem.value).toBe(FILTER_STOPPED);
      });
    });

    describe('Crashed on frames that were decoded before, as with a new key', () => {
      /** Restarts until the analyzer goes on. Gives how often it was restarted. */
      const restarts = async (poison: number[]) => {
        for (let count = 1; count <= 10; count++) {
          restart({ poison });
          await opened();
          if (session.running) return count;
        }
        throw new Error('it stops at every restart');
      };

      it('finds them in portions and leaves out only the portion they are in', async () => {
        begin({ keep: 1000, trimAt: 1500, stoppedMax: 2000 });
        arrive(160);
        await pass(0);
        expect(await restarts([45])).toBe(3);
        expect(decode.counts.value).toMatchObject({ withheld: 10, undecoded: 0, matched: 160 });
        expect(analyzer.ids().filter((id) => id !== 0)).toEqual([
          ...range(1, 40),
          ...range(51, 160),
        ]);
        expect(decode.reopening.value).toBe(false);
      });

      it('finds several, one more restart for each', async () => {
        begin({ keep: 1000, trimAt: 1500, stoppedMax: 2000 });
        arrive(160);
        await pass(0);
        expect(await restarts([5, 155])).toBe(4);
        expect(decode.counts.value.withheld).toBe(20);
      });

      it('keeps the rows in place, and goes on with new frames', async () => {
        begin({ keep: 1000, trimAt: 1500, stoppedMax: 2000 });
        arrive(160);
        setFollowing(false);
        showRows(99, 3);
        await pass(0);
        await restarts([5]);
        expect(shown()).toEqual([100, 101, 102]);
        arrive(1);
        await opened();
        expect(asked('append').at(-1)).toBe('append 1');
        expect(decode.counts.value.undecoded).toBe(0);
      });

      it('finds one among the teaching frames', async () => {
        analyzer.teachers = [2];
        arrive(15);
        await pass(0);
        expect(decode.counts.value.gone).toBe(5);
        await restarts([2]);
        expect(decode.counts.value.undecoded).toBe(0);
        expect(analyzer.ids()).not.toContain(2);
      });
    });
  });

  describe('setFilter', () => {
    beforeEach(async () => {
      arrive(9);
      await pass(0);
    });

    describe('Valid', () => {
      it('shows the matching rows and their count', async () => {
        setFilter('every 3');
        expect(decode.filterText.value).toBe('every 3');
        await pass(0);
        expect(shown()).toEqual([3, 6, 9]);
        expect(decode.counts.value.matched).toBe(3);
        expect(decode.filterProblem.value).toBeNull();
      });

      it('stays near the frames shown when it does not follow', async () => {
        setFollowing(false);
        showRows(4, 2);
        await pass(0);
        setFilter('every 2');
        await pass(0);
        expect(shown()).toEqual([6, 8]);
        expect(decode.rows.value).toMatchObject({ from: 2, moved: -2 });
      });
    });

    describe('Emptied while a person reads the middle of the list', () => {
      beforeEach(async () => {
        begin({ keep: 100, trimAt: 150, stoppedMax: 300 });
        arrive(60);
        setFilter('every 3');
        await opened();
        setFollowing(false);
        // 21 to 45 are there, 30 to 36 in view.
        showRows(6, 9);
        setInView(9, 12);
        await pass(0);
        expect(shown()).toEqual(range(7, 15).map((n) => 3 * n));
      });
      /** How far below the top of the view this frame is after the change; it was 3 places from the top row before. */
      const placeInView = (number: number) => {
        const { from, items, moved } = decode.rows.value;
        return from + items.findIndex((row) => row.number === number) - (9 + moved);
      };

      it('keeps the first frame in view in its place', async () => {
        const before = decode.rows.value.moved;
        setFilter('');
        await pass(0);
        expect(placeInView(30) + before).toBe(0);
      });

      it('keeps the selected frame in its place when it is in view', async () => {
        selectFrame(36);
        await pass(0);
        const before = decode.rows.value.moved;
        setFilter('');
        await pass(0);
        expect(placeInView(36) + before).toBe(2);
      });

      it('keeps the first frame in view when the selected one is elsewhere', async () => {
        selectFrame(45);
        await pass(0);
        const before = decode.rows.value.moved;
        setFilter('');
        await pass(0);
        expect(placeInView(30) + before).toBe(0);
      });
    });

    describe('Invalid', () => {
      it("reports Wireshark's reason and keeps rows and count of the last valid filter", async () => {
        setFilter('every 3');
        await pass(0);
        setFilter('odd one');
        await pass(0);
        expect(decode.filterProblem.value).toBe('"odd one" is no filter');
        expect(decode.appliedText.value).toBe('every 3');
        expect(shown()).toEqual([3, 6, 9]);
        arrive(3);
        await opened();
        expect(shown()).toEqual([3, 6, 9, 12]);
        expect(decode.counts.value.matched).toBe(4);
      });
    });

    describe('Emptied', () => {
      it('takes the problem away without asking', async () => {
        setFilter('odd one');
        await pass(0);
        analyzer.log = [];
        setFilter('  ');
        await pass(0);
        expect(decode.filterProblem.value).toBeNull();
        expect(asked('check')).toEqual([]);
        expect(shown()).toHaveLength(9);
      });
    });
  });

  describe('toggleQuick', () => {
    it('switches one filter, and pressed twice is back at the first list', async () => {
      arrive(2);
      arrive(2, ACK);
      await opened();
      expect(shown()).toEqual([1, 2]);
      toggleQuick('hide_acks');
      await pass(0);
      expect(decode.quick.value.has('hide_acks')).toBe(false);
      expect(shown()).toEqual([1, 2, 3, 4]);
      toggleQuick('hide_acks');
      await pass(0);
      expect(decode.quick.value).toEqual(DEFAULT_QUICK);
      expect(shown()).toEqual([1, 2]);
    });
  });

  describe('showNotDecrypted', () => {
    it('clears the typed filter and leaves only this kind on', async () => {
      arrive(2);
      arrive(2, UNREADABLE);
      arrive(2, CONTROL);
      setFilter('every 2');
      toggleQuick('thread_control');
      await opened();
      expect(shown()).toEqual([6]);
      showNotDecrypted();
      await pass(0);
      expect(decode.filterText.value).toBe('');
      expect([...decode.quick.value]).toEqual(['not_decrypted']);
      expect(shown()).toEqual([3, 4]);
    });
  });

  describe('clearFilters', () => {
    it('shows every frame', async () => {
      arrive(2);
      arrive(2, ACK);
      setFilter('every 2');
      await opened();
      expect(shown()).toEqual([2]);
      clearFilters();
      await pass(0);
      expect(decode.quick.value.size).toBe(0);
      expect(shown()).toEqual([1, 2, 3, 4]);
    });
  });

  describe('showRows', () => {
    describe('Asked ten times while an opening runs', () => {
      it('asks the analyzer once, for the last', async () => {
        arrive(12);
        setFollowing(false);
        await pass(0);
        analyzer.takes = { append: 100 };
        arrive(1);
        await pass(1050);
        analyzer.log = [];
        for (let i = 0; i < 10; i++) showRows(i, 2);
        await pass(500);
        // One for the opening, one for its count of frames that are not decrypted, and no other.
        expect(asked('rows').filter((request) => !request.endsWith(' 0'))).toEqual(['rows 9 2']);
        expect(shown()).toEqual([10, 11]);
      });
    });

    describe('Past the end', () => {
      it('shows the last ones', async () => {
        arrive(5);
        setFollowing(false);
        showRows(50, 2);
        await pass(0);
        expect(shown()).toEqual([4, 5]);
      });
    });
  });

  describe('setFollowing', () => {
    it('goes to the last rows', async () => {
      arrive(9);
      setFollowing(false);
      showRows(0, 3);
      await pass(0);
      expect(shown()).toEqual([1, 2, 3]);
      setFollowing(true);
      await pass(0);
      expect(shown()).toEqual([7, 8, 9]);
    });
  });

  describe('selectFrame', () => {
    describe('Frame on the page', () => {
      it('stops following and keeps the rows', async () => {
        showRows(0, 3);
        arrive(9);
        await pass(0);
        selectFrame(8);
        expect(decode.following.value).toBe(false);
        arrive(3);
        await opened();
        expect(shown()).toEqual([7, 8, 9]);
      });

      it("shows its fields in the capture's numbers", async () => {
        analyzer.teachers = [1];
        arrive(15);
        await pass(0);
        selectFrame(8);
        await pass(0);
        expect(asked('frame')).toEqual(['frame 4']);
        expect(decode.selected.value).toMatchObject({
          number: 8,
          index: 2,
          failed: false,
          gone: false,
          view: {
            number: 8,
            fields: [{ label: 'Response To: 7', reference: { number: 7, onPage: true } }],
          },
        });
      });

      it('knows its neighbours also when the filter hides it', async () => {
        arrive(9);
        setFilter('every 4');
        await pass(0);
        selectFrame(6);
        await pass(0);
        expect(decode.selected.value).toMatchObject({
          number: 6,
          index: null,
          hasPrevious: true,
          hasNext: true,
        });
        selectNeighbour(1);
        await pass(0);
        expect(decode.selected.value).toMatchObject({ number: 8, index: 1, hasNext: false });
      });
    });

    describe('Frame that has left, or never came', () => {
      it('does nothing', async () => {
        arrive(15);
        await pass(0);
        selectFrame(5);
        selectFrame(16);
        expect(decode.selected.value).toBeNull();
        expect(decode.following.value).toBe(true);
      });
    });
  });

  describe('selectNeighbour', () => {
    beforeEach(async () => {
      showRows(0, 3);
      arrive(12);
      setFilter('every 2');
      setFollowing(false);
      showRows(0, 3);
      await pass(0);
      selectFrame(6);
      await pass(0);
    });

    it('stops following', async () => {
      setFollowing(true);
      await pass(0);
      selectNeighbour(-1);
      await pass(0);
      expect(decode.following.value).toBe(false);
      expect(decode.selected.value?.number).toBe(4);
    });

    it('selects the next matching one, also outside the rows in view', async () => {
      selectNeighbour(1);
      await pass(0);
      expect(decode.selected.value).toMatchObject({
        number: 8,
        index: 3,
        view: { number: 8 },
        hasPrevious: true,
        hasNext: true,
      });
      selectNeighbour(-1);
      await pass(0);
      expect(decode.selected.value?.number).toBe(6);
    });

    it('adds up presses that come faster than the analyzer', async () => {
      analyzer.takes = { rows: 50, frame: 50 };
      selectNeighbour(1);
      await pass(10);
      selectNeighbour(1);
      selectNeighbour(1);
      await pass(1000);
      expect(decode.selected.value?.number).toBe(12);
    });

    it('goes at most to the end with a longer step', async () => {
      selectNeighbour(10);
      await pass(0);
      expect(decode.selected.value?.number).toBe(12);
      selectNeighbour(-Infinity);
      await pass(0);
      expect(decode.selected.value?.number).toBe(2);
    });

    it('goes to the end that was asked for last', async () => {
      analyzer.takes = { rows: 50 };
      selectNeighbour(1);
      await pass(10);
      selectNeighbour(Infinity);
      selectNeighbour(-Infinity);
      await pass(1000);
      expect(decode.selected.value?.number).toBe(2);
    });

    it('does not turn back from a frame the filter hides before the first or after the last match', async () => {
      setFilter('every 5');
      await pass(1000);
      selectFrame(3);
      await pass(0);
      selectNeighbour(-1);
      await pass(0);
      expect(decode.selected.value?.number).toBe(3);
      selectFrame(12);
      await pass(0);
      selectNeighbour(1);
      await pass(0);
      expect(decode.selected.value?.number).toBe(12);
    });

    it('goes on from the end when a step comes before the analyzer has answered', async () => {
      analyzer.takes = { rows: 50 };
      selectNeighbour(1);
      await pass(10);
      selectNeighbour(Infinity);
      selectNeighbour(-1);
      await pass(1000);
      expect(decode.selected.value?.number).toBe(10);
    });

    it('does nothing at an end of the list, and says so', async () => {
      selectNeighbour(Infinity);
      await pass(0);
      expect(decode.selected.value).toMatchObject({ number: 12, hasNext: false });
      const before = decode.selected.value;
      selectNeighbour(1);
      await pass(0);
      expect(decode.selected.value).toEqual(before);
      arrive(2);
      await opened();
      expect(decode.selected.value).toMatchObject({ number: 12, hasNext: true });
    });

    it('goes on from a new filter', async () => {
      setFilter('every 3');
      await pass(0);
      expect(decode.selected.value).toMatchObject({ number: 6, index: 1, hasNext: true });
      selectNeighbour(1);
      await pass(0);
      expect(decode.selected.value?.number).toBe(9);
    });
  });

  describe('findAddresses', () => {
    const wpan = (filter: string) => ({
      label: filter,
      start: 0,
      length: 0,
      view: 0,
      reference: null,
      filter,
      children: [],
    });
    const EUI64 = '02:00:00:00:00:00:0b:02';
    let filters: string[];

    /** Frame 5 goes from 0x0400 to `to`, and only frame 2 tells the EUI64 of 0x0800. */
    function network(to = '0x0800', knows = true): void {
      const { rows, frame } = analyzer;
      analyzer.rows = async (filter, from, count) => {
        const answer = await rows(
          filter.startsWith('wpan.') ? 'frame.number == 2' : filter,
          from,
          count,
        );
        if (!filter.startsWith('wpan.')) return answer;
        filters.push(filter);
        return knows && filter.includes('0x0800') ? answer : { matched: 0, from: 0, rows: [] };
      };
      analyzer.frame = async (number) => ({
        ...(await frame(number)),
        fields:
          number === 2
            ? [wpan('wpan.src16 == 0x0800'), wpan(`wpan.src64 == ${EUI64}`)]
            : [
                wpan('wpan.dst_pan == 0x1234'),
                wpan(`wpan.dst16 == ${to}`),
                wpan('wpan.src16 == 0x0400'),
                wpan('wpan.src64 == 02:00:00:00:00:00:0a:01'),
              ],
      });
    }
    async function select(): Promise<void> {
      arrive(9);
      await pass(0);
      selectFrame(5);
      await pass(0);
    }
    beforeEach(() => {
      filters = [];
    });

    it('learns the other address of a device from another frame of the same network', async () => {
      network();
      await select();
      expect(filters).toEqual([]);
      expect(decode.selected.value?.addresses).toBeNull();
      findAddresses();
      await pass(0);
      expect(filters).toEqual([
        'wpan.src16 == 0x0800 and wpan.src64 and (wpan.dst_pan == 0x1234 or wpan.src_pan == 0x1234)',
      ]);
      expect(decode.selected.value?.addresses).toEqual({
        pan: '0x1234',
        sender: { short: '0x0400', long: '02:00:00:00:00:00:0a:01' },
        receiver: { short: '0x0800', long: EUI64 },
      });
    });

    it('leaves out what no frame tells', async () => {
      network('0x0800', false);
      await select();
      findAddresses();
      await pass(0);
      expect(decode.selected.value?.addresses?.receiver).toEqual({ short: '0x0800', long: null });
    });

    it('does not ask about a broadcast', async () => {
      network('0xffff');
      await select();
      findAddresses();
      await pass(0);
      expect(filters).toEqual([]);
      expect(decode.selected.value?.addresses?.receiver).toEqual({ short: '0xffff', long: null });
    });

    it('works when asked together with the selection', async () => {
      network();
      arrive(9);
      await pass(0);
      selectFrame(5);
      findAddresses();
      await pass(0);
      expect(decode.selected.value?.addresses?.receiver.long).toBe(EUI64);
    });

    it('forgets them with the next frame selected', async () => {
      network();
      await select();
      findAddresses();
      await pass(0);
      selectFrame(6);
      await pass(0);
      expect(decode.selected.value).toMatchObject({ number: 6, addresses: null });
    });
  });

  describe('workingFilter', () => {
    it('is the typed filter, or the last one that worked while that has a problem', async () => {
      arrive(9);
      await pass(0);
      setFilter('every 3');
      await pass(0);
      expect(workingFilter()).toBe('every 3');
      setFilter('nonsense');
      await pass(0);
      expect(workingFilter()).toBe('every 3');
    });
  });
});
