import { useEffect, useState } from 'preact/hooks';
import { monotonicMs } from '../lib/clock';
import { lastAnswerAt, reachable } from '../state/board';
import styles from './offline_banner.module.css';
import { offlineText } from './status_logic';

/** Above every page at every size while the board does not answer; it goes away on the next answer. */
export function OfflineBanner() {
  const down = !reachable.value;
  const [now, setNow] = useState(() => monotonicMs());

  useEffect(() => {
    if (!down) return;
    setNow(monotonicMs());
    const timer = setInterval(() => setNow(monotonicMs()), 1000);
    return () => clearInterval(timer);
  }, [down]);

  const text = down ? offlineText(lastAnswerAt.value, now) : null;
  return (
    <div class={styles.banner} role="status" data-offline>
      {text && (
        <>
          <strong>{text.title}</strong> <span class={styles.line}>{text.line}</span>
        </>
      )}
    </div>
  );
}
