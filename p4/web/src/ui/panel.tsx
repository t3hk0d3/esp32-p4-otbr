import type { ComponentChildren } from 'preact';
import styles from './panel.module.css';

type PanelProps = {
  title: string;
  /** A link at the right of the heading, such as "Open"; its accessible name adds the title ("Open Board"). */
  action?: { href: string; label: string } | null;
  children?: ComponentChildren;
};

/** A quiet card with a heading and its rows. */
export function Panel({ title, action, children }: PanelProps) {
  return (
    <section class={styles.panel} aria-label={title}>
      <div class={styles.head}>
        <h2 class={styles.title}>{title}</h2>
        {action && (
          <a class={styles.action} href={action.href} aria-label={`${action.label} ${title}`}>
            {action.label}
          </a>
        )}
      </div>
      {children}
    </section>
  );
}
