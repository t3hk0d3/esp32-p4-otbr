import { useEffect, useState } from 'preact/hooks';
import { status } from '../../state/board';
import { threadGate } from '../../state/thread_gate';
import { usePagePoller } from '../../state/use_page_poller';
import { type PageSection, PageSections } from '../../ui/page_sections';
import { ThreadGate } from '../../ui/thread_gate';
import { TokenDialog } from '../../ui/token_dialog';
import { changeState } from './change_state';
import { DatasetSection } from './dataset_section';
import { DiscoverSection } from './discover_section';
import { FormSection } from './form_section';
import { HaSection } from './ha_section';
import { AddressesSection, IdentifiersSection, ThreadNetworkSection } from './identity_section';
import { LeaderSection } from './leader_section';
import styles from './network_page.module.css';
import { loadNetwork, networkState, resetSecrets } from './network_state';

const POLL_MS = 10000;

/**
 * Thread network: what to enter in Home Assistant, the network the board is on, the leader, and the ways to change
 * the network. While Thread does not run, one line says why and only the Leader section stays (its weight
 * adjustment is stored on the board).
 */
export function NetworkPage() {
  usePagePoller(loadNetwork, POLL_MS);
  const gated = threadGate(status.value, 'running') !== null;
  const stale = networkState.stale.value;
  const [pairing, setPairing] = useState(false);

  // Secrets do not outlive the page, and not the network they belong to.
  useEffect(() => resetSecrets, []);
  useEffect(() => {
    if (gated) resetSecrets();
  }, [gated]);

  const leader: PageSection = { id: 'leader', title: 'Leader', content: <LeaderSection /> };
  const sections: PageSection[] = gated
    ? [leader]
    : [
        {
          id: 'home-assistant',
          title: 'Home Assistant',
          content: <HaSection names={networkState.names.value} onPair={() => setPairing(true)} />,
        },
        { id: 'thread-network', title: 'Thread network', content: <ThreadNetworkSection /> },
        leader,
        { id: 'identifiers', title: 'Identifiers', content: <IdentifiersSection /> },
        { id: 'addresses', title: 'Thread addresses', content: <AddressesSection /> },
        {
          id: 'join',
          title: 'Join another network',
          content: (
            <>
              <DiscoverSection />
              <DatasetSection />
            </>
          ),
          attention:
            changeState.joinLine.value.text !== '' || changeState.datasetLine.value.text !== '',
        },
        {
          id: 'form',
          title: 'Form a new network',
          content: <FormSection />,
          attention: changeState.formLine.value.text !== '',
        },
      ];

  return (
    <div class={styles.page}>
      <h1 class={styles.title}>Network</h1>
      <p class={styles.lead}>
        The Thread network this border router is on: how Home Assistant reaches it, who leads it,
        and how to join or form another one.
      </p>
      <ThreadGate level="running">{null}</ThreadGate>
      {stale && !gated && (
        <p class={styles.warn} role="status">
          {stale}
        </p>
      )}
      <PageSections sections={sections} />
      <TokenDialog open={pairing} purpose="thread" onClose={() => setPairing(false)} />
    </div>
  );
}
