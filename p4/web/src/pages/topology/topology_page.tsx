import { ThreadGate } from '../../ui/thread_gate';
import styles from './topology_page.module.css';

/**
 * Topology: every Thread device the border router can see, how they connect, and their addresses. The gate line
 * says when Thread cannot scan.
 */
export function TopologyPage() {
  return (
    <div class={styles.page}>
      <h1 class={styles.title}>Topology</h1>
      <p class={styles.lead}>
        Every Thread device this border router can see, how they connect, and their addresses.
      </p>
      <ThreadGate level="network">{null}</ThreadGate>
    </div>
  );
}
