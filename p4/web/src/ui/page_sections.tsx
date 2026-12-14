import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { PHONE_QUERY, useMedia } from '../lib/media';
import { Fold } from './fold';
import styles from './page_sections.module.css';

export type PageSection = {
  id: string;
  title: string;
  summary?: string;
  content: ComponentChildren;
  /** Something in it needs to be seen (a running operation, a result): its fold opens on a phone. */
  attention?: boolean;
};

/** The id the address names (`#id`) when one of the sections has it, else null. */
function hashedSection(sections: PageSection[]): string | null {
  try {
    const id = decodeURIComponent((globalThis.location?.hash ?? '').slice(1));
    return id !== '' && sections.some((s) => s.id === id) ? id : null;
  } catch {
    return null; // a malformed escape in the address
  }
}

/**
 * The spec's rule for long pages. Tablet and wide: every section open, with an "On this page" index of in-page links.
 * Phone: each section is a Fold, closed except the first.
 */
export function PageSections({ sections }: { sections: PageSection[] }) {
  const phone = useMedia(PHONE_QUERY);
  const hashed = hashedSection(sections);
  const [openIds, setOpenIds] = useState<Set<string>>(
    () =>
      new Set([
        ...(sections[0] ? [sections[0].id] : []),
        ...(hashed ? [hashed] : []),
        ...sections.filter((s) => s.attention).map((s) => s.id),
      ]),
  );
  // Open a section when it starts asking for attention; the person may close it again.
  const asking = useRef(new Set(sections.filter((s) => s.attention).map((s) => s.id)));
  const attentionKey = sections.map((s) => (s.attention ? s.id : '')).join(',');
  useEffect(() => {
    const now = new Set(sections.filter((s) => s.attention).map((s) => s.id));
    const rising = [...now].filter((id) => !asking.current.has(id));
    asking.current = now;
    if (rising.length) setOpenIds((prev) => new Set([...prev, ...rising]));
  }, [attentionKey]);

  // An address with `#section-id` (a link from another page): scroll to that section. The router has put the page
  // at the top by now and nothing else scrolls, so this runs after it.
  useEffect(() => {
    if (hashed !== null) document.getElementById(hashed)?.scrollIntoView();
  }, []);

  if (phone) {
    const toggle = (id: string) =>
      setOpenIds((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    return (
      <div class={styles.folds}>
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
