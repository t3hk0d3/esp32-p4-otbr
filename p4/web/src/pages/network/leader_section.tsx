import { useState } from 'preact/hooks';
import { operation } from '../../state/operation';
import { usePagePoller } from '../../state/use_page_poller';
import { Button } from '../../ui/button';
import { ConfirmDialog } from '../../ui/confirm_dialog';
import { Fold } from '../../ui/fold';
import { MessageLine } from '../../ui/message_line';
import { ADJUSTMENT_MAX, leaderView } from './leader_logic';
import { becomeLeader, leaderState, loadLeader, saveWeight, setPending } from './leader_state';
import styles from './network_page.module.css';

const POLL_MS = 5000;

/**
 * Leader: this board's leader weight against the current leader's, the weight adjustment, and Become leader. It works
 * in every mode: the adjustment is stored on the board and applied whenever Thread starts.
 */
export function LeaderSection() {
  usePagePoller(loadLeader, POLL_MS);
  const [asking, setAsking] = useState(false);
  const [explain, setExplain] = useState(true);
  const s = leaderState;
  const v = leaderView(s.thread.value, s.node.value, s.pending.value);
  const busy = operation.value !== null || s.saving.value;
  const noThread = s.thread.value === null;

  return (
    <>
      <p class={styles.role}>
        <span>Role:</span> <strong>{v.role}</strong>
      </p>
      <p class={styles.text}>
        When border routers' partitions merge, the one with the highest leader weight wins and its
        leader stays leader. A healthy leader is never replaced by weight alone: use Become leader
        for that.
      </p>

      {v.shown && (
        <div class={styles.compare}>
          <div class={styles.tile} data-testid="leader-own">
            <span class={styles.muted}>This board</span>
            <span class={styles.big}>{v.ownWeight}</span>
            <span class={styles.hint}>{v.breakdown}</span>
          </div>
          <div class={styles.tile} data-testid="leader-other">
            <span class={styles.muted}>Current leader</span>
            <span class={styles.big}>{v.leaderWeight}</span>
            <span class={styles.hint}>{v.who}</span>
          </div>
          <div class={styles.scale} aria-hidden="true">
            <span>48</span>
            <span class={styles.track}>
              {v.markLeader !== null && (
                <span class={styles.markLeader} style={{ left: `${v.markLeader}%` }} />
              )}
              {v.markOwn !== null && (
                <span class={styles.markOwn} style={{ left: `${v.markOwn}%` }} />
              )}
            </span>
            <span>96</span>
          </div>
          <p class={styles.verdict} data-tone={v.verdictTone} role="status">
            {v.verdict}
          </p>
        </div>
      )}

      <div class={styles.adjust}>
        <label class={styles.sliderLabel} for="leader-weight">
          {v.label}
        </label>
        <div class={styles.sliderRow}>
          <span aria-hidden="true">{`−${ADJUSTMENT_MAX}`}</span>
          <input
            id="leader-weight"
            type="range"
            min={-ADJUSTMENT_MAX}
            max={ADJUSTMENT_MAX}
            step={1}
            value={v.sliderValue}
            disabled={busy || noThread}
            onInput={(e) => setPending(Number(e.currentTarget.value))}
          />
          <span aria-hidden="true">{`+${ADJUSTMENT_MAX}`}</span>
          <Button disabled={busy || !v.dirty} onClick={() => void saveWeight()}>
            Save
          </Button>
        </div>
        <p class={styles.hint}>
          {`Stored on the board and applied whenever Thread starts. Range −${ADJUSTMENT_MAX} to +${ADJUSTMENT_MAX} (OpenThread limit).`}
        </p>
        <MessageLine text={s.saveLine.value.text} tone={s.saveLine.value.tone} />
      </div>

      <div class={styles.becomeRow}>
        <Button
          variant="primary"
          disabled={busy || s.watching.value || !v.canBecome}
          onClick={() => setAsking(true)}
        >
          Become leader
        </Button>
        <span class={styles.hint}>{v.hint}</span>
      </div>
      <MessageLine text={s.becomeLine.value.text} tone={s.becomeLine.value.tone} />

      <Fold title="What Become leader does" open={explain} onToggle={() => setExplain(!explain)}>
        <ol class={styles.steps}>
          <li>
            <strong>This board starts a new partition with itself as leader.</strong> It is the same
            Thread network (same name, key, channel and devices); only the partition is new.
          </li>
          <li>
            <strong>The other routers move over.</strong>{' '}
            {`They see a partition with a higher leader weight and join it, the current leader (${v.who}) included, which becomes a normal router. Their end devices follow them.`}
          </li>
          <li>
            <strong>Traffic pauses briefly.</strong> While routers rejoin, mesh traffic can drop for
            a few seconds. Devices keep their addresses, and nothing needs to be paired again.
          </li>
          <li>
            <strong>Nothing else changes.</strong>{' '}
            {`The network settings (dataset) stay the same, and ${v.who} keeps working as a border router.`}
          </li>
        </ol>
        <p class={styles.text}>
          <strong>Afterwards:</strong> the role is not saved, only the weight is. If this board is
          offline for more than about 2 minutes (a quick restart keeps the role), another router
          takes over and keeps it, even with a lower weight. Press Become leader again then. The
          higher weight only decides who wins when partitions merge, for example after the leader is
          lost.
        </p>
        <p class={styles.text}>
          <strong>Why it can be greyed out:</strong> OpenThread only lets a router take over from a
          leader with a strictly lower weight, so a misconfigured board can't steal the role back
          and forth.
        </p>
      </Fold>

      <ConfirmDialog
        open={asking}
        title="Become leader?"
        confirmLabel="Become leader"
        onCancel={() => setAsking(false)}
        onConfirm={() => {
          setAsking(false);
          void becomeLeader();
        }}
      >
        <p>
          {`This board starts a new partition with itself as leader (weight ${v.ownWeight}). The other routers, including `}
          <strong>{v.who}</strong>
          {` (weight ${v.leaderWeight}), move over to it.`}
        </p>
        <ul>
          <li>Same network: dataset, addresses and pairings don't change.</li>
          <li>Mesh traffic can drop for a few seconds while routers rejoin.</li>
          <li>{`${v.who} becomes a normal router and keeps working as a border router.`}</li>
        </ul>
      </ConfirmDialog>
    </>
  );
}
