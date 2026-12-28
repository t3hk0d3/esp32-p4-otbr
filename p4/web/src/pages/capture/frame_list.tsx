// biome-ignore-all lint/a11y/useSemanticElements: a table cannot place its rows by hand
// biome-ignore-all lint/a11y/useFocusableInteractive: the grid keeps the focus and names its active row
import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { tucked } from '../../state/tucked';
import { Address } from './address';
import {
  captureDecode,
  type ListRow,
  selectFrame,
  selectNeighbour,
  setFollowing,
  setInView,
  showRows,
} from './capture_decode';
import { captureSession } from './capture_session';
import { showDetails } from './frame_details';
import styles from './frame_list.module.css';
import { openFrame } from './leave_guard';
import { openPacketFilters } from './packet_filter_dialog';

/** Pixels. Rows are placed by it, so the style sheet must not let them grow. */
const WIDE_ROW = 34;
const PHONE_ROW = 61;
/** Rows drawn above and below those in view. */
const AROUND = 10;
/** How far a person scrolls before what is above the list goes out of view or comes back. */
const TURN = 24;
/** What stays in view then. */
export const IN_VIEW = '[role="grid"], [data-stays]';
const COLUMNS = ['No.', 'Time', 'Source', 'Destination', 'Protocol', 'RSSI', 'Info'];
const LEFT_OUT = 'Left out of decoding';

/**
 * Where the list was when it went away, in rows, for the frame's screen on a phone and for a phone that is turned.
 * `moved` is what the rows had moved by then; `tucked` whether it had the screen for itself.
 */
let left: { capture: number | null; rows: number; moved: number; tucked: boolean } | null = null;

/** What a frame says. One that no key has opened is marked: its text alone looks like any other. */
function Info({ row: { withheld, encrypted, info } }: { row: ListRow }) {
  if (withheld) return <span class={styles.leftOut}>{LEFT_OUT}</span>;
  return (
    <>
      {encrypted && <span class={styles.encrypted}>Encrypted</span>}
      {encrypted && ' '}
      {info}
    </>
  );
}

function PhoneCells({ row }: { row: ListRow }) {
  const { number, time, source, destination, protocol, rssi } = row;
  return (
    <>
      <span class={styles.line} role="gridcell">
        <span class="visually-hidden">Frame {number} </span>
        <span class={styles.protocol}>{protocol}</span>{' '}
        <span class={styles.info}>
          <Info row={row} />
        </span>
      </span>
      <span class={`${styles.line} ${styles.second}`} role="gridcell">
        <span class={`${styles.info} ${styles.ends}`}>
          {source && <Address text={source} />}
          {source && destination && <span class={styles.arrow}> → </span>}
          {destination && <Address text={destination} />}
        </span>
        <span>{rssi}</span>
        <span>{time.toFixed(3)} s</span>
      </span>
    </>
  );
}

function FrameRow({ id, row, index, chosen, compact, onOpen }: FrameRowProps) {
  const { number, time, source, destination, protocol, rssi, info } = row;
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the grid takes the keys
    <div
      id={id}
      class={styles.row}
      role="row"
      aria-rowindex={index + (compact ? 1 : 2)}
      aria-selected={chosen}
      style={{ top: `${index * (compact ? PHONE_ROW : WIDE_ROW)}px` }}
      onClick={() => {
        selectFrame(number);
        onOpen();
      }}
      onContextMenu={
        compact
          ? undefined
          : (e) => {
              e.preventDefault();
              selectFrame(number);
              openPacketFilters();
            }
      }
    >
      {compact ? (
        <PhoneCells row={row} />
      ) : (
        <>
          <span role="gridcell">{number}</span>
          <span role="gridcell">{time.toFixed(3)}</span>
          <span role="gridcell" title={source}>
            <Address text={source} />
          </span>
          <span role="gridcell" title={destination}>
            <Address text={destination} />
          </span>
          <span role="gridcell">{protocol}</span>
          <span role="gridcell">{rssi.replace(/ dBm$/, '')}</span>
          <span role="gridcell" title={info}>
            <Info row={row} />
          </span>
        </>
      )}
    </div>
  );
}
type FrameRowProps = {
  id: string;
  row: ListRow;
  index: number;
  chosen: boolean;
  compact: boolean;
  onOpen: () => void;
};

/**
 * The matching frames. It scrolls as long as all of them but holds only the rows around those in view, which it asks
 * the analyzer for. While it follows it stays at the end; else the rows in view keep their place whatever comes or goes.
 *
 * On a phone `covered` pixels at its top lie under what is above the frames. The first frame starts below them, and
 * scrolling down tucks that away; the list itself stays as it is, or its rows would jump under the finger.
 */
export function FrameList({ compact, covered = 0 }: { compact: boolean; covered?: number }) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  const { rows, counts, selected, following } = captureDecode;
  const { from, items, moved } = rows.value;
  const { matched } = counts.value;
  const chosen = selected.value;
  const follow = following.value;

  const ROW = compact ? PHONE_ROW : WIDE_ROW;
  const head = compact ? 0 : 1;
  const inHeight = Math.max(0, height - head * ROW);
  /** What of its top cannot be seen now. */
  const hidden = () => (tucked.peek() ? 0 : covered);
  const count = Math.ceil(inHeight / ROW) + 2 * AROUND;

  /** Where this list itself scrolled to: any other place is a person's doing. */
  const own = useRef(0);
  const movedBefore = useRef(moved);
  const coveredBefore = useRef(covered);
  /** Where a person last turned round, or this list scrolled itself. */
  const turned = useRef(0);
  /** Whether a finger is on it. */
  const held = useRef(false);
  /** The selected frame that was brought into view. */
  const brought = useRef<number | null>(null);
  // Taken while rendering: fewer rows can make the browser scroll before the effect runs.
  const top = box.current?.scrollTop ?? 0;

  /** Asks for the rows in view when they are not there. */
  const fill = (at: number) => {
    const first = Math.max(0, Math.floor((at - covered) / ROW));
    const last = Math.min(matched, Math.ceil((at - covered + inHeight) / ROW));
    setInView(Math.max(0, Math.ceil((at - covered + hidden()) / ROW)), last);
    if (first < from || last > from + items.length) showRows(Math.max(0, first - AROUND), count);
  };
  /** Tucks away what is above the list on the way down, and brings it back on the way up. */
  const tuck = (el: HTMLElement) => {
    // Some phones scroll past the ends and back.
    const at = Math.max(0, Math.min(el.scrollTop, el.scrollHeight - el.clientHeight));
    const down = !tucked.peek();
    if (down ? at < turned.current : at > turned.current) turned.current = at;
    // Else there would be a gap above the first frame.
    const room = at >= covered;
    if (room && Math.abs(at - turned.current) < TURN) return;
    if (down) {
      const page = document.documentElement;
      if (!room || page.scrollHeight > page.clientHeight + 1) return;
      const focused = document.activeElement;
      if (focused !== document.body && !focused?.closest(IN_VIEW))
        el.focus({ preventScroll: true });
    }
    turned.current = at;
    tucked.value = down;
  };
  /** A person has scrolled. */
  const scrolled = () => {
    const el = box.current;
    if (!el || Math.abs(el.scrollTop - own.current) < 1) return;
    own.current = el.scrollTop;
    const atEnd = el.scrollTop + el.clientHeight >= el.scrollHeight - ROW / 2;
    setFollowing(atEnd);
    if (!atEnd) fill(el.scrollTop);
    if (compact) tuck(el);
  };

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setHeight(el.clientHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    const capture = captureSession.startedAt.peek();
    if (left && left.capture === capture && !following.peek()) {
      const at = (left.rows + rows.peek().moved - left.moved) * ROW;
      el.scrollTop = at + covered;
      own.current = el.scrollTop;
      turned.current = el.scrollTop;
    }
    if (compact && left?.capture === capture) tucked.value = left.tucked;
    const touch = (e: TouchEvent) => {
      held.current = e.touches.length > 0;
    };
    // Passive, which the browser needs to scroll without waiting for this page.
    const kinds = ['touchstart', 'touchend', 'touchcancel'] as const;
    for (const kind of kinds) el.addEventListener(kind, touch, { passive: true });
    return () => {
      observer.disconnect();
      for (const kind of kinds) el.removeEventListener(kind, touch);
      left = {
        capture,
        rows: (el.scrollTop - coveredBefore.current) / ROW,
        moved: movedBefore.current,
        tucked: tucked.peek(),
      };
      tucked.value = false;
    };
  }, []);

  useLayoutEffect(() => {
    if (height > 0) showRows(from, count);
  }, [count]);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el || height === 0) return;
    const shifted = moved - movedBefore.current;
    movedBefore.current = moved;
    // At the very top the rows go down with what covers them; else they keep their place.
    const by = shifted * ROW + (top > 0 ? covered - coveredBefore.current : 0);
    coveredBefore.current = covered;
    const byPerson = Math.abs(top - own.current) >= 1;
    if (!follow || byPerson) {
      if (by !== 0) el.scrollTop = top + by;
    } else if (!held.current) {
      el.scrollTop = el.scrollHeight;
    }
    if (!chosen) brought.current = null;
    else if (chosen.index !== null && brought.current !== chosen.number) {
      brought.current = chosen.number;
      const start = covered + chosen.index * ROW;
      if (start - hidden() < el.scrollTop) el.scrollTop = start - hidden();
      else if (start + ROW > el.scrollTop + inHeight) el.scrollTop = start + ROW - inHeight;
    }
    // A person's scrolling still has its event to come.
    if (byPerson && follow) return;
    if (own.current !== el.scrollTop) turned.current = el.scrollTop;
    own.current = el.scrollTop;
    if (!follow) fill(el.scrollTop);
  }, [rows.value, matched, chosen, follow, height, covered]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const fitting = Math.max(1, Math.floor((inHeight - hidden()) / ROW));
    const steps: Record<string, number> = {
      ArrowUp: -1,
      ArrowDown: 1,
      PageUp: -fitting,
      PageDown: fitting,
      Home: -Infinity,
      End: Infinity,
    };
    if (e.key === 'Enter' && compact && chosen) {
      e.preventDefault();
      openFrame();
      return;
    }
    const by = steps[e.key];
    if (by === undefined) return;
    e.preventDefault();
    if (!chosen) {
      const at = (box.current?.scrollTop ?? 0) - covered + hidden();
      const first = items[Math.max(0, Math.ceil(at / ROW) - from)];
      if (!first) return;
      selectFrame(first.number);
      if (Number.isFinite(by)) return;
    }
    selectNeighbour(by);
  };

  const rowId = (number: number) => `${id}-${number}`;
  const active = chosen && items.some((row) => row.number === chosen.number);
  return (
    <div
      ref={box}
      class={`${styles.list} ${compact ? styles.compact : ''}`}
      role="grid"
      aria-label="Frames"
      aria-readonly="true"
      aria-rowcount={matched + head}
      aria-activedescendant={active ? rowId(chosen.number) : undefined}
      tabIndex={0}
      onScroll={scrolled}
      onKeyDown={onKeyDown}
    >
      {!compact && (
        <div class={styles.head} role="row" aria-rowindex={1} style={{ height: `${ROW}px` }}>
          {COLUMNS.map((name) => (
            <span key={name} role="columnheader">
              {name}
            </span>
          ))}
        </div>
      )}
      <div
        class={styles.body}
        role="rowgroup"
        style={{ height: `${matched * ROW}px`, marginTop: covered && `${covered}px` }}
      >
        {items.map((row, i) => (
          <FrameRow
            key={row.number}
            id={rowId(row.number)}
            row={row}
            index={from + i}
            chosen={row.number === chosen?.number}
            compact={compact}
            onOpen={compact ? openFrame : showDetails}
          />
        ))}
      </div>
    </div>
  );
}
