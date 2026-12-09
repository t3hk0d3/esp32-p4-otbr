import { useState } from 'preact/hooks';
import { status } from '../../state/board';
import { operation } from '../../state/operation';
import { Button } from '../../ui/button';
import { ConfirmDialog } from '../../ui/confirm_dialog';
import { Field } from '../../ui/field';
import { MessageLine } from '../../ui/message_line';
import { Modal } from '../../ui/modal';
import { changeState, joinScanned, runScan } from './change_state';
import {
  currentNetwork,
  joinActionText,
  replaceQuestion,
  type ScanRow,
  validateJoinKey,
} from './logic';
import styles from './network_page.module.css';

/** What the table says in place of rows. */
function placeholder(scan: typeof changeState.scan.value): string | null {
  if (scan.kind === 'idle') return 'Click Scan to discover networks';
  if (scan.kind === 'scanning') return 'Scanning...';
  if (scan.kind === 'problem') return scan.text;
  return scan.rows.length === 0 ? 'No networks found' : null;
}

/**
 * Scan for Thread networks in range and join one with its network key. The key is asked in a dialog, then the
 * question what happens to the network the board is on.
 */
export function DiscoverSection() {
  const scan = changeState.scan.value;
  const busy = operation.value !== null;
  const [picked, setPicked] = useState<ScanRow | null>(null);
  const [stage, setStage] = useState<'key' | 'confirm'>('key');
  const [key, setKey] = useState('');
  const [keyShown, setKeyShown] = useState(false);
  const [problem, setProblem] = useState('');
  const empty = placeholder(scan);

  const pick = (row: ScanRow) => {
    // A key typed for another network is never kept.
    setKey('');
    setKeyShown(false);
    setProblem('');
    setStage('key');
    setPicked(row);
  };
  const close = () => {
    setPicked(null);
    setKey('');
  };
  const checkKey = () => {
    const bad = validateJoinKey(key);
    setProblem(bad ?? '');
    if (!bad) setStage('confirm');
  };
  const join = () => {
    if (!picked) return;
    const row = picked;
    const typed = key;
    close();
    void joinScanned(row.id, typed, { name: row.name, channel: row.channel });
  };

  return (
    <>
      <div class={styles.subHead}>
        <h3 class={styles.sub}>Discover Thread networks</h3>
        <Button disabled={busy} onClick={() => void runScan()}>
          {scan.kind === 'scanning' ? 'Scanning...' : 'Scan'}
        </Button>
      </div>
      <MessageLine text={changeState.scanLine.value.text} tone={changeState.scanLine.value.tone} />
      <div class={styles.scroll}>
        <table class={`${styles.table} ${styles.scanTable}`}>
          <thead>
            <tr>
              <th scope="col">Network name</th>
              <th scope="col">Channel</th>
              <th scope="col">PAN ID</th>
              <th scope="col">Ext PAN ID</th>
              <th scope="col">Signal</th>
              <th scope="col">
                <span class={styles.hidden}>Action</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {empty !== null && (
              <tr>
                <td colSpan={6} class={styles.muted}>
                  {empty}
                </td>
              </tr>
            )}
            {scan.kind === 'rows' &&
              scan.rows.map((row) => (
                <tr key={row.id}>
                  <th scope="row">{row.name}</th>
                  <td>{row.channel}</td>
                  <td class={styles.mono}>{row.panId}</td>
                  <td class={styles.mono}>{row.extPanId}</td>
                  <td>{row.signal}</td>
                  <td>
                    <Button
                      disabled={busy}
                      aria-label={`Join ${row.name}`}
                      onClick={() => pick(row)}
                    >
                      Join
                    </Button>
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      <MessageLine text={changeState.joinLine.value.text} tone={changeState.joinLine.value.tone} />

      <Modal
        open={picked !== null && stage === 'key'}
        title="Join Thread Network"
        onClose={close}
        footer={
          <>
            <Button onClick={close}>Cancel</Button>
            <Button variant="primary" onClick={checkKey}>
              Join
            </Button>
          </>
        }
      >
        {picked && (
          <>
            <p>{`${picked.name || 'The network'} on channel ${picked.channel}`}</p>
            <Field label="Network key of that network (32 hex characters)" error={problem}>
              <input
                type={(keyShown ? 'text' : 'password') as 'text'}
                class={styles.mono}
                autocomplete="off"
                spellcheck={false}
                value={key}
                onInput={(e) => setKey(e.currentTarget.value)}
              />
            </Field>
            <Button
              aria-label={keyShown ? 'Hide the network key' : 'Show the network key'}
              onClick={() => setKeyShown(!keyShown)}
            >
              {keyShown ? 'Hide' : 'Show'}
            </Button>
          </>
        )}
      </Modal>

      <ConfirmDialog
        open={picked !== null && stage === 'confirm'}
        title="Replace the network?"
        confirmLabel="Join"
        onCancel={close}
        onConfirm={join}
      >
        {picked && <p>{replaceQuestion(joinActionText(picked), currentNetwork(status.value))}</p>}
      </ConfirmDialog>
    </>
  );
}
