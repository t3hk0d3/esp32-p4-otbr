import { useRef } from 'preact/hooks';

type TabRowProps = {
  /** The tabs get the ids `<id>-tab-0` and on, and control the element `<id>-panel`. */
  id: string;
  label: string;
  names: string[];
  index: number;
  onChoose: (index: number) => void;
  class?: string | undefined;
  tabClass?: string | undefined;
};

/** Tabs used with the arrow keys, as one Tab stop. */
export function TabRow({ id, label, names, index, onChoose, ...rest }: TabRowProps) {
  const row = useRef<HTMLDivElement>(null);
  const count = names.length;
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const places: Record<string, number> = {
      ArrowLeft: (index + count - 1) % count,
      ArrowRight: (index + 1) % count,
      Home: 0,
      End: count - 1,
    };
    const next = places[e.key];
    if (next === undefined) return;
    e.preventDefault();
    onChoose(next);
    row.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  };
  return (
    <div ref={row} class={rest.class} role="tablist" aria-label={label} onKeyDown={onKeyDown}>
      {names.map((name, i) => (
        <button
          // Two tabs can have one name.
          key={i}
          id={`${id}-tab-${i}`}
          type="button"
          class={rest.tabClass}
          role="tab"
          aria-selected={i === index}
          aria-controls={`${id}-panel`}
          tabIndex={i === index ? 0 : -1}
          onClick={() => onChoose(i)}
        >
          {name}
        </button>
      ))}
    </div>
  );
}
