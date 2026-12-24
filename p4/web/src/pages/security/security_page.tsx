import { useEffect, useState } from 'preact/hooks';
import { hrefFor } from '../../shell/nav';
import { usePagePoller } from '../../state/use_page_poller';
import { Chip } from '../../ui/chip';
import { TokenDialog } from '../../ui/token_dialog';
import { LoginSection } from './login_section';
import styles from './security_page.module.css';
import { loadSecurity, resetSecurity, securityState } from './security_state';
import { TokensSection } from './tokens_section';

const POLL_MS = 10000;

/** Who may use the board: the login of the web UI, and the API tokens of Home Assistant, monitoring and scripts. */
export function SecurityPage() {
  usePagePoller(loadSecurity, POLL_MS);
  // The next visit asks a board without a login again: it may have new firmware.
  useEffect(() => resetSecurity, []);
  const [creating, setCreating] = useState(false);
  const { data, missing, stale } = securityState;
  const d = data.value;
  return (
    <div class={styles.page}>
      <div class={styles.top}>
        <h1 class={styles.title}>Security</h1>
        {d && (
          <Chip tone={d.enabled ? 'ok' : 'warn'}>
            {d.enabled ? 'Login on' : 'Open to your network'}
          </Chip>
        )}
      </div>
      {missing.value && (
        <p class={styles.muted}>
          This firmware has no login yet. Update it on the{' '}
          <a href={hrefFor('firmware')}>Firmware</a> page.
        </p>
      )}
      {stale.value && (
        <p class={styles.warn} role="status">
          {stale.value}
        </p>
      )}
      {d && <LoginSection data={d} />}
      {d && <TokensSection data={d} onNew={() => setCreating(true)} />}
      <TokenDialog
        open={creating}
        onClose={() => {
          setCreating(false);
          void loadSecurity();
        }}
      />
    </div>
  );
}
