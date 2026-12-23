import { useEffect, useState } from 'preact/hooks';
import { type CopyResult, copyMessage, copyText } from '../../lib/copy';
import { status } from '../../state/board';
import { operation } from '../../state/operation';
import { Button } from '../../ui/button';
import { ConfirmDialog } from '../../ui/confirm_dialog';
import { Field } from '../../ui/field';
import { Fold } from '../../ui/fold';
import { MessageLine } from '../../ui/message_line';
import {
  changeState,
  clearSecrets,
  closeOwnDataset,
  joinDataset,
  readOwnDataset,
} from './change_state';
import { describeNetwork, parseDatasetTlvs } from './dataset_logic';
import { confirmQuestion, currentNetwork } from './logic';
import styles from './network_page.module.css';

const COPY_RESET_MS = 2000;
/** A hidden dataset is this many dots, whatever its length. */
const MASK = '•'.repeat(32);

/**
 * Join a network with its active dataset pasted as hex, and read this board's own dataset for another border router.
 * Both hold the network key: they are emptied when the page is left and after a join.
 */
export function DatasetSection() {
  const text = changeState.datasetText.value;
  const own = changeState.ownDataset.value;
  const busy = operation.value !== null;
  const [asking, setAsking] = useState(false);
  const [ownOpen, setOwnOpen] = useState(false);
  const [copied, setCopied] = useState<CopyResult | null>(null);
  const parsed = text.trim() === '' ? null : parseDatasetTlvs(text);

  useEffect(() => clearSecrets, []);
  useEffect(() => {
    if (copied === null) return;
    const timer = setTimeout(() => setCopied(null), COPY_RESET_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  const toggleOwn = () => {
    if (ownOpen) closeOwnDataset();
    else void readOwnDataset();
    setOwnOpen(!ownOpen);
  };

  return (
    <>
      <h3 class={styles.sub}>Join with dataset</h3>
      <p class={styles.text}>
        Join an existing Thread network with its active dataset TLVs (hex), e.g. copied from another
        of these boards (below), from Home Assistant or from <code>ot-ctl dataset active -x</code>.
        A dataset already stored on this board is replaced.
      </p>
      <Field label="Active dataset TLVs (hex)">
        <textarea
          class={styles.dataset}
          rows={4}
          autocomplete="off"
          spellcheck={false}
          placeholder="0e080000000000010000000300000f..."
          value={text}
          disabled={busy}
          onInput={(e) => {
            changeState.datasetText.value = e.currentTarget.value;
          }}
        />
      </Field>
      {parsed && (
        <p class={parsed.ok ? styles.good : styles.bad} role="status">
          {parsed.ok ? `Network: ${describeNetwork(parsed.network)}` : parsed.problem}
        </p>
      )}
      <div class={styles.actions}>
        <Button variant="primary" disabled={busy || !parsed?.ok} onClick={() => setAsking(true)}>
          Join
        </Button>
      </div>
      <MessageLine
        text={changeState.datasetLine.value.text}
        tone={changeState.datasetLine.value.tone}
      />

      <Fold
        title="This board's dataset, to add another border router"
        open={ownOpen}
        onToggle={toggleOwn}
      >
        <p class={styles.hint}>
          The active dataset holds the network key: anyone with it can join the network.
        </p>
        {own.text && (
          <>
            <p class={styles.dataset} data-testid="own-dataset">
              {own.shown ? own.text : MASK}
            </p>
            <div class={styles.actions}>
              <Button
                onClick={() => {
                  changeState.ownDataset.value = { ...own, shown: !own.shown };
                }}
              >
                {own.shown ? 'Hide' : 'Show'}
              </Button>
              <Button
                onClick={async () => setCopied(await copyText(own.text, document, navigator))}
              >
                Copy
              </Button>
              <span class={styles.hint} role="status">
                {copyMessage(copied)}
              </span>
            </div>
          </>
        )}
        <p class={styles.hint} role="status">
          {own.line}
        </p>
      </Fold>

      <ConfirmDialog
        open={asking}
        title="Replace the network?"
        confirmLabel="Join"
        onCancel={() => setAsking(false)}
        onConfirm={() => {
          setAsking(false);
          if (parsed?.ok) void joinDataset(parsed.hex, parsed.network);
        }}
      >
        {parsed?.ok && <p>{confirmQuestion(parsed.network, currentNetwork(status.value))}</p>}
      </ConfirmDialog>
    </>
  );
}
