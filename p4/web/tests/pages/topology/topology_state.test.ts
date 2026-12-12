import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TopologyResult, TopologyRouter } from '../../../src/api/types';
import { layout } from '../../../src/pages/topology/layout';
import { buildModel, nameOf } from '../../../src/pages/topology/names';
import { LAST_KEY, progressView } from '../../../src/pages/topology/scan_logic';
import {
  clearKept,
  closeDevice,
  leavePage,
  lit,
  load,
  mapLayout,
  model,
  openDevice,
  openPage,
  resetTopology,
  setFilter,
  setFocused,
  setHover,
  setQuery,
  showLast,
  topologyState,
} from '../../../src/pages/topology/topology_state';
import { status } from '../../../src/state/board';
import { B, R, routers } from './fixtures';
import {
  AT_9_41,
  advance,
  DETACHED,
  type FakeBoard,
  installStorage,
  NOW,
  savedJson,
  scan,
  startHarness,
  stopHarness,
  storageWith,
} from './harness';

// buildModel and layout are counted, not replaced: the model must be built once per result, the layout only when the
// result or a name changes.
vi.mock('../../../src/pages/topology/names', async (actual) => {
  const mod = await actual<typeof import('../../../src/pages/topology/names')>();
  return { ...mod, buildModel: vi.fn(mod.buildModel) };
});
vi.mock('../../../src/pages/topology/layout', async (actual) => {
  const mod = await actual<typeof import('../../../src/pages/topology/layout')>();
  return { ...mod, layout: vi.fn(mod.layout) };
});

const GET = 'GET /device/topology';
const POST = 'POST /device/topology';
const NAMES = 'GET /device/names';
const RUNNING = scan({ state: 'running', progress: {} });
const done = (result: TopologyResult, age = 0) => scan({ state: 'done', age_s: age, result });

const s = topologyState;
let board: FakeBoard;

/** R without router 23 (0x5c00) and its children. */
/** R with a router that has no numeric router_id: it cannot become a model. */
const unreadable: TopologyResult = (() => {
  const list = routers();
  delete (list[0] as Partial<TopologyRouter>).router_id;
  return { ...R, routers: list };
})();

const withoutRouter23: TopologyResult = {
  ...R,
  routers: routers().filter((r) => r.router_id !== 23),
};

/** The board device of the shown result. */
const boardDevice = () => model.value?.devices.find((d) => d.thisBoard);

/** Opens the page and starts a scan that the board says is running. */
async function startScan(): Promise<void> {
  await openPage();
  board.answer(GET, RUNNING);
  await load();
}

beforeEach(() => {
  board = startHarness();
  vi.mocked(buildModel).mockClear();
  vi.mocked(layout).mockClear();
});
afterEach(() => {
  stopHarness();
});

describe('topology_state', () => {
  describe('openPage', () => {
    describe('On no saved result and an idle board', () => {
      it('shows the start view with an empty note', async () => {
        await openPage();
        expect(s.view.value).toBe('start');
        expect(s.note.value).toBe('');
      });

      it('sends one GET /device/topology and one GET /device/names, and no POST', async () => {
        await openPage();
        expect(board.count(GET)).toBe(1);
        expect(board.count(NAMES)).toBe(1);
        expect(board.count(POST)).toBe(0);
      });
    });

    describe('On a saved result', () => {
      it('keeps it as the last result', async () => {
        storageWith(R);
        await openPage();
        expect(s.last.value).toEqual({ savedAt: AT_9_41, result: R });
      });
    });

    describe('On a board whose "done" result is newer than the saved one', () => {
      it("takes the board's as the last result and does not write it to the storage", async () => {
        const store = storageWith(R);
        board.queue(GET, done(B, 60));
        await openPage();
        expect(s.last.value).toEqual({ savedAt: NOW - 60_000, result: B });
        expect(store.items.get(LAST_KEY)).toBe(savedJson(R, AT_9_41));
      });
    });

    describe('On a board that is running', () => {
      it('shows the loading view and polls once a second: 11 GETs in 10 s, never a POST', async () => {
        board.answer(GET, RUNNING);
        await openPage();
        expect(s.view.value).toBe('loading');
        await advance(10_000);
        expect(board.count(GET)).toBe(11);
        expect(board.count(POST)).toBe(0);
      });
    });

    describe('On a GET that fails or is not 200', () => {
      it.each([
        ['dropped', 'drop' as const],
        ['answered 503', { status: 503, body: { error: 'busy' } }],
      ])('shows the start view with the saved result and an empty note (%s)', async (_, answer) => {
        storageWith(R);
        board.queue(GET, answer);
        await openPage();
        expect(s.view.value).toBe('start');
        expect(s.last.value).toEqual({ savedAt: AT_9_41, result: R });
        expect(s.note.value).toBe('');
      });
    });

    describe('On a board state "failed"', () => {
      it('shows the start view with an empty note', async () => {
        board.queue(GET, scan({ state: 'failed', error: 'busy', age_s: 3 }));
        await openPage();
        expect(s.view.value).toBe('start');
        expect(s.note.value).toBe('');
      });
    });

    describe('On /device/names answering with a hostname', () => {
      it('names the board by it in the model', async () => {
        storageWith(R);
        board.queue(NAMES, { status: 200, body: { hostname: 'otbr', hostname_live: 'otbr-hall' } });
        await openPage();
        showLast();
        const d = boardDevice();
        expect(d && model.value && nameOf(model.value, d)).toBe('otbr-hall');
      });
    });

    describe('On /device/names failing', () => {
      it('keeps "This border router" and shows no error', async () => {
        storageWith(R);
        board.queue(NAMES, 'drop');
        await openPage();
        showLast();
        const d = boardDevice();
        expect(d && model.value && nameOf(model.value, d)).toBe('This border router');
        expect(s.note.value).toBe('');
      });
    });

    describe('On a storage that throws', () => {
      it('sets storageOk false and has no last result', async () => {
        installStorage({ [LAST_KEY]: savedJson(R, AT_9_41) }, 'throws');
        await openPage();
        expect(s.storageOk.value).toBe(false);
        expect(s.last.value).toBeNull();
      });

      it('a Load afterwards still shows its result', async () => {
        installStorage({}, 'throws');
        await openPage();
        board.queue(POST, done(R));
        await load();
        expect(s.view.value).toBe('loaded');
        expect(s.shown.value?.stored.result).toEqual(R);
      });
    });

    describe('On a saved result that cannot become a model (a router without a numeric router_id)', () => {
      it('has no last result', async () => {
        const list = routers();
        delete (list[0] as Partial<TopologyRouter>).router_id;
        storageWith({ ...R, routers: list });
        await openPage();
        expect(s.last.value).toBeNull();
      });
    });

    describe('On a saved result that is damaged but readable (a router without links, a child that is null)', () => {
      it('keeps it as the last result, and Show last result shows it', async () => {
        const list = routers();
        delete (list[0] as Partial<TopologyRouter>).links;
        (list[1] as TopologyRouter).children?.push(null as never);
        storageWith({ ...R, routers: list });
        await openPage();
        expect(s.last.value?.savedAt).toBe(AT_9_41);
        showLast();
        expect(s.view.value).toBe('loaded');
        expect(model.value?.devices.length).toBeGreaterThan(0);
      });
    });

    describe('On a second visit with a result on screen', () => {
      async function visitTwice() {
        storageWith(R);
        await openPage();
        showLast();
        setFilter('routers');
        setQuery('kitchen');
        openDevice('r9');
        closeDevice();
        const shown = s.shown.value;
        leavePage();
        await openPage();
        return shown;
      }

      it('keeps the view, the result, the filter, the search text and the selection', async () => {
        const shown = await visitTwice();
        expect(s.view.value).toBe('loaded');
        expect(s.shown.value).toBe(shown);
        expect(s.filter.value).toBe('routers');
        expect(s.query.value).toBe('kitchen');
        expect(s.selected.value).toBe('r9');
      });

      it('reads the scan state once', async () => {
        await visitTwice();
        await advance(10_000);
        expect(board.count(GET)).toBe(2);
        expect(board.count(POST)).toBe(0);
      });
    });

    describe('On a second call while a scan runs', () => {
      it('polls as one poll does: one GET a second', async () => {
        await startScan();
        await openPage();
        await openPage();
        await advance(3_000);
        expect(board.count(GET)).toBe(4);
        expect(board.count(POST)).toBe(1);
      });
    });

    describe('On a second visit with a result on screen and a Load before the open GET answers "running"', () => {
      it('keeps the Elapsed count and one GET a second', async () => {
        storageWith(R);
        await openPage();
        showLast();
        leavePage();
        board.queue(GET, { status: 200, body: { state: 'running', progress: {} }, delayMs: 500 });
        board.answer(GET, RUNNING);
        const opening = openPage();
        await load();
        await advance(3_000);
        await opening;
        expect(s.elapsed.value).toBe('Elapsed: 3 s');
        expect(board.count(GET)).toBe(1 + 1 + 3);
      });
    });

    describe('On a second visit while the scan it left still runs', () => {
      it('shows the loading view and polls again; no POST', async () => {
        await startScan();
        leavePage();
        await advance(5_000);
        const before = board.count(GET);
        await openPage();
        expect(s.view.value).toBe('loading');
        await advance(2_000);
        expect(board.count(GET)).toBe(before + 3);
        expect(board.count(POST)).toBe(1);
      });
    });

    describe('On a second visit after the scan it left has ended ("done")', () => {
      it('saves the result and shows it live, as a polled result', async () => {
        const store = installStorage();
        await startScan();
        leavePage();
        board.answer(GET, done(R, 300));
        await advance(5_000);
        await openPage();
        expect(s.view.value).toBe('loaded');
        expect(s.shown.value?.live).toBe(true);
        expect(store.items.get(LAST_KEY)).toBe(savedJson(R, NOW + 5_000 - 300_000));
      });
    });

    describe('On a second visit after the scan it left was interrupted ("idle")', () => {
      it('shows the start view with the interrupted text', async () => {
        await startScan();
        leavePage();
        board.answer(GET, scan({ state: 'idle' }));
        await openPage();
        expect(s.view.value).toBe('start');
        expect(s.note.value).toBe('The scan was interrupted (the board restarted). Load again.');
      });
    });

    describe('On a second visit after the scan it left failed', () => {
      it("shows the start view with that failure's text", async () => {
        await startScan();
        leavePage();
        board.answer(GET, scan({ state: 'failed', error: 'no_memory' }));
        await openPage();
        expect(s.view.value).toBe('start');
        expect(s.note.value).toBe('The board ran out of memory for the scan');
      });
    });
  });

  describe('load', () => {
    describe('On a call', () => {
      it('shows the loading view with "Finding routers…" at once and sends one POST', async () => {
        await openPage();
        const pending = load();
        expect(s.view.value).toBe('loading');
        expect(progressView(s.progress.value).text).toBe('Finding routers…');
        await pending;
        expect(board.count(POST)).toBe(1);
      });

      it('sends no GET for 999 ms, one at 1000 ms and one each second after', async () => {
        await startScan();
        expect(board.count(GET)).toBe(1);
        await advance(999);
        expect(board.count(GET)).toBe(1);
        await advance(1);
        expect(board.count(GET)).toBe(2);
        await advance(1_000);
        expect(board.count(GET)).toBe(3);
        await advance(1_000);
        expect(board.count(GET)).toBe(4);
      });
    });

    describe('On a call while a scan is followed', () => {
      it('sends nothing', async () => {
        await startScan();
        const sent = board.log.length;
        await load();
        expect(board.log.length).toBe(sent);
      });
    });

    describe('On a call while the gate says Thread cannot scan', () => {
      it('sends nothing', async () => {
        await openPage();
        status.value = DETACHED;
        const sent = board.log.length;
        await load();
        expect(board.log.length).toBe(sent);
        expect(s.view.value).toBe('start');
      });
    });

    describe('On a hidden tab', () => {
      it('keeps polling', async () => {
        Object.defineProperty(document, 'hidden', { value: true, configurable: true });
        await startScan();
        await advance(3_000);
        expect(board.count(GET)).toBe(4);
      });
    });

    describe('On a result arriving while a device is selected', () => {
      it('keeps the selection when its device still exists, else clears it and the kept device', async () => {
        await openPage();
        board.queue(POST, done(R), done(R), done(withoutRouter23));
        await load();
        openDevice('r9');
        await load();
        expect(s.selected.value).toBe('r9');
        expect(s.kept.value).toBe('r9');
        openDevice('r23');
        closeDevice();
        await load();
        expect(s.selected.value).toBeNull();
        expect(s.kept.value).toBeNull();
      });
    });

    describe('On 202, and on 200, with a state', () => {
      it.each([202, 200])("follows it as the POST's own reply (%i)", async (code) => {
        await openPage();
        board.queue(POST, { status: code, body: { state: 'done', age_s: 600, result: R } });
        await load();
        expect(s.view.value).toBe('loaded');
        expect(s.shown.value?.live).toBe(false);
      });
    });

    describe('On "done" arriving by polling', () => {
      it('saves the result with its time, shows it as live, and stops polling', async () => {
        const store = installStorage();
        await startScan();
        board.queue(GET, done(R, 20));
        await advance(1_000);
        expect(store.items.get(LAST_KEY)).toBe(savedJson(R, NOW + 1_000 - 20_000));
        expect(s.view.value).toBe('loaded');
        expect(s.shown.value?.live).toBe(true);
        const polls = board.count(GET);
        await advance(10_000);
        expect(board.count(GET)).toBe(polls);
      });
    });

    describe('On the POST answered "done" with age_s 5, and with age_s 600', () => {
      it.each([
        [5, true],
        [600, false],
      ])('shows it live, and as a saved result (age_s %i)', async (age, live) => {
        await openPage();
        board.queue(POST, done(R, age));
        await load();
        expect(s.shown.value).toEqual({ stored: { savedAt: NOW - age * 1000, result: R }, live });
      });
    });

    describe('On "failed" with "stopped"', () => {
      it('shows the start view with its text and leaves the last result and the storage untouched', async () => {
        const store = storageWith(R);
        await startScan();
        board.queue(GET, scan({ state: 'failed', error: 'stopped' }));
        await advance(1_000);
        expect(s.view.value).toBe('start');
        expect(s.note.value).toBe('The scan stopped: the Thread network went down');
        expect(s.last.value).toEqual({ savedAt: AT_9_41, result: R });
        expect(store.items.get(LAST_KEY)).toBe(savedJson(R, AT_9_41));
      });
    });

    describe('On 409 with "mode SNIFFER"', () => {
      it('shows the start view with "The Thread network isn\'t running (mode SNIFFER)" and does not poll', async () => {
        await openPage();
        board.queue(POST, { status: 409, body: { error: 'conflict', detail: 'mode SNIFFER' } });
        await load();
        expect(s.view.value).toBe('start');
        expect(s.note.value).toBe("The Thread network isn't running (mode SNIFFER)");
        await advance(10_000);
        expect(board.count(GET)).toBe(1);
      });
    });

    describe('On 503', () => {
      const REFUSED = {
        status: 503,
        body: { error: 'unavailable', detail: 'Thread is not running' },
      };

      it('refreshes the board status', async () => {
        await openPage();
        board.queue(POST, REFUSED);
        await load();
        expect(board.count('GET /device/status')).toBe(1);
      });

      it("has an empty note when the gate line then explains it, else the refusal's text", async () => {
        await openPage();
        board.queue(POST, REFUSED, REFUSED);
        await load();
        expect(s.view.value).toBe('start');
        expect(s.note.value).toBe('Thread is not running');
        board.queue('GET /device/status', { status: 200, body: DETACHED });
        await load();
        expect(s.view.value).toBe('start');
        expect(s.note.value).toBe('');
      });
    });

    describe('On no answer to the POST', () => {
      it('shows the start view with the no-answer text of errorMessage()', async () => {
        await openPage();
        board.queue(POST, 'drop');
        await load();
        expect(s.view.value).toBe('start');
        expect(s.note.value).toBe(
          'No answer from the board (the connection was closed or it is rebooting).',
        );
      });
    });

    describe('On every GET dropped', () => {
      async function dropAll() {
        await openPage();
        board.answer(GET, 'drop');
        await load();
      }

      it('gives up at the fifth failure, 31 s after the POST, with "The board stopped answering. Load again when it\'s back."', async () => {
        await dropAll();
        await advance(30_999);
        expect(s.view.value).toBe('loading');
        await advance(1);
        expect(s.view.value).toBe('start');
        expect(s.note.value).toBe("The board stopped answering. Load again when it's back.");
      });

      it('has sent 6 GETs counting the one at page open (5 polls) and sends none in the next 60 s', async () => {
        await dropAll();
        await advance(31_000);
        expect(board.count(GET)).toBe(6);
        await advance(60_000);
        expect(board.count(GET)).toBe(6);
      });
    });

    describe('On four dropped GETs and then answers', () => {
      it('still shows the loading view at 31 s and the result 1 s later', async () => {
        await openPage();
        board.queue(GET, 'drop', 'drop', 'drop', 'drop', RUNNING, done(R));
        await load();
        await advance(31_000);
        expect(s.view.value).toBe('loading');
        await advance(1_000);
        expect(s.view.value).toBe('loaded');
        expect(s.shown.value?.stored.result).toEqual(R);
      });
    });

    describe('On a GET answering "idle" mid-scan', () => {
      it('shows the interrupted text and stops polling', async () => {
        await openPage();
        board.queue(GET, RUNNING, scan({ state: 'idle' }));
        await load();
        await advance(2_000);
        expect(s.view.value).toBe('start');
        expect(s.note.value).toBe('The scan was interrupted (the board restarted). Load again.');
        await advance(10_000);
        expect(board.count(GET)).toBe(3);
      });
    });

    describe('On a Load after a give-up, with its first poll failing', () => {
      it('goes on polling (the failure count started at 0)', async () => {
        await openPage();
        board.answer(GET, 'drop');
        await load();
        await advance(31_000);
        expect(s.note.value).toBe("The board stopped answering. Load again when it's back.");
        await load();
        await advance(1_000);
        expect(s.view.value).toBe('loading');
        const polls = board.count(GET);
        await advance(2_000);
        expect(board.count(GET)).toBe(polls + 1);
      });
    });

    describe('On a "done" whose result cannot become a model, as the POST\'s own reply and by polling', () => {
      async function expectUntouched(store: ReturnType<typeof storageWith>, gets: number) {
        expect(s.view.value).toBe('start');
        expect(s.note.value).toBe('');
        expect(store.items.get(LAST_KEY)).toBe(savedJson(R, AT_9_41));
        await advance(10_000);
        expect(board.count(GET)).toBe(gets);
        showLast();
        expect(s.shown.value).toEqual({ stored: { savedAt: AT_9_41, result: R }, live: false });
      }

      it('shows the start view with an empty note, saves nothing and keeps the saved result (POST reply)', async () => {
        const store = storageWith(R);
        await openPage();
        board.queue(POST, done(unreadable));
        await load();
        await expectUntouched(store, 1);
      });

      it('shows the start view with an empty note, saves nothing and keeps the saved result (polled)', async () => {
        const store = storageWith(R);
        await startScan();
        board.queue(GET, done(unreadable));
        await advance(1_000);
        await expectUntouched(store, 2);
      });
    });

    describe('On a result the storage refuses', () => {
      it('still shows it', async () => {
        const store = installStorage({}, 'full');
        await openPage();
        board.queue(POST, done(R));
        await load();
        expect(s.view.value).toBe('loaded');
        expect(s.shown.value?.stored.result).toEqual(R);
        expect(store.items.has(LAST_KEY)).toBe(false);
      });
    });
  });

  describe('leavePage', () => {
    describe('On a followed scan', () => {
      it('sends no GET afterwards; an answer that arrives later changes nothing', async () => {
        await startScan();
        board.queue(GET, {
          status: 200,
          body: { state: 'done', age_s: 0, result: R },
          delayMs: 2_000,
        });
        await advance(1_000);
        expect(board.count(GET)).toBe(2);
        leavePage();
        await advance(10_000);
        expect(board.count(GET)).toBe(2);
        expect(s.view.value).toBe('loading');
        expect(s.shown.value).toBeNull();
      });
    });

    describe('On an open dialog', () => {
      it('closes it; the selection stays', async () => {
        storageWith(R);
        await openPage();
        showLast();
        openDevice('r9');
        leavePage();
        expect(s.dialogOpen.value).toBe(false);
        expect(s.selected.value).toBe('r9');
      });
    });

    describe('On a hovered and a focus-lit node', () => {
      it('forgets both; the kept device stays lit', async () => {
        storageWith(R);
        await openPage();
        showLast();
        openDevice('r9');
        closeDevice();
        setHover('r23');
        setFocused('r40');
        leavePage();
        expect([s.hover.value, s.focused.value]).toEqual([null, null]);
        expect(lit.value.device).toBe('r9');
      });
    });
  });

  describe('setFilter, setQuery', () => {
    describe('On a filter, and on a search text', () => {
      it('sets it; the model is the same object', async () => {
        storageWith(R);
        await openPage();
        showLast();
        const before = model.value;
        setFilter('sleepy');
        setQuery('0x5c01');
        expect(s.filter.value).toBe('sleepy');
        expect(s.query.value).toBe('0x5c01');
        expect(model.value).toBe(before);
      });
    });
  });

  describe('resetTopology', () => {
    describe('On a page with a result, a filter and a followed scan', () => {
      it('puts every signal back to its first value and stops the poll', async () => {
        storageWith(R);
        board.queue(NAMES, { status: 200, body: { hostname: 'otbr' } });
        await openPage();
        showLast();
        setFilter('end');
        setQuery('x');
        openDevice('r9');
        board.answer(GET, RUNNING);
        await load();
        await advance(1_000);
        installStorage({}, 'throws');
        const polls = board.count(GET);
        resetTopology();
        expect({
          view: s.view.value,
          note: s.note.value,
          last: s.last.value,
          shown: s.shown.value,
          progress: s.progress.value,
          elapsed: s.elapsed.value,
          names: s.names.value,
          storageOk: s.storageOk.value,
          boardName: s.boardName.value,
          filter: s.filter.value,
          query: s.query.value,
          selected: s.selected.value,
          dialogOpen: s.dialogOpen.value,
          kept: s.kept.value,
          model: model.value,
          mapLayout: mapLayout.value,
        }).toEqual({
          view: 'none',
          note: '',
          last: null,
          shown: null,
          progress: undefined,
          elapsed: '',
          names: {},
          storageOk: true,
          boardName: null,
          filter: 'all',
          query: '',
          selected: null,
          dialogOpen: false,
          kept: null,
          model: null,
          mapLayout: null,
        });
        await advance(10_000);
        expect(board.count(GET)).toBe(polls);
      });
    });
  });

  describe('openDevice', () => {
    beforeEach(async () => {
      storageWith(R);
      await openPage();
      showLast();
    });

    describe('On a known device id', () => {
      it('selects it, marks the dialog open and keeps it as the lit device', () => {
        openDevice('r23');
        expect(s.selected.value).toBe('r23');
        expect(s.dialogOpen.value).toBe(true);
        expect(s.kept.value).toBe('r23');
      });
    });

    describe('On an unknown id', () => {
      it('changes nothing', () => {
        openDevice('r9');
        closeDevice();
        openDevice('r77');
        expect(s.selected.value).toBe('r9');
        expect(s.dialogOpen.value).toBe(false);
        expect(s.kept.value).toBe('r9');
      });
    });
  });

  describe('closeDevice', () => {
    describe('On an open dialog', () => {
      it('marks the dialog closed; the selection and the kept device stay', async () => {
        storageWith(R);
        await openPage();
        showLast();
        openDevice('r9');
        closeDevice();
        expect(s.dialogOpen.value).toBe(false);
        expect(s.selected.value).toBe('r9');
        expect(s.kept.value).toBe('r9');
      });
    });

    describe('On a close while a node is focus-lit', () => {
      it('clears the focus lighting; the kept device is lit', async () => {
        storageWith(R);
        await openPage();
        showLast();
        openDevice('r23');
        setFocused('r9');
        closeDevice();
        expect(s.focused.value).toBeNull();
        expect(lit.value.device).toBe('r23');
      });
    });
  });

  describe('setHover', () => {
    describe('On an id, and on null', () => {
      it('sets the signal; lit follows litId', async () => {
        storageWith(R);
        await openPage();
        showLast();
        openDevice('r23');
        setFocused('r34');
        setHover('r9');
        expect(s.hover.value).toBe('r9');
        expect(lit.value.device).toBe('r9');
        setHover(null);
        expect(s.hover.value).toBeNull();
        expect(lit.value.device).toBe('r34');
      });
    });
  });

  describe('setFocused', () => {
    describe('On an id, and on null', () => {
      it('sets the signal; lit follows litId', async () => {
        storageWith(R);
        await openPage();
        showLast();
        openDevice('r23');
        setFocused('r9');
        expect(s.focused.value).toBe('r9');
        expect(lit.value.device).toBe('r9');
        setFocused(null);
        expect(s.focused.value).toBeNull();
        expect(lit.value.device).toBe('r23');
      });
    });
  });

  describe('clearKept', () => {
    describe('On a kept device', () => {
      it('forgets it; the selection stays', async () => {
        storageWith(R);
        await openPage();
        showLast();
        openDevice('r9');
        closeDevice();
        clearKept();
        expect(s.kept.value).toBeNull();
        expect(s.selected.value).toBe('r9');
      });
    });

    describe('On a kept device and a focus-lit node', () => {
      it('forgets both; nothing is dimmed; the selection stays', async () => {
        storageWith(R);
        await openPage();
        showLast();
        openDevice('r23');
        closeDevice();
        setFocused('r9');
        clearKept();
        expect(s.kept.value).toBeNull();
        expect(s.focused.value).toBeNull();
        expect(lit.value.all).toBe(true);
        expect(s.selected.value).toBe('r23');
      });
    });
  });

  describe('showLast', () => {
    describe('On a last result', () => {
      it('shows it as a saved result without a request', async () => {
        storageWith(R);
        await openPage();
        const sent = board.log.length;
        showLast();
        expect(s.view.value).toBe('loaded');
        expect(s.shown.value).toEqual({ stored: { savedAt: AT_9_41, result: R }, live: false });
        expect(board.log.length).toBe(sent);
      });
    });
  });

  describe('model', () => {
    beforeEach(async () => {
      storageWith(R);
      await openPage();
      vi.mocked(buildModel).mockClear();
      vi.mocked(layout).mockClear();
      showLast();
    });

    describe('On a new result', () => {
      it('is built once', () => {
        const first = model.value;
        expect(model.value).toBe(first);
        expect(mapLayout.value).not.toBeNull();
        expect(buildModel).toHaveBeenCalledTimes(1);
      });
    });

    describe('On a nickname saved, and on the board name arriving', () => {
      it('is rebuilt, and the layout with it', () => {
        const first = model.value;
        const firstLayout = mapLayout.value;
        s.names.value = { d61a7c03f4e2b918: 'Hall light' };
        const named = model.value;
        expect(named).not.toBe(first);
        expect(mapLayout.value).not.toBe(firstLayout);
        s.boardName.value = 'otbr-hall';
        expect(model.value).not.toBe(named);
        expect(mapLayout.value?.labels.r34?.lines.join(' ')).toContain('otbr-hall');
        expect(layout).toHaveBeenCalledTimes(3);
      });
    });

    describe('On a change of the filter, the search text, the selection or the kept device', () => {
      it('is the same object, and layout() is not called again', () => {
        const first = model.value;
        expect(mapLayout.value).not.toBeNull();
        setFilter('routers');
        setQuery('kitchen');
        openDevice('r9');
        clearKept();
        expect(model.value).toBe(first);
        expect(mapLayout.value).not.toBeNull();
        expect(layout).toHaveBeenCalledTimes(1);
      });
    });
  });
});
