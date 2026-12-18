import { wallMs } from '../../lib/clock';
import { status } from '../../state/board';
import { threadGate } from '../../state/thread_gate';
import { Button } from '../../ui/button';
import { MessageLine } from '../../ui/message_line';
import { Panel } from '../../ui/panel';
import { lastLine } from './scan_logic';
import styles from './topology_page.module.css';
import { load, showLast, topologyState } from './topology_state';

const START_TEXT =
  'Loading asks every router about its neighbors, children and addresses. It takes a few seconds and adds a little delay to Thread traffic while it runs.';

/** The start view (B 2.2): what a scan does, the last result, and the buttons. Load waits while Thread cannot scan. */
export function StartView() {
  const s = topologyState;
  const last = s.last.value;
  const blocked = threadGate(status.value, 'network') !== null;
  return (
    <Panel title="Map the Thread network">
      <p class={styles.text}>{START_TEXT}</p>
      <p class={styles.muted}>{lastLine(last, wallMs())}</p>
      <div class={styles.actions}>
        {last && <Button onClick={showLast}>Show last result</Button>}
        <Button variant="primary" disabled={blocked} onClick={() => void load()}>
          Load topology
        </Button>
      </div>
      <MessageLine text={s.note.value} tone="error" />
    </Panel>
  );
}
