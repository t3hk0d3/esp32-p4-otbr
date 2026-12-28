// biome-ignore-all lint/a11y/useFocusableInteractive: the tree keeps the focus and names its active item
import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Button } from '../../ui/button';
import { captureDecode } from './capture_decode';
import styles from './frame_fields.module.css';
import type { FieldView, FrameView } from './frame_refs';
import { ModeButtons } from './packet_filter_dialog';
import { valueFilter } from './packet_filters';

/** A field of the tree that can be seen. Its path has its place at each level, such as "5/1". */
type Item = { field: FieldView; path: string; level: number; at: number; of: number };

function visible(fields: FieldView[], open: ReadonlySet<string>, parent = '', level = 1): Item[] {
  return fields.flatMap((field, i) => {
    const path = parent ? `${parent}/${i}` : String(i);
    const item = { field, path, level, at: i + 1, of: fields.length };
    return open.has(path) ? [item, ...visible(field.children, open, path, level + 1)] : [item];
  });
}
const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));

/** What a label has before and after this number. */
function around(label: string, frame: number): [string, string] {
  const digits = String(frame);
  // Not a part of a longer number.
  const at = label.search(new RegExp(`\\b${digits}\\b`));
  return at < 0 ? [label, ''] : [label.slice(0, at), label.slice(at + digits.length)];
}

type FrameFieldsProps = {
  view: FrameView;
  selected: FieldView | null;
  onSelect: (field: FieldView) => void;
  /** Goes to a frame that a field refers to. */
  onReference: (number: number) => void;
  /** Shows the selected field's bytes; left out where they are always in view. */
  onBytes?: () => void;
  /** After the selected field's value went into the filter. */
  onFiltered?: () => void;
};

/** The decoded fields of one frame, as a tree. */
export function FrameFields(props: FrameFieldsProps) {
  const { view, selected, onSelect, onReference, onBytes, onFiltered } = props;
  const id = useId();
  const tree = useRef<HTMLDivElement>(null);
  // The last protocol is the innermost one.
  const [open, setOpen] = useState<ReadonlySet<string>>(
    () => new Set([`${view.fields.length - 1}`]),
  );
  const items = visible(view.fields, open);
  const now = items.findIndex((item) => item.field === selected);
  const value = selected && valueFilter(selected);
  const { gone } = captureDecode.counts.value;

  /** The frame it refers to, while that is on the page. */
  const target = ({ reference }: FieldView) =>
    reference?.onPage && reference.number > gone ? reference.number : null;

  const toggle = ({ field, path }: Item) => {
    const next = new Set(open);
    if (!next.delete(path)) next.add(path);
    // A field that is hidden now cannot stay selected.
    else if (items[now]?.path.startsWith(`${path}/`)) onSelect(field);
    setOpen(next);
  };

  useLayoutEffect(() => {
    if (now >= 0)
      tree.current
        ?.querySelector<HTMLElement>('[aria-selected="true"]')
        ?.scrollIntoView?.({ block: 'nearest' });
  }, [selected]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const item = items[now];
    const opened = item !== undefined && open.has(item.path) && item.field.children.length > 0;
    const go = (index: number) => {
      const next = items[Math.max(0, Math.min(items.length - 1, index))];
      if (next) onSelect(next.field);
    };
    switch (e.key) {
      case 'ArrowDown':
        go(now + 1);
        break;
      case 'ArrowUp':
        go(now - 1);
        break;
      case 'Home':
        go(0);
        break;
      case 'End':
        go(items.length - 1);
        break;
      case 'ArrowRight':
        if (opened) go(now + 1);
        else if (item && item.field.children.length > 0) toggle(item);
        break;
      case 'ArrowLeft':
        if (item && opened) toggle(item);
        else if (item && item.level > 1) go(items.findIndex((i) => i.path === parentOf(item.path)));
        break;
      case 'Enter': {
        if (!item) return;
        const frame = target(item.field);
        if (onBytes) onBytes();
        else if (frame !== null) onReference(frame);
        break;
      }
      default:
        return;
    }
    e.preventDefault();
  };

  return (
    <div
      ref={tree}
      class={`${styles.tree} ${onBytes ? styles.compact : ''}`}
      role="tree"
      aria-label={`Fields of frame ${view.number}`}
      aria-activedescendant={items[now] ? `${id}-${items[now].path}` : undefined}
      tabIndex={0}
      onKeyDown={onKeyDown}
    >
      {items.map((item, i) => {
        const { field, path, level, at, of } = item;
        const frame = target(field);
        const [before, after] = frame === null ? [field.label, ''] : around(field.label, frame);
        return (
          // biome-ignore lint/a11y/useKeyWithClickEvents: the tree takes the keys
          <div
            key={path}
            id={`${id}-${path}`}
            class={styles.item}
            role="treeitem"
            aria-level={level}
            aria-posinset={at}
            aria-setsize={of}
            aria-selected={i === now}
            aria-expanded={field.children.length > 0 ? open.has(path) : undefined}
            style={{ '--level': level - 1 }}
            onClick={() => {
              onSelect(field);
              // On a phone the arrow is too small to be the only way.
              if (onBytes && field.children.length > 0) toggle(item);
            }}
          >
            {field.children.length > 0 ? (
              <span
                class={styles.toggle}
                aria-hidden="true"
                data-toggle
                onClick={(e) => {
                  e.stopPropagation();
                  toggle(item);
                }}
              />
            ) : (
              <span class={styles.leaf} />
            )}
            <span class={styles.label} data-label>
              {before}
              {frame !== null && (
                <button
                  type="button"
                  class={styles.link}
                  tabIndex={-1}
                  aria-label={`Go to frame ${frame}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onReference(frame);
                  }}
                >
                  {frame}
                </button>
              )}
              {after}
            </span>
            {value && i === now && (
              <ModeButtons line={value} about="this value" onApplied={onFiltered} inTree />
            )}
            {onBytes && i === now && (
              <Button tabIndex={-1} onClick={() => onBytes()}>
                Bytes
              </Button>
            )}
          </div>
        );
      })}
    </div>
  );
}
