import { signal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { Button } from '../../ui/button';
import { Icon } from '../../ui/icons';
import { Modal } from '../../ui/modal';
import { findAddresses, type Selected, setFilter, workingFilter } from './capture_decode';
import { captureSession } from './capture_session';
import type { FieldView } from './frame_refs';
import styles from './packet_filter_dialog.module.css';
import {
  combine,
  type FilterLine,
  type FilterMode,
  packetFilters,
  radioAddresses,
  teachingFilter,
  valueFilter,
} from './packet_filters';

const open = signal(false);
const close = () => {
  open.value = false;
};
/** The "Include" terms in the filter field that came from here. */
const made = new Map<string, string>();

/** Shows what the selected frame can be filtered by. */
export function openPacketFilters(): void {
  open.value = true;
  findAddresses();
}

function apply(line: FilterLine, mode: FilterMode): void {
  setFilter(combine(workingFilter(), line, mode, made));
}

type ModeButtonsProps = {
  line: FilterLine;
  /** What the buttons are about, for their names. */
  about: string;
  onApplied?: (() => void) | undefined;
  /** Inside a tree, which keeps the focus. */
  inTree?: boolean;
};

/** "Include" and "Exclude" for one line. */
export function ModeButtons({ line, about, onApplied, inTree = false }: ModeButtonsProps) {
  return (
    <span class={styles.modes}>
      {(['include', 'exclude'] as const).map((mode) => {
        const name = mode === 'include' ? 'Include' : 'Exclude';
        return (
          <button
            key={mode}
            type="button"
            class={styles.mode}
            aria-label={`${name} ${about}`}
            title={`${name} ${about}`}
            tabIndex={inTree ? -1 : undefined}
            onClick={(e) => {
              e.stopPropagation();
              apply(line, mode);
              onApplied?.();
            }}
          >
            <Icon name={mode} size={20} />
          </button>
        );
      })}
    </span>
  );
}

/** What is still unknown about a device's addresses. */
function missing(frame: Selected, who: 'sender' | 'receiver'): string | null {
  const known = frame.addresses ?? radioAddresses(frame.view?.fields ?? []);
  if (teachingFilter(known[who], known.pan) === null) return null;
  const name = known[who].long === null ? 'EUI64' : 'RLOC';
  const looking = frame.addresses === null && captureSession.analyzer.value === 'running';
  return looking ? `Looking for its ${name}…` : `${name} not known yet`;
}

/** "Filter by this frame", and the dialog it opens. */
export function PacketFilters(props: {
  frame: Selected;
  field: FieldView | null;
  /** After a choice, with the dialog closed. */
  onApplied?: () => void;
}) {
  const { frame, field, onApplied } = props;
  const { view, addresses } = frame;
  // It goes away with its frame, and must not open with the next one.
  useEffect(() => close, []);
  const own = field && valueFilter(field);
  const lines = view
    ? [
        ...(own ? [own] : []),
        ...packetFilters(view.fields, addresses ?? radioAddresses(view.fields)),
      ]
    : [];
  const noteOf = ({ slot }: FilterLine) =>
    slot === 'sender' || slot === 'receiver' ? missing(frame, slot) : null;

  return (
    <>
      <Button aria-haspopup="dialog" onClick={openPacketFilters}>
        Filter by this frame
      </Button>
      <Modal
        open={open.value}
        title={`Filter by frame ${frame.number}`}
        onClose={close}
        footer={<Button onClick={close}>Close</Button>}
      >
        {lines.length === 0 ? (
          <p class={styles.text}>
            {view || frame.gone || frame.failed || captureSession.analyzer.value !== 'running'
              ? 'This frame has nothing to filter by.'
              : 'Reading the frame…'}
          </p>
        ) : (
          <>
            <p class={styles.text}>
              <Icon name="include" size={16} /> Include: show only such frames.{' '}
              <Icon name="exclude" size={16} /> Exclude: leave them out.
            </p>
            <ul class={styles.lines}>
              {lines.map((line) => {
                const note = noteOf(line);
                return (
                  <li key={line.name} class={styles.line}>
                    <span class={styles.name}>{line.name}</span>
                    <span class={styles.value}>{line.value}</span>
                    {note && <span class={styles.note}>{note}</span>}
                    <ModeButtons
                      line={line}
                      about={line.name.charAt(0).toLowerCase() + line.name.slice(1)}
                      onApplied={() => {
                        close();
                        onApplied?.();
                      }}
                    />
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </Modal>
    </>
  );
}
