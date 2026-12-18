import { useEffect } from 'preact/hooks';
import { type PageSection, PageSections } from '../../ui/page_sections';
import { ThreadGate } from '../../ui/thread_gate';
import { bansState, loadBans } from '../router_bans/bans_state';
import { AddressesSection } from './addresses_section';
import { CommissionSection } from './commission_section';
import styles from './mesh_tools_page.module.css';
import { PingSection } from './ping_section';
import { PrefixSection } from './prefix_section';
import { RouterBansSection } from './router_bans_section';
import { toolsState } from './tools_state';

/** The tools; they mount (and read) only while the board is on a Thread network. */
function Tools() {
  const s = toolsState;
  // On a phone the section's fold starts closed and reads nothing: one read here tells a board without the route, so
  // its title never shows.
  useEffect(() => {
    void loadBans();
  }, []);
  // A device code does not outlive the visit.
  useEffect(
    () => () => {
      s.pskd.value = '';
    },
    [],
  );
  const sections: PageSection[] = [
    {
      id: 'commission',
      title: 'Commission a device',
      content: <CommissionSection />,
      attention: s.commissionLine.value.text !== '',
    },
    {
      id: 'addresses',
      title: 'Thread addresses',
      content: <AddressesSection />,
      attention: s.addressLine.value.text !== '',
    },
    {
      id: 'prefix',
      title: 'On-mesh prefix',
      content: <PrefixSection />,
      attention: s.prefixLine.value.text !== '',
    },
    ...(bansState.missing.value
      ? []
      : [
          {
            id: 'router-bans',
            title: 'Router bans',
            content: <RouterBansSection />,
            attention: bansState.line.value.text !== '',
          },
        ]),
    {
      id: 'ping',
      title: 'Ping',
      content: <PingSection />,
      attention: s.pingBusy.value || s.pingLine.value.text !== '',
    },
  ];
  return <PageSections sections={sections} />;
}

/**
 * Mesh tools: commission a new device, the Thread interface's addresses, on-mesh prefixes and ping. All of it needs
 * the board to be on a Thread network; otherwise one line says why.
 */
export function MeshToolsPage() {
  return (
    <div class={styles.page}>
      <h1 class={styles.title}>Mesh tools</h1>
      <p class={styles.lead}>
        Tools for the Thread mesh this border router is on: let a new device join, manage addresses
        and on-mesh prefixes, and ping.
      </p>
      <ThreadGate level="network">
        <Tools />
      </ThreadGate>
    </div>
  );
}
