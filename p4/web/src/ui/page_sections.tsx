import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { PHONE_QUERY, useMedia } from '../lib/media';
import { Fold } from './fold';
import styles from './page_sections.module.css';

export type PageSection = {
  id: string;
  title: string;
  summary?: string;
  content: ComponentChildren;
};

/**
 * The spec's rule for long pages. Tablet and wide: every section open, with an "On this page" index of in-page links.
 * Phone: each section is a Fold, closed except the first.
 */
export function PageSections({ sections }: { sections: PageSection[] }) {
  const phone = useMedia(PHONE_QUERY);
  const [openIds, setOpenIds] = useState<Set<string>>(
    () => new Set(sections[0] ? [sections[0].id] : []),
  );

  if (phone) {
    const toggle = (id: string) =>
      setOpenIds((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    return (
      <div class={styles.sections}>
        {sections.map((s) => (
          <div key={s.id} id={s.id}>
            <Fold
              title={s.title}
              summary={s.summary}
              open={openIds.has(s.id)}
              onToggle={() => toggle(s.id)}
            >
              {s.content}
            </Fold>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div class={styles.sections}>
      <nav class={styles.index} aria-label="On this page">
        <ul>
          {sections.map((s) => (
            <li key={s.id}>
              <a href={`#${s.id}`}>{s.title}</a>
            </li>
          ))}
        </ul>
      </nav>
      {sections.map((s) => (
        <section key={s.id} id={s.id} class={styles.section} aria-labelledby={`${s.id}-title`}>
          <h2 id={`${s.id}-title`} class={styles.title}>
            {s.title}
          </h2>
          {s.content}
        </section>
      ))}
    </div>
  );
}
