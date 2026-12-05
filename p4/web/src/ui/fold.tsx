import type { ComponentChildren } from 'preact';
import { useId } from 'preact/hooks';
import styles from './fold.module.css';

type FoldProps = {
  title: string;
  summary?: string;
  open: boolean;
  onToggle: () => void;
  children?: ComponentChildren;
};

/** A disclosure: a heading button with aria-expanded, and its content only while open. */
export function Fold({ title, summary, open, onToggle, children }: FoldProps) {
  const id = useId();
  return (
    <section class={styles.fold}>
      <h2 class={styles.heading}>
        <button
          type="button"
          class={styles.toggle}
          aria-expanded={open ? 'true' : 'false'}
          aria-controls={id}
          onClick={onToggle}
        >
          <span class={styles.title}>{title}</span>
          {summary && <span class={styles.summary}>{summary}</span>}
        </button>
      </h2>
      {open && (
        <div id={id} class={styles.body}>
          {children}
        </div>
      )}
    </section>
  );
}
