import { type ComponentType, createContext } from 'preact';
import { useContext, useEffect, useRef, useState } from 'preact/hooks';
import { LocationProvider, Route, Router, useLocation } from 'preact-iso';
import type { Theme } from '../lib/theme';
import { reachable, status, update, zigbee } from '../state/board';
import { itemForPath, NAV } from './nav';
import { NotFoundPage } from './not_found_page';
import { OfflineBanner } from './offline_banner';
import { PlaceholderPage } from './placeholder_page';
import styles from './shell.module.css';
import { Sidebar } from './sidebar';
import { stripSegments } from './status_logic';
import { StatusStrip } from './status_strip';
import { TopBar } from './top_bar';
import { TrialBanner } from './trial_banner';

/** The pages that are built, by NAV item id; every other NAV route shows its placeholder. */
const PAGES: Partial<Record<string, ComponentType>> = {};

/** Phone below 700 px (the tablet and wide layouts switch in CSS at 700 and 1100 px). */
const PHONE_QUERY = '(max-width: 699.98px)';
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/** Whether a media query matches, following its changes; false where matchMedia is missing or throws. */
function useMedia(query: string): boolean {
  const [list] = useState(() => {
    try {
      return typeof window.matchMedia === 'function' ? window.matchMedia(query) : null;
    } catch {
      return null;
    }
  });
  const [matches, setMatches] = useState(() => list?.matches ?? false);
  useEffect(() => {
    if (!list) return;
    const onChange = () => setMatches(list.matches);
    list.addEventListener('change', onChange);
    return () => list.removeEventListener('change', onChange);
  }, [list]);
  return matches;
}

/** Whether the page that enters now slides in (a phone route change without reduced motion). */
const SlideIn = createContext(false);

/**
 * Wraps a route's page in its frame. Each route gets its own frame type, so the entering page mounts fresh (and its
 * slide runs) while the Router itself stays mounted and keeps the old route on screen while a lazy one loads.
 */
function framed<P extends object>(Page: ComponentType<P>, props: P): ComponentType {
  return function PageFrame() {
    const slide = useContext(SlideIn);
    return (
      <div class={slide ? `${styles.page} ${styles.slideIn}` : styles.page} data-page>
        <Page {...props} />
      </div>
    );
  };
}

const ROUTES = [
  ...NAV.flatMap((g) => g.items).map((item) => {
    const Page = PAGES[item.id];
    const Frame = Page ? framed(Page, {}) : framed(PlaceholderPage, { item });
    return <Route key={item.id} path={item.route} component={Frame} />;
  }),
  <Route key="not-found" default component={framed(NotFoundPage, {})} />,
];

function Layout({ theme }: { theme: Theme }) {
  const { path } = useLocation();
  const phone = useMedia(PHONE_QUERY);
  const reducedMotion = useMedia(REDUCED_MOTION_QUERY);
  const answering = reachable.value;
  const s = status.value;
  const z = zigbee.value;
  const segments = stripSegments(s, z, answering);
  const item = itemForPath(path);

  // The page that enters after a route change slides in on a phone, unless motion is reduced.
  const shownPath = useRef(path);
  const slide = useRef(false);
  if (shownPath.current !== path) {
    shownPath.current = path;
    slide.current = phone && !reducedMotion;
  }

  const pageTitle = !phone || item?.id === 'overview' ? null : (item?.label ?? 'No such page');
  return (
    <div class={styles.shell}>
      <OfflineBanner />
      <TrialBanner />
      <TopBar theme={theme} pageTitle={pageTitle} segments={segments} />
      <div class={styles.body}>
        {!phone && (
          <Sidebar
            path={path}
            status={answering ? s : null}
            zigbee={answering ? z : null}
            updateAvailable={update.value?.available === true}
          />
        )}
        <main class={styles.main}>
          {!phone && <StatusStrip segments={segments} />}
          <SlideIn.Provider value={slide.current}>
            <Router>{ROUTES}</Router>
          </SlideIn.Provider>
        </main>
      </div>
    </div>
  );
}

/** The whole UI: top bar, sidebar or phone view, status strip or tiny lights, trial banner and the page. */
export function Shell({ theme }: { theme: Theme }) {
  return (
    <LocationProvider scope="/ui/">
      <Layout theme={theme} />
    </LocationProvider>
  );
}
