import type { ComponentChildren } from 'preact';
import { status } from '../state/board';
import { type GateLevel, threadGate } from '../state/thread_gate';
import styles from './thread_gate.module.css';

/**
 * A Thread page's content, or one line saying why Thread cannot serve it, with the way out. It follows the board
 * store's status, so the line also appears when Thread stops while the page is open.
 */
export function ThreadGate({ level, children }: { level: GateLevel; children: ComponentChildren }) {
  const gate = threadGate(status.value, level);
  if (!gate) return <>{children}</>;
  return (
    <p class={styles.gate} role="status">
      {gate.text}
      {gate.href && (
        <>
          {' '}
          <a href={gate.href}>{gate.label}</a>
        </>
      )}
    </p>
  );
}
