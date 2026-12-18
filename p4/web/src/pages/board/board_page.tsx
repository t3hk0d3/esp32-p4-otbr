import { useEffect, useRef, useState } from 'preact/hooks';
import { durationText } from '../../lib/format';
import { stripSegments } from '../../shell/status_logic';
import { reachable, refreshStatus, status } from '../../state/board';
import { Button } from '../../ui/button';
import { ConfirmDialog } from '../../ui/confirm_dialog';
import { Led } from '../../ui/led';
import { Panel } from '../../ui/panel';
import { Row } from '../../ui/row';
import { STALE_TEXT } from '../overview/logic';
import styles from './board_page.module.css';
import { type DiagPoller, diagState, startDiagPoller } from './diag_poller';
import {
  loadText,
  lockRows,
  memoryRows,
  type RebootPhase,
  reboot,
  rebootBusy,
  rebootText,
  taskRows,
  temperatureText,
  untrackedText,
  uptimeSeconds,
} from './logic';

const DASH = '-';

/** The Reboot button, its confirmation and the line that follows the reboot through to "Back". */
function RebootControl({ baseline, onBack }: { baseline: number | null; onBack: () => void }) {
  const [asking, setAsking] = useState(false);
  const [phase, setPhase] = useState<RebootPhase>({ kind: 'idle' });
  const controller = useRef<AbortController | null>(null);
  const button = useRef<HTMLButtonElement>(null);

  // A reboot flow still running when the page goes away stops probing.
  useEffect(() => () => controller.current?.abort(), []);

  const start = () => {
    setAsking(false);
    const c = new AbortController();
    controller.current = c;
    void reboot(baseline, c.signal, (p) => {
      if (c.signal.aborted) return;
      setPhase(p);
      if (p.kind === 'back') onBack();
    });
  };

  const text = rebootText(phase);
  return (
    <div class={styles.reboot}>
      <Button ref={button} disabled={rebootBusy(phase)} onClick={() => setAsking(true)}>
        Reboot
      </Button>
      <p class={styles.rebootText} role="status">
        {text}
      </p>
      <ConfirmDialog
        open={asking}
        title="Reboot the board"
        confirmLabel="Reboot"
        onConfirm={start}
        onCancel={() => setAsking(false)}
      >
        <p>Reboot the board now? It does not answer for a minute or so.</p>
      </ConfirmDialog>
    </div>
  );
}

/**
 * The board itself: status, uptime, last reset and Reboot, load, memory, chip temperature, tasks and OpenThread lock
 * statistics. Reads only /device/diag (and /device/status for the light), so it renders with the radio in fault and
 * with Thread stopped. While the board does not answer, the last values stay, marked stale.
 */
export function BoardPage() {
  const poller = useRef<DiagPoller | null>(null);
  useEffect(() => {
    const p = startDiagPoller();
    poller.current = p;
    return () => {
      p.stop();
      poller.current = null;
    };
  }, []);

  const { diag, silent, note } = diagState.value;
  const stale = !reachable.value || silent;
  const s = status.value;
  const board = stripSegments(s, null, reachable.value)[0];
  const up = uptimeSeconds(diag, s?.uptime_s);
  const tasks = taskRows(diag);
  const lock = lockRows(diag);
  const untracked = untrackedText(diag?.tasks_untracked);

  return (
    <div class={styles.board} data-stale={stale ? true : undefined}>
      <h1 class="visually-hidden">Board</h1>
      {stale && <p class={styles.note}>{STALE_TEXT}</p>}
      {note && <p class={styles.note}>{note}</p>}
      <div class={styles.panels}>
        <Panel title="Board status">
          {board && (
            <div class={styles.health}>
              <Led health={board.health} />
              <strong>{board.title}</strong>
              {board.health === 'fault' && board.line && <span>{board.line}</span>}
            </div>
          )}
          <Row label="Uptime" value={up === null ? DASH : durationText(up)} />
          <Row label="Last reset" value={diag?.reset_reason || DASH} />
          <RebootControl
            baseline={diag?.uptime_s ?? null}
            onBack={() => {
              void refreshStatus();
              poller.current?.refreshNow();
            }}
          />
        </Panel>
        <Panel title="Load">
          {(diag?.cpu ?? []).map((c) => (
            <div key={c.core} class={styles.meter}>
              <div class={styles.meterHead}>
                <span>{`Core ${c.core}`}</span>
                <span>{loadText(c.load_pct)}</span>
              </div>
              <span class={styles.bar} aria-hidden="true">
                <span
                  class={styles.fill}
                  style={{ width: `${Math.min(100, Math.max(0, c.load_pct['10s'] ?? 0))}%` }}
                />
              </span>
            </div>
          ))}
          {!diag && <Row label="CPU" value={DASH} />}
          <p class={styles.hint}>Over the last 1, 10 and 60 s.</p>
        </Panel>
        <Panel title="Memory">
          {memoryRows(diag).map((r) => (
            <Row key={r.label} label={r.label} value={r.value} />
          ))}
        </Panel>
        <Panel title="Chip temperature">
          <Row label="Temperature" value={temperatureText(diag?.chip_temperature_c)} />
        </Panel>
      </div>
      <Panel title="Tasks">
        <div class={styles.scroll}>
          <table class={styles.table}>
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">State</th>
                <th scope="col" class={styles.num}>
                  Core
                </th>
                <th scope="col" class={styles.num}>
                  Priority
                </th>
                <th scope="col" class={styles.num}>
                  CPU 1 / 10 / 60 s
                </th>
                <th scope="col" class={styles.num}>
                  Stack free
                </th>
              </tr>
            </thead>
            <tbody>
              {tasks.map((t) => (
                <tr key={t.name}>
                  <th scope="row">{t.name}</th>
                  <td>{t.state}</td>
                  <td class={styles.num}>{t.core}</td>
                  <td class={styles.num}>{t.priority}</td>
                  <td class={styles.num}>{t.cpu}</td>
                  <td class={styles.num} data-low={t.stackLow ? true : undefined}>
                    {t.stackLow ? `${t.stack}, low` : t.stack}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {tasks.length === 0 && <p class={styles.hint}>No task list yet.</p>}
        {untracked && <p class={styles.hint}>{untracked}</p>}
      </Panel>
      <Panel title="OpenThread lock">
        <div class={styles.scroll}>
          <table class={styles.table}>
            <thead>
              <tr>
                <th scope="col">Period</th>
                <th scope="col" class={styles.num}>
                  Acquisitions
                </th>
                <th scope="col" class={styles.num}>
                  Longest hold
                </th>
                <th scope="col">Longest holder</th>
                <th scope="col" class={styles.num}>
                  Longest wait
                </th>
              </tr>
            </thead>
            <tbody>
              {lock.map((r) => (
                <tr key={r.period}>
                  <th scope="row">{r.period}</th>
                  <td class={styles.num}>{r.acquisitions}</td>
                  <td class={styles.num}>{r.hold}</td>
                  <td>{r.holder}</td>
                  <td class={styles.num}>{r.wait}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {lock.length === 0 && <p class={styles.hint}>No lock figures yet.</p>}
      </Panel>
    </div>
  );
}
