import { useEffect, useState } from 'preact/hooks';
import type { Theme } from '../lib/theme';
import { STACK_NAMES } from '../lib/words';
import { auth, logout } from '../state/auth';
import { locked } from '../state/lock';
import { BrandMark } from '../ui/brand_mark';
import { Icon } from '../ui/icons';
import { Led } from '../ui/led';
import { ThemeButton } from '../ui/theme_button';
import { hrefFor } from './nav';
import { SearchBox } from './search_box';
import type { StripSegment } from './status_logic';
import styles from './top_bar.module.css';

/** Whether typing here is text entry, where "/" must stay a character. */
function isTextTarget(t: EventTarget | null): boolean {
  if (!(t instanceof Element)) return false;
  return (
    t.matches('input, textarea, select') ||
    t.closest('[contenteditable]:not([contenteditable="false"])') !== null
  );
}

const NAMES: Record<StripSegment['id'], string> = {
  board: 'Board',
  ...STACK_NAMES,
};

type TopBarProps = {
  theme: Theme;
  /** The page title on a phone page view (back link and tiny lights); null shows the name of the UI. */
  pageTitle: string | null;
  segments: StripSegment[];
};

export function TopBar({ theme, pageTitle, segments }: TopBarProps) {
  const [searching, setSearching] = useState(false);
  const [logoutError, setLogoutError] = useState('');
  const loggedIn = auth.value?.enabled === true && auth.value.authenticated;

  // "/" opens the search outside text fields; Ctrl+K and Cmd+K open it anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const chord = (e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k';
      const slash =
        e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !isTextTarget(e.target);
      if (!chord && !slash) return;
      e.preventDefault();
      // Not over the login screen.
      if (locked.peek()) return;
      setSearching(true);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  return (
    <>
      <header class={styles.bar}>
        {pageTitle === null ? (
          <a class={styles.brand} href={hrefFor('overview')}>
            <BrandMark />
            OTBR
          </a>
        ) : (
          <>
            <a class={styles.back} href={hrefFor('overview')} aria-label="Back to Overview">
              <Icon name="back" />
            </a>
            <h1 class={styles.title}>{pageTitle}</h1>
            <span class={styles.lights}>
              {segments.map((s) => (
                <Led key={s.id} health={s.health} label={`${NAMES[s.id]}: ${s.title}`} onBar />
              ))}
            </span>
          </>
        )}
        <span class={styles.tools}>
          <button
            type="button"
            class={styles.tool}
            aria-label="Search pages"
            title="Search pages (/ or Ctrl+K)"
            onClick={() => setSearching(true)}
          >
            <Icon name="search" />
          </button>
          <ThemeButton theme={theme} />
          {loggedIn && (
            <button
              type="button"
              class={styles.tool}
              aria-label="Log out"
              title="Log out"
              onClick={async () => {
                setLogoutError('');
                setLogoutError(await logout());
              }}
            >
              <Icon name="logout" />
            </button>
          )}
        </span>
        <SearchBox open={searching} onClose={() => setSearching(false)} />
      </header>
      {loggedIn && logoutError && (
        <p class={styles.problem} role="alert">
          {logoutError}
        </p>
      )}
    </>
  );
}
