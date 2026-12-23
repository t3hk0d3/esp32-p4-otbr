import { useEffect, useRef, useState } from 'preact/hooks';
import { request } from '../api/client';
import type { DeviceNetwork } from '../api/types';
import { monotonicMs } from '../lib/clock';
import { errorMessage } from '../lib/errors';
import { TRIAL_KEPT_FROM } from '../lib/words';
import { network, refreshNetwork } from '../state/board';
import { Button } from '../ui/button';
import { hrefFor } from './nav';
import { trialView } from './status_logic';
import styles from './trial_banner.module.css';

/** The network settings trial: countdown and Keep new settings, above every page while a trial runs. */
export function TrialBanner() {
  const n = network.value;
  // The board's remaining_s is the truth when its answer arrives: every answer re-syncs the countdown.
  const answer = useRef<{ n: DeviceNetwork | null; at: number }>({ n: null, at: 0 });
  if (answer.current.n !== n) answer.current = { n, at: monotonicMs() };
  const [now, setNow] = useState(() => monotonicMs());
  const [kept, setKept] = useState<DeviceNetwork | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const running = typeof n?.trial?.remaining_s === 'number';

  useEffect(() => {
    if (!running) return;
    setMessage('');
    const timer = setInterval(() => setNow(monotonicMs()), 1000);
    return () => clearInterval(timer);
  }, [running]);

  const at = answer.current.at;
  const view = trialView(n, Math.max(now, at), at);

  async function keep() {
    const trial = n;
    setBusy(true);
    setMessage('');
    const r = await request('POST', '/device/network/confirm');
    if (r.ok) {
      setKept(trial);
      setMessage('New settings kept.');
      await refreshNetwork();
    } else {
      setMessage(errorMessage(r));
    }
    setBusy(false);
  }

  return (
    <>
      {view.active && kept !== n && (
        <section class={styles.banner} aria-label="Network settings trial">
          <div class={styles.row}>
            <div class={styles.clock}>
              <span class={styles.time}>{view.remainingText}</span>
              <span class={styles.unit}>left</span>
            </div>
            <div class={styles.text}>
              <strong>New network settings are on trial</strong>
              <p>
                {`The board goes back to the previous settings unless you keep them from ${TRIAL_KEPT_FROM}. `}
                <a href={hrefFor('ethernet')}>See the settings</a>
              </p>
            </div>
            <Button variant="primary" onClick={keep} disabled={busy}>
              Keep new settings
            </Button>
          </div>
          <div class={styles.track} aria-hidden="true">
            <div class={styles.fill} style={{ width: `${view.leftPct}%` }} />
          </div>
        </section>
      )}
      <p class={styles.message} role="status">
        {message}
      </p>
    </>
  );
}
