import { useId, useRef, useState } from 'preact/hooks';
import styles from './frame_bytes.module.css';
import type { FieldView, FrameView } from './frame_refs';
import { TabRow } from './tab_row';

/** Wireshark's name of the first view tells only the length. */
const nameOf = (name: string, index: number) =>
  index === 0 ? 'Raw' : name.replace(/ \(\d+ bytes?\)$/, '');

const hex = (value: number, digits: number) => value.toString(16).padStart(digits, '0');

/** The bytes from `start` to `end` of a row, with a wider gap after each eight. */
function text(row: Uint8Array, start: number, end: number): string {
  let out = '';
  for (let i = start; i < end; i++) {
    if (i > start) out += i % 8 === 0 ? '  ' : ' ';
    out += hex(row[i] ?? 0, 2);
  }
  return out;
}
const gap = (at: number) => (at % 8 === 0 ? '  ' : ' ');

const printable = (row: Uint8Array) =>
  [...row].map((c) => (c >= 0x20 && c < 0x7f ? String.fromCharCode(c) : '.')).join('');

function BytesRow({ row, offset, from, to, characters }: BytesRowProps) {
  const start = Math.max(0, Math.min(row.length, from - offset));
  const end = Math.max(start, Math.min(row.length, to - offset));
  const marked = end > start;
  return (
    <div class={characters ? styles.withText : undefined}>
      <span data-line>
        <span class={styles.offset}>{hex(offset, 4)}</span>
        {'  '}
        {marked ? (
          <>
            {text(row, 0, start)}
            {start > 0 && gap(start)}
            <mark class={styles.mark}>{text(row, start, end)}</mark>
            {end < row.length && gap(end)}
            {text(row, end, row.length)}
          </>
        ) : (
          text(row, 0, row.length)
        )}
      </span>
      {characters && <span class={styles.text}>{printable(row)}</span>}
    </div>
  );
}
type BytesRowProps = {
  row: Uint8Array;
  offset: number;
  from: number;
  to: number;
  characters: boolean;
};

type FrameBytesProps = { view: FrameView; selected: FieldView | null; perRow: 8 | 16 };

/**
 * The bytes of one frame, a tab for each view Wireshark gives of them, with those of the selected field marked. Eight to
 * a row, on a phone, also shows their characters, and the name of the field, which is out of view there.
 */
export function FrameBytes({ view, selected, perRow }: FrameBytesProps) {
  const id = useId();
  /** The open tab, and the field it was opened for. */
  const shown = useRef<{ field: FieldView | null; index: number }>({ field: null, index: 0 });
  const [, redraw] = useState({});

  if (shown.current.field !== selected) {
    const index = selected && selected.length > 0 ? selected.view : shown.current.index;
    shown.current = { field: selected, index };
  }
  const narrow = perRow === 8;
  const index = Math.min(shown.current.index, view.views.length - 1);
  const bytes = view.views[index]?.bytes ?? new Uint8Array();
  const marks = selected !== null && selected.view === index;
  const from = marks ? selected.start : 0;
  const to = marks ? selected.start + selected.length : 0;

  const choose = (next: number) => {
    shown.current = { field: selected, index: next };
    redraw({});
  };
  return (
    <div class={styles.bytes}>
      <TabRow
        id={id}
        label="Byte views"
        names={view.views.map(({ name }, i) => nameOf(name, i))}
        index={index}
        onChoose={choose}
        class={styles.tabs}
        tabClass={styles.tab}
      />
      {narrow && marks && to > from && (
        <div class={styles.field}>
          <p class={styles.name}>{selected.label}</p>
          <p class={styles.place}>
            {to - from === 1 ? `Byte ${from}` : `Bytes ${from} to ${to - 1}`} of{' '}
            {nameOf(view.views[index]?.name ?? '', index)}
          </p>
        </div>
      )}
      <div
        id={`${id}-panel`}
        class={styles.panel}
        role="tabpanel"
        aria-labelledby={`${id}-tab-${index}`}
      >
        {Array.from({ length: Math.ceil(bytes.length / perRow) }, (_, i) => i * perRow).map(
          (offset) => (
            <BytesRow
              key={offset}
              row={bytes.subarray(offset, offset + perRow)}
              offset={offset}
              from={from}
              to={to}
              characters={narrow}
            />
          ),
        )}
      </div>
    </div>
  );
}
