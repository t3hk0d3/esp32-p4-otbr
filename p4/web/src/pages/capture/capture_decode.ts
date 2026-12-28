// What the page shows of the frames: it gives them to the analyzer as they arrive and asks it for the rows, counts and
// fields. The analyzer takes one request at a time, so everything here is a job, and one job runs at a time. A job
// works out the analyzer's frame numbers when it starts, and turns its answer into the capture's before the next.

import { batch, signal } from '@preact/signals';
import { monotonicMs } from '../../lib/clock';
import { type Analyzer, AnalyzerStopped } from './analyzer_client';
import type { FrameRow } from './analyzer_types';
import { currentCapture, onAnalyzer, onCapture, onFrames, reportStopped } from './capture_session';
import { composeFilter, DEFAULT_QUICK, type QuickFilter } from './filters';
import { type FrameView, frameView, translateText } from './frame_refs';
import type { FrameWindow } from './frame_window';
import {
  type Address,
  type RadioAddresses,
  radioAddresses,
  teachingFilter,
} from './packet_filters';

/** `number` and `time` count from the start of the capture. */
export type ListRow = Omit<FrameRow, 'number'> & {
  number: number;
  time: number;
  withheld: boolean;
};
export type Selected = {
  number: number;
  /** Its row in the list; null until it is known. */
  row: ListRow | null;
  /** Null until it is decoded. */
  view: FrameView | null;
  /** Its devices, with what other frames tell about them; null until that was looked up. */
  addresses: RadioAddresses | null;
  /** It has left the page. */
  gone: boolean;
  /** The analyzer stopped on it. */
  failed: boolean;
  /** Its place among the matching frames, from 0; null while unknown, and when the filter hides it. */
  index: number | null;
  hasPrevious: boolean;
  hasNext: boolean;
};

const NO_COUNTS = {
  received: 0,
  held: 0,
  gone: 0,
  matched: 0,
  notDecrypted: 0,
  undecoded: 0,
  withheld: 0,
};
type Rows = {
  /** The place of the first item among the matching frames, from 0. */
  from: number;
  items: ListRow[];
  /** Places a frame has moved in all, when frames before it left or a filter changed. The list scrolls by it. */
  moved: number;
};

export const captureDecode = {
  counts: signal(NO_COUNTS),
  rows: signal<Rows>({ from: 0, items: [], moved: 0 }),
  selected: signal<Selected | null>(null),
  /** As typed; it applies when it is valid. */
  filterText: signal(''),
  filterProblem: signal<string | null>(null),
  /** The typed filter the rows are made with: while another one has a problem, the last that worked. */
  appliedText: signal(''),
  quick: signal<ReadonlySet<QuickFilter>>(DEFAULT_QUICK),
  following: signal(true),
  /** A restarted analyzer has not yet decoded the frames that were decoded before. */
  reopening: signal(false),
  /** The analyzer stopped on the typed filter. The next one starts without it. */
  stoppedByFilter: signal(false),
};
const { counts, rows, selected, filterText, filterProblem, quick, following } = captureDecode;

const MIN_PERIOD_MS = 1000;
/** An opening may take this part of the time: the analyzer is free for the person in between. */
const DUTY = 4;
/** The longest rest between two openings: the clock also runs while a phone sleeps during one. */
const MAX_REST_MS = 15_000;
const FIRST_ROWS = 40;
/** In how many portions the frames are opened when one of them, nobody knows which, stops the analyzer. */
const PORTIONS = 16;
export const FILTER_STOPPED = 'The packet analyzer stopped on this filter, so it is not applied.';

/** The analyzer or the capture was replaced while a request ran: its answer is about something else. */
class Superseded extends Error {}

let analyzer: Analyzer | null = null;
let window: FrameWindow | null = null;
/** The analyzer whose jobs run now. */
let working: Analyzer | null = null;

/** Whether the analyzer has this capture's file. */
let loaded = false;
/** The capture's number of the last frame that was opened without trouble. */
let decodedUpTo = 0;
/** Monotonic ms. */
let nextOpeningAt = 0;
/** An analyzer stopped while it opened all frames: the next one opens them in portions. */
let suspicious = false;
let timer: ReturnType<typeof setTimeout> | undefined;

/** The filters the rows shown were made with. */
let applied: { typed: string; quick: ReadonlySet<QuickFilter> };
/** The last typed filter that worked, and the one that worked with this analyzer. */
let worked = '';
let workedHere: string | null = null;
/** The typed filter the analyzer stopped on: only a person asks for it again. */
let refused: string | null = null;
/** The rows the list wants, in the numbering of the rows shown. `asked` goes up with every wish. */
let wanted = { from: 0, count: FIRST_ROWS, asked: 0 };
/** How far that numbering is behind: rows that left since. */
let shift = 0;
/** The frame that must stay in its place although other frames match now. */
let anchor: number | null = null;
/** The rows a person sees: from this place among the matching frames, up to the other. Null when nobody said so. */
let inView: { from: number; to: number } | null = null;
/** Where the selected frame is among the matching ones. */
let place: { before: number; matches: boolean } | null = null;
/** Frames the analyzer stopped on: only a person asks for them again. */
let failed = new Set<number>();

let filterWaits = false;
let rowsWait = false;
let fieldsWait = false;
let addressesWait = false;
/** Steps through the list that wait: from the selected frame, or from the end of the list that was jumped to. */
let steps = 0;
let jump: 'first' | 'last' | null = null;

const and = (filter: string, more: string) => (filter ? `${filter} && ${more}` : more);
const appliedFilter = (w: FrameWindow) => composeFilter(applied.typed, applied.quick, w.teaching);
/** The records at the start of the analyzer's file that were opened without trouble. */
const decodedRecords = (w: FrameWindow) => w.teaching + Math.max(0, decodedUpTo - w.gone);

/** Asks the analyzer, and gives up the job when it or the capture was replaced meanwhile. */
async function ask<T>(a: Analyzer, w: FrameWindow | null, answer: Promise<T>): Promise<T> {
  const value = await answer;
  if (analyzer !== a || window !== w) throw new Superseded();
  return value;
}

/** Whether the analyzer stopped by itself. */
const isFailure = (e: unknown) => e instanceof AnalyzerStopped && e.cause !== 'closed';

function apply(filters: typeof applied): void {
  applied = filters;
  captureDecode.appliedText.value = filters.typed;
}

/** Goes back to the last filter that worked. */
function refuse(typed: string): void {
  refused = typed;
  if (applied.typed === typed) apply({ ...applied, typed: worked === typed ? '' : worked });
  if (filterText.peek().trim() === typed) filterProblem.value = FILTER_STOPPED;
  captureDecode.stoppedByFilter.value = true;
  rowsWait = true;
}

/** Asks for rows the filters let through. A typed filter that is new to this analyzer is to blame when it stops. */
async function matching(
  a: Analyzer,
  w: FrameWindow,
  from: number | 'end',
  count: number,
  more = '',
): Promise<Awaited<ReturnType<Analyzer['rows']>>> {
  const { typed } = applied;
  const filter = appliedFilter(w);
  try {
    const answer = await ask(a, w, a.rows(more ? and(filter, more) : filter, from, count));
    worked = typed;
    workedHere = typed;
    return answer;
  } catch (e) {
    if (isFailure(e) && typed && typed !== workedHere) refuse(typed);
    throw e;
  }
}

function updateCounts(more: { matched?: number; notDecrypted?: number } = {}): void {
  const w = window;
  if (!w) {
    counts.value = NO_COUNTS;
    return;
  }
  counts.value = {
    ...counts.peek(),
    ...more,
    received: w.received,
    held: w.held,
    gone: w.gone,
    undecoded: w.received - Math.max(decodedUpTo, w.gone),
    withheld: w.withheld,
  };
  updateSelected();
}

function updateSelected(): void {
  const now = selected.peek();
  if (!now) return;
  const gone = window?.analyzerNumber(now.number) == null;
  if (gone) place = { before: 0, matches: false };
  const { matched } = counts.peek();
  const index = place?.matches ? place.before : null;
  const hasPrevious = place !== null && place.before > 0;
  const hasNext = place !== null && place.before + (place.matches ? 1 : 0) < matched;
  if (
    gone !== now.gone ||
    index !== now.index ||
    hasPrevious !== now.hasPrevious ||
    hasNext !== now.hasNext
  )
    selected.value = { ...now, gone, index, hasPrevious, hasNext };
}

// --- jobs ---

type Job = (a: Analyzer) => Promise<void>;

function nextJob(): Job | null {
  // First, so that a filter that stops the analyzer can be cleared before the next one opens the file.
  if (filterWaits) return applyFilter;
  const w = window;
  if (!w || w.received === 0) return null;
  if (!loaded || decodedUpTo < w.received) {
    const wait = loaded ? nextOpeningAt - monotonicMs() : 0;
    if (wait <= 0) return (a) => open(a, w);
    clearTimeout(timer);
    timer = setTimeout(work, wait);
  }
  if (!loaded) return null;
  if (rowsWait) return (a) => askRows(a, w);
  const now = selected.peek();
  if (!now) return null;
  if (!place) return (a) => locate(a, w, now.number);
  if (steps !== 0 || jump) return (a) => step(a, w, now.number);
  if (fieldsWait) return (a) => askFields(a, w, now.number);
  if (addressesWait) return (a) => askAddresses(a, w, now.number);
  return null;
}

async function runJobs(a: Analyzer): Promise<void> {
  try {
    while (analyzer === a) {
      const job = nextJob();
      if (!job) return;
      try {
        await job(a);
      } catch (e) {
        if (e instanceof Superseded) continue;
        if (!(e instanceof AnalyzerStopped)) throw e;
        if (analyzer !== a) return;
        reportStopped(a, e, captureDecode.stoppedByFilter.peek());
        updateCounts();
        return;
      }
    }
  } finally {
    if (working === a) working = null;
  }
}

/** Runs what waits, unless that is already under way. */
function work(): void {
  if (!analyzer || working === analyzer) return;
  working = analyzer;
  void runJobs(analyzer);
}

async function problemOf(a: Analyzer, typed: string): Promise<string | null> {
  if (!typed) return null;
  if (typed === refused) return FILTER_STOPPED;
  try {
    return await ask(a, window, a.checkFilter(typed));
  } catch (e) {
    if (isFailure(e)) refuse(typed);
    throw e;
  }
}

const applyFilter: Job = async (a) => {
  filterWaits = false;
  const typed = filterText.peek().trim();
  const problem = await problemOf(a, typed);
  // Typed on meanwhile: the next job is about that.
  if (filterText.peek().trim() !== typed) return;
  filterProblem.value = problem;
  apply({ typed: problem === null ? typed : applied.typed, quick: quick.peek() });
  holdRows();
  place = null;
  rowsWait = true;
};

/** Other frames may match from now on: the selected frame keeps its place, or the first row when it is not in view. */
function holdRows(): void {
  if (anchor !== null) return;
  const { from, items } = rows.peek();
  const seen = inView ? items.slice(Math.max(0, inView.from - from), inView.to - from) : items;
  const chosen = selected.peek()?.number;
  const kept = seen.find((row) => row.number === chosen) ?? seen[0] ?? items[0];
  anchor = kept?.number ?? null;
}

/** A new analyzer's first opening after one that failed at it: finds the frames that did it. */
async function openInPortions(a: Analyzer, w: FrameWindow): Promise<void> {
  const all = w.teaching + w.held;
  const size = Math.ceil(all / PORTIONS);
  for (let from = 0; from < all; from += size) {
    const to = Math.min(all, from + size);
    try {
      if (from === 0) await ask(a, w, a.replace(w.analyzerFile(to)));
      else await ask(a, w, a.append(w.recordsAfter(from, to)));
      await ask(a, w, a.rows(`frame.number > ${from}`, 0, size));
    } catch (e) {
      if (isFailure(e)) w.withhold(from, to);
      throw e;
    }
  }
}

async function open(a: Analyzer, w: FrameWindow): Promise<void> {
  const began = monotonicMs();
  const good = decodedRecords(w);
  const first = !loaded;
  try {
    const upTo = w.received;
    if (loaded) await ask(a, w, a.append(w.recordsAfter(good)));
    else if (suspicious) await openInPortions(a, w);
    else await ask(a, w, a.replace(w.analyzerFile()));
    const next = w.needsTrim ? await trim(a, w) : upTo;
    loaded = true;
    const filter = composeFilter('', new Set(['not_decrypted']), w.teaching);
    const { matched } = await ask(a, w, a.rows(filter, 0, 0));
    await askRows(a, w, { notDecrypted: matched, decoded: next });
    suspicious = false;
  } catch (e) {
    if (isFailure(e) && window === w && !captureDecode.stoppedByFilter.peek()) {
      // With other keys, frames that were fine before can stop it.
      if (first) suspicious = true;
      else w.withhold(decodedRecords(w));
    }
    throw e;
  }
  const now = monotonicMs();
  const rest = Math.min(MAX_REST_MS, (DUTY - 1) * (now - began));
  nextOpeningAt = Math.max(began + MIN_PERIOD_MS, now + rest);
}

/** Lets the oldest frames leave. Gives the capture's number of the last frame in the analyzer's new file. */
async function trim(a: Analyzer, w: FrameWindow): Promise<number> {
  const last = w.leavingUpTo;
  const leaving = await matching(a, w, 0, 0, `frame.number <= ${last}`);
  const origins = await ask(a, w, a.origins(last));
  w.trim(last, origins);
  shift -= leaving.matched;
  if (place) place = { ...place, before: Math.max(0, place.before - leaving.matched) };
  const received = w.received;
  await ask(a, w, a.replace(w.analyzerFile()));
  return received;
}

function toListRow(w: FrameWindow, row: FrameRow): ListRow {
  const toCapture = (n: number) => w.captureNumber(n);
  const number = toCapture(row.number);
  return {
    ...row,
    number,
    time: w.timeOf(row.number),
    info: translateText(row.info, toCapture),
    withheld: w.isWithheld(number),
  };
}

/** Shows the rows the list wants. `opening`: what the opening it belongs to found out. */
async function askRows(
  a: Analyzer,
  w: FrameWindow,
  opening: { notDecrypted?: number; decoded?: number } = {},
): Promise<void> {
  const { asked, count } = wanted;
  const follow = following.peek();
  if (anchor !== null) {
    const number = w.analyzerNumber(anchor);
    const before =
      number === null || follow
        ? 0
        : (await matching(a, w, 0, 0, `frame.number < ${number}`)).matched;
    const { from, items } = rows.peek();
    const row = items.findIndex((item) => item.number === anchor);
    shift = before - (from + Math.max(0, row));
    anchor = null;
  }
  const from = follow ? 'end' : Math.max(0, wanted.from + shift);
  let answer = await matching(a, w, from, count);
  if (answer.rows.length === 0 && answer.matched > 0 && count > 0)
    answer = await matching(a, w, 'end', count);

  batch(() => {
    if (opening.decoded !== undefined) {
      decodedUpTo = opening.decoded;
      captureDecode.reopening.value = false;
    }
    rows.value = {
      from: answer.from,
      items: answer.rows.map((row) => toListRow(w, row)),
      moved: rows.peek().moved + shift,
    };
    // With other keys it can read differently.
    const now = selected.peek();
    const row = rows.peek().items.find((item) => item.number === now?.number);
    if (now && row) selected.value = { ...now, row };
    rowsWait = wanted.asked !== asked;
    wanted.from = rowsWait ? Math.max(0, wanted.from + shift) : answer.from;
    shift = 0;
    const { notDecrypted } = opening;
    updateCounts({
      matched: answer.matched,
      ...(notDecrypted === undefined ? {} : { notDecrypted }),
    });
  });
}

/** Finds the place of the selected frame among the matching ones. */
async function locate(a: Analyzer, w: FrameWindow, captureNumber: number): Promise<void> {
  const number = w.analyzerNumber(captureNumber);
  const { from, items } = rows.peek();
  const shown = items.findIndex((row) => row.number === captureNumber);
  let found = { before: 0, matches: false };
  if (shown >= 0) {
    found = { before: from + shown, matches: true };
  } else if (number !== null) {
    const answer = await matching(a, w, 'end', 1, `frame.number <= ${number}`);
    const matches = answer.rows[0]?.number === number;
    found = { before: answer.matched - (matches ? 1 : 0), matches };
  }
  if (selected.peek()?.number !== captureNumber) return;
  place = found;
  updateSelected();
}

async function step(a: Analyzer, w: FrameWindow, captureNumber: number): Promise<void> {
  const by = steps;
  const end = jump;
  steps = 0;
  jump = null;
  const { before, matches } = place ?? { before: 0, matches: false };
  const last = counts.peek().matched - 1;
  // A frame the filter hides is between two others.
  const at = matches ? before : before - 0.5;
  const start =
    end === 'first' ? 0 : end === 'last' ? last : by > 0 ? Math.floor(at) : Math.ceil(at);
  const index = Math.max(0, Math.min(last, start + by));
  if (last < 0 || (end ? index === at : by > 0 ? index <= at : index >= at)) return;
  const answer = await matching(a, w, index, 1);
  const row = answer.rows[0];
  // Another frame was selected meanwhile.
  if (!row || selected.peek()?.number !== captureNumber) return;
  select(w.captureNumber(row.number), { before: index, matches: true }, toListRow(w, row));
}

async function askFields(a: Analyzer, w: FrameWindow, captureNumber: number): Promise<void> {
  fieldsWait = false;
  const number = w.analyzerNumber(captureNumber);
  if (number === null) return;
  const still = () => selected.peek()?.number === captureNumber;
  if (!selected.peek()?.row) {
    const answer = await ask(a, w, a.rows(`frame.number == ${number}`, 0, 1));
    const row = answer.rows[0];
    const now = selected.peek();
    if (row && now && still()) selected.value = { ...now, row: toListRow(w, row) };
  }
  if (failed.has(captureNumber) || w.isWithheld(captureNumber)) return;
  try {
    const detail = await ask(a, w, a.frame(number));
    const now = selected.peek();
    if (now && still()) selected.value = { ...now, view: frameView(detail, w) };
  } catch (e) {
    if (isFailure(e)) {
      failed.add(captureNumber);
      const now = selected.peek();
      if (now && still()) selected.value = { ...now, failed: true };
    }
    throw e;
  }
}

/** Looks in the other frames for the addresses this one does not have. */
async function askAddresses(a: Analyzer, w: FrameWindow, captureNumber: number): Promise<void> {
  addressesWait = false;
  const view = selected.peek()?.view;
  if (!view) return;
  const own = radioAddresses(view.fields);
  const learn = async (known: Address): Promise<Address> => {
    const filter = teachingFilter(known, own.pan);
    if (filter === null) return known;
    const { rows: found } = await ask(a, w, a.rows(filter, 'end', 1));
    if (!found[0]) return known;
    const { sender } = radioAddresses((await ask(a, w, a.frame(found[0].number))).fields);
    return { short: known.short ?? sender.short, long: known.long ?? sender.long };
  };
  const addresses = {
    ...own,
    sender: await learn(own.sender),
    receiver: await learn(own.receiver),
  };
  const now = selected.peek();
  if (now?.number === captureNumber) selected.value = { ...now, addresses };
}

// --- what a person does ---

/** Applies this display filter, when Wireshark accepts it. */
export function setFilter(text: string): void {
  filterText.value = text;
  refused = null;
  filterWaits = true;
  work();
}

/** The typed filter, or the last one that worked while that has a problem. */
export function workingFilter(): string {
  return filterProblem.peek() === null ? filterText.peek() : applied.typed;
}

function setQuick(next: ReadonlySet<QuickFilter>): void {
  quick.value = next;
  filterWaits = true;
  work();
}

export function toggleQuick(id: QuickFilter): void {
  const next = new Set(quick.peek());
  if (!next.delete(id)) next.add(id);
  setQuick(next);
}

export function showNotDecrypted(): void {
  filterText.value = '';
  setQuick(new Set(['not_decrypted']));
}

/** Shows every frame. */
export function clearFilters(): void {
  filterText.value = '';
  setQuick(new Set());
}

function want(from: number, count: number): void {
  wanted = { from, count, asked: wanted.asked + 1 };
  rowsWait = true;
  work();
}

/** The rows in view, from this place among the matching frames on. While it follows, they are the last `count`. */
export function showRows(from: number, count: number): void {
  want(from, count);
}

/** Says which rows a person sees, from this place among the matching frames up to the other. */
export function setInView(from: number, to: number): void {
  inView = { from, to };
}

export function setFollowing(on: boolean): void {
  if (on === following.peek()) return;
  following.value = on;
  want(rows.peek().from, wanted.count);
}

function select(number: number, at: typeof place, row: ListRow | null = null): void {
  place = at;
  fieldsWait = true;
  addressesWait = false;
  selected.value = {
    number,
    row: row ?? rows.peek().items.find((item) => item.number === number) ?? null,
    view: null,
    addresses: null,
    gone: false,
    failed: failed.has(number) || window?.isWithheld(number) === true,
    index: null,
    hasPrevious: false,
    hasNext: false,
  };
  updateSelected();
}

/** Selects a frame by its number in the capture, also one the filter hides. */
export function selectFrame(number: number): void {
  if (window?.analyzerNumber(number) == null) return;
  setFollowing(false);
  failed.delete(number);
  steps = 0;
  jump = null;
  select(number, null);
  work();
}

/** Finds out more about the devices of the selected frame, once its fields are there. */
export function findAddresses(): void {
  const now = selected.peek();
  if (!now || now.addresses) return;
  addressesWait = true;
  work();
}

/** Selects the matching frame this many places after the selected one, or before; at most the last or first. */
export function selectNeighbour(by: number): void {
  if (!selected.peek()) return;
  setFollowing(false);
  if (Number.isFinite(by)) {
    steps += by;
  } else {
    jump = by > 0 ? 'last' : 'first';
    steps = 0;
  }
  work();
}

// --- what the session does ---

function framesArrived(): void {
  // Frames leave here only while the analyzer is stopped: nobody can say how many of them matched.
  const goneBefore = counts.peek().gone;
  if (window && !analyzer && window.gone !== goneBefore) holdRows();
  updateCounts();
  work();
}

function analyzerChanged(next: Analyzer | null): void {
  analyzer = next;
  loaded = false;
  nextOpeningAt = 0;
  captureDecode.reopening.value = decodedUpTo > 0;
  if (!next) return;
  captureDecode.stoppedByFilter.value = false;
  workedHere = null;
  // With other keys other frames can match, and the selected one can hold more.
  holdRows();
  place = null;
  fieldsWait = true;
  work();
}

function captureChanged(): void {
  window = currentCapture()?.window ?? null;
  clearTimeout(timer);
  loaded = false;
  suspicious = false;
  decodedUpTo = 0;
  nextOpeningAt = 0;
  wanted = { from: 0, count: wanted.count, asked: wanted.asked + 1 };
  shift = 0;
  anchor = null;
  inView = null;
  place = null;
  failed = new Set();
  rowsWait = false;
  fieldsWait = false;
  addressesWait = false;
  steps = 0;
  jump = null;
  batch(() => {
    rows.value = { from: 0, items: [], moved: 0 };
    selected.value = null;
    following.value = true;
    captureDecode.reopening.value = false;
    counts.value = NO_COUNTS;
    updateCounts();
  });
  work();
}

/** As after a reload of the page. */
export function resetDecode(): void {
  analyzer = null;
  working = null;
  wanted = { from: 0, count: FIRST_ROWS, asked: 0 };
  filterWaits = false;
  filterText.value = '';
  filterProblem.value = null;
  captureDecode.stoppedByFilter.value = false;
  worked = '';
  workedHere = null;
  refused = null;
  quick.value = DEFAULT_QUICK;
  apply({ typed: '', quick: DEFAULT_QUICK });
  inView = null;
  onFrames(framesArrived);
  onAnalyzer(analyzerChanged);
  onCapture(captureChanged);
  captureChanged();
}
resetDecode();
