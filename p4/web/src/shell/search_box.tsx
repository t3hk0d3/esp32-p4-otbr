import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { leave } from '../state/leave';
import { NAV } from './nav';
import { searchPages } from './search';
import styles from './search_box.module.css';

type SearchBoxProps = {
  open: boolean;
  onClose: () => void;
};

/** The group a page sits under, shown beside its label ("Thread", "Hardware"); empty for the top pages. */
const GROUP_OF = new Map(NAV.flatMap((g) => g.items.map((i) => [i.id, g.label ?? ''] as const)));

function Results({ onClose }: { onClose: () => void }) {
  const { route } = useLocation();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const results = useMemo(() => searchPages(query, NAV), [query]);
  const optionId = (id: string) => `${listId}-${id}`;
  const shown = results[active] ?? null;

  useEffect(() => input.current?.focus(), []);

  const go = (route_: string) => {
    onClose();
    leave(() => route(route_));
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) =>
        Math.max(0, Math.min(results.length - 1, a + (e.key === 'ArrowDown' ? 1 : -1))),
      );
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (shown) go(shown.route);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <>
      <input
        ref={input}
        class={styles.input}
        type="text"
        role="combobox"
        aria-label="Search pages"
        aria-expanded="true"
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={shown ? optionId(shown.id) : undefined}
        placeholder="Search pages"
        autocomplete="off"
        spellcheck={false}
        value={query}
        onInput={(e) => {
          setQuery((e.currentTarget as HTMLInputElement).value);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
      />
      <div id={listId} class={styles.list} role="listbox" aria-label="Pages">
        {results.map((item, n) => (
          // The input keeps keyboard focus and picks by arrow keys and Enter (combobox pattern); the click is for pointers.
          // biome-ignore lint/a11y/useKeyWithClickEvents: keys are handled on the combobox input
          <div
            key={item.id}
            id={optionId(item.id)}
            class={n === active ? `${styles.option} ${styles.active}` : styles.option}
            role="option"
            tabIndex={-1}
            aria-selected={n === active}
            onClick={() => go(item.route)}
            onMouseMove={() => setActive(n)}
          >
            <span>{item.label}</span>
            <span class={styles.group}>{GROUP_OF.get(item.id)}</span>
          </div>
        ))}
      </div>
      {results.length === 0 && <p class={styles.none}>No page matches</p>}
    </>
  );
}

/**
 * Page search on the native <dialog>, as a combobox over a listbox: the input keeps focus and names the highlighted
 * page. Escape closes it, and keyboard focus goes back to the element that had it when it opened.
 */
export function SearchBox({ open, onClose }: SearchBoxProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  // Before any effect runs: the input inside takes focus in its own effect, which would hide where focus was.
  useLayoutEffect(() => {
    if (open) opener.current = document.activeElement as HTMLElement | null;
  }, [open]);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.hasAttribute('open')) {
      dialog.showModal();
    } else if (!open && dialog.hasAttribute('open')) {
      dialog.close();
    }
    if (!open && opener.current) {
      const target = opener.current;
      opener.current = null;
      if (target.isConnected) target.focus();
    }
  }, [open]);

  return (
    <dialog
      ref={ref}
      class={styles.dialog}
      aria-label="Search pages"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      {open && <Results onClose={onClose} />}
    </dialog>
  );
}
