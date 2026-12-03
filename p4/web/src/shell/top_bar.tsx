import type { Theme } from '../lib/theme';
import { Icon } from '../ui/icons';
import { Led } from '../ui/led';
import { ThemeButton } from '../ui/theme_button';
import type { StripSegment } from './status_logic';
import styles from './top_bar.module.css';

const NAMES: Record<StripSegment['id'], string> = {
  board: 'Board',
  thread: 'Thread',
  zigbee: 'Zigbee',
};

type TopBarProps = {
  theme: Theme;
  /** The page title on a phone page view (back link and tiny lights); null shows the name of the UI. */
  pageTitle: string | null;
  segments: StripSegment[];
};

export function TopBar({ theme, pageTitle, segments }: TopBarProps) {
  return (
    <header class={styles.bar}>
      {pageTitle === null ? (
        <a class={styles.brand} href="/ui/">
          OTBR
        </a>
      ) : (
        <>
          <a class={styles.back} href="/ui/" aria-label="Back to Overview">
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
        <ThemeButton theme={theme} />
      </span>
    </header>
  );
}
