import { useEffect } from 'preact/hooks';
import { PHONE_QUERY, useMedia } from '../../lib/media';
import { ProblemRows } from '../../shell/problem_rows';
import { problemRows } from '../../shell/status_logic';
import { auth } from '../../state/auth';
import { network, reachable, status, update, zigbee } from '../../state/board';
import { CopyField } from '../../ui/copy_field';
import { Panel } from '../../ui/panel';
import { Row } from '../../ui/row';
import { extras, startOverviewPoller } from './extras';
import { LiveList } from './live_list';
import { type OverviewData, overviewPanels, type PanelView, STALE_TEXT } from './logic';
import styles from './overview_page.module.css';

function OverviewPanel({ view }: { view: PanelView }) {
  const line = view.off ?? view.note;
  return (
    <Panel title={view.title} action={view.open}>
      {view.copy && <CopyField label={view.copy.label} value={view.copy.value} />}
      {view.rows.map((r) => (
        <Row key={r.label} label={r.label} value={r.value} />
      ))}
      {line && (
        <p class={styles.off}>
          {line.text} <a href={line.href}>{line.label}</a>
        </p>
      )}
    </Panel>
  );
}

/**
 * Home: problem rows, then panels on wide and tablet screens (the shell shows the strip above) or the live list on a
 * phone. While the board does not answer, the last values stay, marked stale, and come back to life on their own.
 */
export function OverviewPage() {
  const phone = useMedia(PHONE_QUERY);
  useEffect(() => startOverviewPoller(), []);

  const answering = reachable.value;
  const data: OverviewData = {
    status: status.value,
    network: network.value,
    zigbee: zigbee.value,
    update: update.value,
    ...extras.value,
  };
  return (
    <div class={styles.overview} data-stale={answering ? undefined : true}>
      <h1 class="visually-hidden">Overview</h1>
      {!answering && <p class={styles.stale}>{STALE_TEXT}</p>}
      <ProblemRows rows={problemRows(data)} />
      {phone ? (
        <LiveList data={data} reachable={answering} />
      ) : (
        <div class={styles.panels}>
          {overviewPanels(data, window.location.host, auth.value?.enabled).map((p) => (
            <OverviewPanel key={p.id} view={p} />
          ))}
        </div>
      )}
    </div>
  );
}
