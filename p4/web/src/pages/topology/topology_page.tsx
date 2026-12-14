import { useEffect } from 'preact/hooks';
import { usePagePoller } from '../../state/use_page_poller';
import { ThreadGate } from '../../ui/thread_gate';
import { loadBans } from '../router_bans/bans_state';
import { DeviceDialog, MAP_CARD_ID } from './device_dialog';
import { DevicesCard } from './devices_card';
import { LoadingView } from './loading_view';
import { MapCard } from './map_card';
import { ResultHead } from './result_head';
import { StartView } from './start_view';
import styles from './topology_page.module.css';
import { leavePage, openPage, topologyState } from './topology_state';

/** How often the router ban list is read while the page is open. */
const BANS_POLL_MS = 10_000;

/**
 * Topology: every Thread device the border router can see, how they connect, and their addresses. The gate line
 * says when Thread cannot scan; a saved result can still be shown then.
 */
export function TopologyPage() {
  usePagePoller(loadBans, BANS_POLL_MS);
  useEffect(() => {
    void openPage();
    return leavePage;
  }, []);
  const view = topologyState.view.value;
  return (
    <div class={styles.page}>
      <h1 class={styles.title}>Topology</h1>
      <p class={styles.lead}>
        Every Thread device this border router can see, how they connect, and their addresses.
      </p>
      <ThreadGate level="network">{null}</ThreadGate>
      {view === 'start' && <StartView />}
      {view === 'loading' && <LoadingView />}
      {view === 'loaded' && <ResultHead />}
      {view === 'loaded' && (
        <div id={MAP_CARD_ID}>
          <MapCard />
        </div>
      )}
      {view === 'loaded' && <DevicesCard />}
      <DeviceDialog />
    </div>
  );
}
