import { type ComponentType, createContext } from 'preact';
import { useContext, useRef } from 'preact/hooks';
import { LocationProvider, lazy, Route, Router, useLocation } from 'preact-iso';
import { PHONE_QUERY, REDUCED_MOTION_QUERY, useMedia } from '../lib/media';
import type { Theme } from '../lib/theme';
import { AboutPage } from '../pages/about/about_page';
import { BoardPage } from '../pages/board/board_page';
import { EthernetPage } from '../pages/ethernet/ethernet_page';
import { FirmwarePage } from '../pages/firmware/firmware_page';
import { LogsPage } from '../pages/logs/logs_page';
import { OverviewPage } from '../pages/overview/overview_page';
import { RadiosPage } from '../pages/radios/radios_page';
import { UsbipPage } from '../pages/usbip/usbip_page';
import { pageHeld } from '../state/auth';
import { reachable, status, update, zigbee } from '../state/board';
import { locked } from '../state/lock';
import { tucked } from '../state/tucked';
import { Connecting } from './connecting';
import { CHUNK_LOAD_MAX_MS, loadLazyPages, withTimeLimit } from './lazy_pages';
import { LoginScreen } from './login_screen';
import { hrefFor, itemForPath, NAV, type NavItem } from './nav';
import { NotFoundPage } from './not_found_page';
import { OfflineBanner } from './offline_banner';
import { PageLoadError } from './page_load_error';
import styles from './shell.module.css';
import { Sidebar } from './sidebar';
import { stripSegments } from './status_logic';
import { StatusStrip } from './status_strip';
import { TopBar } from './top_bar';
import { TrialBanner } from './trial_banner';

/** The pages that are built, by NAV item id; every other NAV page is in a lazy chunk. */
const PAGES: Partial<Record<string, ComponentType>> = {
  overview: OverviewPage,
  board: BoardPage,
  usbip: UsbipPage,
  logs: LogsPage,
  radios: RadiosPage,
  ethernet: EthernetPage,
  firmware: FirmwarePage,
  about: AboutPage,
};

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

/**
 * A page of a lazy chunk. The loader never rejects and never waits for ever: a chunk or stylesheet that cannot be
 * fetched, or that has not come after CHUNK_LOAD_MAX_MS, gives the load-error panel, so the Router does not keep the old route on
 * screen.
 */
function lazyFrame(item: NavItem): ComponentType {
  return lazy(() =>
    withTimeLimit(loadLazyPages(item.id), CHUNK_LOAD_MAX_MS).then(
      (pages) => {
        const Page = pages[item.id];
        return Page ? framed(Page, {}) : framed<{ reload?: () => void }>(PageLoadError, {});
      },
      () => framed<{ reload?: () => void }>(PageLoadError, {}),
    ),
  );
}

function frameFor(item: NavItem): ComponentType {
  const Page = PAGES[item.id];
  return Page ? framed(Page, {}) : lazyFrame(item);
}

const ROUTES = [
  ...NAV.flatMap((g) => g.items).map((item) => (
    <Route key={item.id} path={item.route} component={frameFor(item)} />
  )),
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
    <>
      <div class={styles.shell} inert={locked.value}>
        <div
          class={styles.top}
          data-top
          data-tucked={tucked.value || undefined}
          onFocusIn={() => {
            tucked.value = false;
          }}
        >
          <OfflineBanner />
          <TrialBanner />
          <TopBar theme={theme} pageTitle={pageTitle} segments={segments} />
        </div>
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
              {pageHeld.value ? !locked.value && <Connecting /> : <Router>{ROUTES}</Router>}
            </SlideIn.Provider>
          </main>
        </div>
      </div>
      <LoginScreen />
    </>
  );
}

/**
 * The whole UI: top bar, sidebar or phone view, status strip or tiny lights, trial banner and the page, with the login
 * screen over all of it while a login is needed.
 */
export function Shell({ theme }: { theme: Theme }) {
  return (
    <LocationProvider scope={hrefFor('overview')}>
      <Layout theme={theme} />
    </LocationProvider>
  );
}
