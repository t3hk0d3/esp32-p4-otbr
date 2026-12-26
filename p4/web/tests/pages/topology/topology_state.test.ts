import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { threadErrorMessage } from '../../../src/api/thread';
import type { TopologyResult, TopologyRouter } from '../../../src/api/types';
import { PING_NO_ANSWER, pingSummary } from '../../../src/pages/topology/dialog_logic';
import { layout } from '../../../src/pages/topology/layout';
import { buildModel, nameOf } from '../../../src/pages/topology/names';
import { LAST_KEY, NAMES_KEY, progressView } from '../../../src/pages/topology/scan_logic';
import {
  clearKept,
  closeDevice,
  currentVisit,
  dialog,
  leavePage,
  lit,
  load,
  mapLayout,
  model,
  openDevice,
  openPage,
  ping,
  resetTopology,
  saveRename,
  setFilter,
  setFocused,
  setHover,
  setQuery,
  showLast,
  showOnMap,
  startRename,
  toggleInternal,
  toggleRaw,
  topologyState,
} from '../../../src/pages/topology/topology_state';
import { status } from '../../../src/state/board';
import { locked } from '../../../src/state/lock';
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

    describe('On a second visit whose GET answers "running" while a dialog is open', () => {
      it('shows the loading view and closes the dialog', async () => {
        storageWith(R);
        await openPage();
        showLast();
        leavePage();
        board.queue(GET, { status: 200, body: { state: 'running', progress: {} }, delayMs: 500 });
        board.answer(GET, RUNNING);
        const opening = openPage();
        openDevice('r9');
        await advance(500);
        await opening;
        expect(s.view.value).toBe('loading');
        expect(s.dialogOpen.value).toBe(false);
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
      it('saves the result and shows it as a polled result, but not as a scan of this visit', async () => {
        const store = installStorage();
        await startScan();
        leavePage();
        board.answer(GET, done(R, 300));
        await advance(5_000);
        await openPage();
        expect(s.view.value).toBe('loaded');
        expect(s.shown.value?.live).toBe(true);
        // It ended while the page was away: no visit owns it, so it never names router IDs.
        expect(s.shown.value?.visit).toBeNull();
        expect(store.items.get(LAST_KEY)).toBe(savedJson(R, NOW + 5_000 - 300_000));
      });

      it('stamps a scan that ends while this visit follows it with the visit', async () => {
        await startScan();
        leavePage();
        board.queue(GET, scan({ state: 'running', progress: {} }));
        await openPage();
        board.answer(GET, done(R, 0));
        await advance(2_000);
        expect(s.view.value).toBe('loaded');
        expect(s.shown.value?.visit).toBe(currentVisit());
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

    describe('On a new result while a node is hovered (a Load started from the keyboard)', () => {
      it('dims nothing by that stale hover: everything is lit', async () => {
        storageWith(R);
        await openPage();
        showLast();
        setHover('r23');
        board.queue(POST, done(R));
        await load();
        expect(s.hover.value).toBeNull();
        expect(lit.value.all).toBe(true);
      });
    });

    describe('On a new result without the hovered and the focus-lit device', () => {
      it('lights the kept device', async () => {
        storageWith(R);
        await openPage();
        showLast();
        openDevice('r9');
        closeDevice();
        setHover('r23');
        setFocused('c23553');
        board.queue(POST, done(withoutRouter23));
        await load();
        expect(lit.value.device).toBe('r9');
      });
    });

    describe('On the view moving to loading with a dialog open', () => {
      it('closes the dialog; the selection and the kept device stay', async () => {
        storageWith(R);
        await openPage();
        showLast();
        openDevice('r9');
        board.answer(GET, RUNNING);
        board.queue(POST, RUNNING);
        void load();
        expect(s.view.value).toBe('loading');
        expect(s.dialogOpen.value).toBe(false);
        expect([s.selected.value, s.kept.value]).toEqual(['r9', 'r9']);
        await advance();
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
        expect(s.shown.value).toEqual({
          stored: { savedAt: NOW - age * 1000, result: R },
          live,
          visit: currentVisit(),
        });
      });

      it('stamps the result with the visit it was shown in; leaving the page makes it another visit', async () => {
        await openPage();
        board.queue(POST, done(R, 0));
        await load();
        expect(s.shown.value?.visit).toBe(currentVisit());
        const seen = s.shown.value?.visit;
        leavePage();
        expect(currentVisit()).not.toBe(seen);
        expect(s.shown.value?.visit).toBe(seen);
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

    describe('On a session that ends during the scan', () => {
      const REFUSED = {
        status: 401,
        body: { error: 'unauthorized', detail: 'send a valid token' },
      };
      afterEach(() => {
        locked.value = false;
      });

      it('waits for the login without giving up, then shows the result at once', async () => {
        await openPage();
        board.answer(GET, REFUSED);
        await load();
        await advance(2_000);
        locked.value = true;
        await advance(2_000);
        const asked = board.count(GET);
        await advance(300_000);
        expect(board.count(GET)).toBe(asked);
        expect(s.view.value).toBe('loading');
        board.answer(GET, done(R));
        locked.value = false;
        await advance(0);
        expect(s.view.value).toBe('loaded');
      });

      it('a Load that is refused names the login, not the text for programs', async () => {
        await openPage();
        board.queue(POST, REFUSED);
        await load();
        expect(s.note.value).toBe('The board needs a login. Log in, then try again.');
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
        expect(s.note.value).toBe("The board's scan result could not be read. Load again.");
        expect(store.items.get(LAST_KEY)).toBe(savedJson(R, AT_9_41));
        await advance(10_000);
        expect(board.count(GET)).toBe(gets);
        showLast();
        expect(s.shown.value).toEqual({
          stored: { savedAt: AT_9_41, result: R },
          live: false,
          visit: currentVisit(),
        });
      }

      it('shows the start view with the note that it could not be read, saves nothing and keeps the saved result (POST reply)', async () => {
        const store = storageWith(R);
        await openPage();
        board.queue(POST, done(unreadable));
        await load();
        await expectUntouched(store, 1);
      });

      it('shows the start view with the note that it could not be read, saves nothing and keeps the saved result (polled)', async () => {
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

    describe('On a ping in flight and the rename form open', () => {
      beforeEach(async () => {
        storageWith(R);
        await openPage();
        showLast();
        openDevice('r34');
        startRename();
        board.queue('POST /ping', {
          status: 200,
          delayMs: 1_000,
          body: {
            error: 0,
            message: 'OK',
            result: { replies: [], statistics: { sent: 4, received: 4, loss_percent: 0 } },
          },
        });
        void ping('2001:db8:4a2:1::1');
        leavePage();
      });

      it('drops the late answer: the ping output stays empty', async () => {
        await advance(2_000);
        expect(dialog.ping.value).toBeNull();
      });

      it('closes the rename form', () => {
        expect(dialog.renaming.value).toBe(false);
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

    describe('On a device opened while a node is hovered, then a switch to another device', () => {
      it("lights the dialog's device both times", () => {
        setHover('r23');
        openDevice('r9');
        expect(lit.value.device).toBe('r9');
        openDevice('r40');
        expect(lit.value.device).toBe('r40');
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
        expect(s.shown.value).toEqual({
          stored: { savedAt: AT_9_41, result: R },
          live: false,
          visit: currentVisit(),
        });
        expect(board.log.length).toBe(sent);
      });
    });

    describe('On a call with a result shown, a node hovered and another focus-lit', () => {
      it('forgets both: nothing is dimmed', async () => {
        storageWith(R);
        await openPage();
        showLast();
        setHover('r23');
        setFocused('r40');
        showLast();
        expect([s.hover.value, s.focused.value]).toEqual([null, null]);
        expect(lit.value.all).toBe(true);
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
  describe('openDevice (the dialog)', () => {
    beforeEach(async () => {
      storageWith(R);
      await openPage();
      showLast();
    });

    /** Opens r9 and changes everything the dialog keeps: internal addresses, raw records, rename form, ping. */
    function dirty(): void {
      openDevice('r9');
      toggleInternal();
      toggleRaw();
      startRename();
      void ping('fdde:ad00:beef::ff:fe00:2400');
    }

    describe('On another device, or with the dialog closed', () => {
      it('hides the internal addresses, closes the raw records and the rename form, clears the ping', () => {
        for (const next of [
          () => openDevice('r23'),
          () => {
            closeDevice();
            openDevice('r9');
          },
        ]) {
          dirty();
          next();
          expect(dialog.showInternal.value).toBe(false);
          expect(dialog.rawOpen.value).toBe(false);
          expect(dialog.renaming.value).toBe(false);
          expect(dialog.ping.value).toBeNull();
        }
      });
    });

    describe('On the device the open dialog already shows', () => {
      it('keeps them as they are', () => {
        dirty();
        openDevice('r9');
        expect(dialog.showInternal.value).toBe(true);
        expect(dialog.rawOpen.value).toBe(true);
        expect(dialog.renaming.value).toBe(true);
        expect(dialog.ping.value?.address).toBe('fdde:ad00:beef::ff:fe00:2400');
      });
    });
  });

  describe('closeDevice (the dialog)', () => {
    describe('On an open dialog', () => {
      it('closes the rename form and clears the ping', async () => {
        storageWith(R);
        await openPage();
        showLast();
        openDevice('r9');
        startRename();
        void ping('fdde:ad00:beef::ff:fe00:2400');
        closeDevice();
        expect(dialog.renaming.value).toBe(false);
        expect(dialog.ping.value).toBeNull();
      });
    });
  });

  describe('startRename', () => {
    beforeEach(async () => {
      storageWith(R);
      await openPage();
      showLast();
    });

    describe('On a device that can be renamed', () => {
      it('opens the rename form', () => {
        openDevice('r40');
        startRename();
        expect(dialog.renaming.value).toBe(true);
      });
    });

    describe('On a stub', () => {
      it('does nothing', () => {
        openDevice('r55');
        startRename();
        expect(dialog.renaming.value).toBe(false);
      });
    });
  });

  describe('toggleInternal, toggleRaw', () => {
    describe('On a call, and on a second call', () => {
      it('shows the internal addresses (opens the raw records), then hides (closes) them', async () => {
        storageWith(R);
        await openPage();
        showLast();
        openDevice('r9');
        toggleInternal();
        toggleRaw();
        expect([dialog.showInternal.value, dialog.rawOpen.value]).toEqual([true, true]);
        toggleInternal();
        toggleRaw();
        expect([dialog.showInternal.value, dialog.rawOpen.value]).toEqual([false, false]);
      });
    });
  });

  describe('showOnMap', () => {
    describe('On an open dialog', () => {
      it('closes it; the device stays selected and kept', async () => {
        storageWith(R);
        await openPage();
        showLast();
        openDevice('r40');
        showOnMap();
        expect(s.dialogOpen.value).toBe(false);
        expect(s.selected.value).toBe('r40');
        expect(s.kept.value).toBe('r40');
      });
    });
  });

  describe('saveRename', () => {
    const named = () => {
      const d = model.value?.byId.get('r40');
      return d && model.value ? nameOf(model.value, d) : undefined;
    };

    async function renaming(
      mode: 'works' | 'throws' = 'works',
      names: Record<string, string> = {},
    ) {
      const store = installStorage(
        {
          [LAST_KEY]: savedJson(R, AT_9_41),
          ...(Object.keys(names).length ? { [NAMES_KEY]: JSON.stringify(names) } : {}),
        },
        mode,
      );
      await openPage();
      if (mode === 'throws') s.last.value = { savedAt: AT_9_41, result: R };
      showLast();
      openDevice('r40');
      startRename();
      return store;
    }

    describe('On " Hall light "', () => {
      it('stores "Hall light" under the ext address, closes the form, and the model names the device by it', async () => {
        const store = await renaming();
        saveRename(' Hall light ');
        expect(JSON.parse(store.items.get(NAMES_KEY) ?? '{}')).toEqual({
          dd0000000000a000: 'Hall light',
        });
        expect(dialog.renaming.value).toBe(false);
        expect(named()).toBe('Hall light');
      });
    });

    describe('On an empty name', () => {
      it('removes the nickname; the name falls back to "Unknown 0xa000"', async () => {
        const store = await renaming('works', { dd0000000000a000: 'Hall light' });
        expect(named()).toBe('Hall light');
        saveRename('  ');
        expect(store.items.has(NAMES_KEY)).toBe(false);
        expect(named()).toBe('Unknown 0xa000');
      });
    });

    describe('On a storage that throws', () => {
      it("still renames for the page's life", async () => {
        await renaming('throws');
        saveRename('Hall light');
        expect(dialog.renaming.value).toBe(false);
        expect(named()).toBe('Hall light');
      });
    });
  });

  describe('ping', () => {
    const PING = 'POST /ping';
    const ADDR = '2001:db8:4a2:1::1';
    const OTHER = 'fdde:ad00:beef::ff:fe00:8800';
    const reply = (received: number, delayMs = 0) => ({
      status: 200,
      delayMs,
      body: {
        error: 0,
        message: 'OK',
        result: {
          replies: [],
          statistics: { sent: 4, received, loss_percent: 100 - received * 25 },
        },
      },
    });
    const RESULT_3 = { replies: [], statistics: { sent: 4, received: 3, loss_percent: 25 } };
    const pingCall = () =>
      vi
        .mocked(fetch)
        .mock.calls.find(([path, init]) => path === '/ping' && init?.method === 'POST');

    beforeEach(async () => {
      storageWith(R);
      await openPage();
      showLast();
      openDevice('r34');
    });

    describe('On an address', () => {
      it('sends one POST /ping with {address, count: 4, size: 32} and a 10 s timeout, and shows "Pinging…"', async () => {
        board.queue(PING, reply(3, 20_000));
        void ping(ADDR);
        expect(dialog.ping.value).toEqual({
          address: ADDR,
          lines: ['Pinging…'],
          busy: true,
          error: false,
        });
        await advance();
        expect(board.count(PING)).toBe(1);
        const init = pingCall()?.[1];
        expect(JSON.parse(String(init?.body))).toEqual({ address: ADDR, count: 4, size: 32 });
        await advance(9_999);
        expect(init?.signal?.aborted).toBe(false);
        await advance(1);
        expect(init?.signal?.aborted).toBe(true);
        await advance(10_000);
      });
    });

    describe('On an answer with error 0', () => {
      it('shows the lines of pingSummary', async () => {
        board.queue(PING, reply(3));
        await ping(ADDR);
        expect(dialog.ping.value).toEqual({
          address: ADDR,
          lines: pingSummary(RESULT_3, false),
          busy: false,
          error: false,
        });
      });
    });

    describe('On an answer with an error', () => {
      it('shows its message, through threadErrorMessage()', async () => {
        board.queue(PING, {
          status: 200,
          body: { error: 7, message: 'InvalidArgs', result: null },
        });
        await ping(ADDR);
        expect(dialog.ping.value).toEqual({
          address: ADDR,
          lines: [
            threadErrorMessage({ ok: false, status: 200, error: 'ot_7', detail: 'InvalidArgs' }),
          ],
          busy: false,
          error: true,
        });
      });
    });

    describe('On no answer', () => {
      it('shows PING_NO_ANSWER', async () => {
        board.queue(PING, 'drop');
        await ping(ADDR);
        expect(dialog.ping.value?.lines).toEqual([PING_NO_ANSWER]);
        expect(dialog.ping.value?.error).toBe(true);
      });
    });

    describe('On a new ping, a device switch or a close before the answer', () => {
      it('ignores the older answer', async () => {
        board.queue(PING, reply(3, 1000), reply(1, 100));
        void ping(ADDR);
        void ping(OTHER);
        await advance(2000);
        expect(dialog.ping.value?.address).toBe(OTHER);
        expect(dialog.ping.value?.lines[0]).toBe('1 of 4 replies');

        board.queue(PING, reply(3, 1000));
        void ping(ADDR);
        openDevice('r9');
        await advance(2000);
        expect(dialog.ping.value).toBeNull();

        board.queue(PING, reply(3, 1000));
        void ping(ADDR);
        closeDevice();
        await advance(2000);
        expect(dialog.ping.value).toBeNull();
      });
    });
  });
});
