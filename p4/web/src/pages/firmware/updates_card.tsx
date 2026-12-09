import { useState } from 'preact/hooks';
import { status, update } from '../../state/board';
import { operation } from '../../state/operation';
import { Button } from '../../ui/button';
import { Chip } from '../../ui/chip';
import { ConfirmDialog } from '../../ui/confirm_dialog';
import { MessageLine } from '../../ui/message_line';
import { Row } from '../../ui/row';
import styles from './firmware_page.module.css';
import { checkAgain, fw, installUpdate } from './firmware_state';
import {
  checkedText,
  linkUrl,
  releaseName,
  repoLabel,
  updateAction,
  updateChip,
  updateHint,
  updateQuestion,
  versionRow,
} from './logic';

function VersionRow({ label, row }: { label: string; row: { value: string; was: string } }) {
  return (
    <div class={styles.fact}>
      <span class={styles.muted}>{label}</span>
      <span class={styles.factValue}>
        <span class={styles.mono}>{row.value}</span>
        {row.was && <span class={styles.muted}>{row.was}</span>}
      </span>
    </div>
  );
}

/** The latest GitHub release against what the board runs, and Install. Checked only while this page is open. */
export function UpdatesCard() {
  const u = update.value;
  const s = status.value;
  const [asking, setAsking] = useState(false);
  const busy = operation.value !== null;
  const checking = u?.state === 'checking';
  const line = fw.lines.upd.value;
  const chip = u ? updateChip(u) : { text: 'Not checked', tone: 'plain' as const };
  const action = u ? updateAction(u) : null;
  const repo = u?.repo_url ? linkUrl(u.repo_url) : null;
  const notes = linkUrl(u?.release?.url);
  const runApp = s?.app?.version ?? u?.running?.app;
  const runRcp = s ? s.rcp?.installed : u?.running?.rcp;

  return (
    <div class={styles.card}>
      <p class={styles.text}>
        <Chip tone={chip.tone}>{chip.text}</Chip> The latest release of{' '}
        {repo ? (
          <a href={repo} target="_blank" rel="noopener">
            {repoLabel(repo)}
          </a>
        ) : (
          (u?.repo_url && repoLabel(u.repo_url)) || 'the repository'
        )}
        .
      </p>
      <div class={styles.fact}>
        <span class={styles.muted}>Latest release</span>
        <span class={styles.factValue}>
          {u?.release ? (
            <span>
              {u.release.tag || 'latest'}
              {notes && (
                <>
                  {' · '}
                  <a href={notes} target="_blank" rel="noopener">
                    release notes
                  </a>
                </>
              )}
            </span>
          ) : (
            '-'
          )}
        </span>
      </div>
      <VersionRow
        label="Border Router"
        row={versionRow(u?.release?.app, runApp, u?.app === 'older')}
      />
      <VersionRow label="Radio firmware" row={versionRow(u?.release?.rcp, runRcp, false)} />
      <Row label="Checked" value={u ? checkedText(u) : '-'} />
      <p class={styles.hint}>
        {u
          ? updateHint(u, s?.fault_reason)
          : 'The board downloads the bundle and, when it differs, the radio firmware from the same release, then reboots.'}
      </p>
      <div class={styles.actions}>
        {action && (
          <Button
            variant={action.primary ? 'primary' : 'plain'}
            disabled={busy || checking}
            onClick={() => setAsking(true)}
          >
            {action.label}
          </Button>
        )}
        <Button disabled={busy || checking} onClick={() => void checkAgain()}>
          Check again
        </Button>
      </div>
      <div data-testid="upd-message">
        <MessageLine text={line.text} tone={line.tone} />
      </div>
      {asking && u && action && (
        <ConfirmDialog
          open={true}
          title={`Install ${releaseName(u)}`}
          confirmLabel={action.label}
          onConfirm={() => {
            setAsking(false);
            void installUpdate();
          }}
          onCancel={() => setAsking(false)}
        >
          <p>{updateQuestion(u, runApp, s?.fault_reason)}</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
