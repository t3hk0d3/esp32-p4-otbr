import type { ComponentChildren } from 'preact';
import styles from './panel.module.css';

type PanelProps = {
  title: string;
  /** A link at the right of the heading, such as "Open". */
  action?: { href: string; label: string };
  children?: ComponentChildren;
};

/** A quiet card with a heading and its rows. */
export function Panel({ title, action, children }: PanelProps) {
  return (
    <section class={styles.panel} aria-label={title}>
      <h2 class={styles.title}>
        {title}
        {action && (
          <a class={styles.action} href={action.href}>
            {action.label}
          </a>
        )}
      </h2>
      {children}
    </section>
  );
}
