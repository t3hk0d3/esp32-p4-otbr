import { useEffect, useState } from 'preact/hooks';
import { monotonicMs } from '../../lib/clock';
import { network } from '../../state/board';
import { Button } from '../../ui/button';
import { Chip } from '../../ui/chip';
import { Field } from '../../ui/field';
import { MessageLine } from '../../ui/message_line';
import { Row } from '../../ui/row';
import { Segmented } from '../../ui/segmented';
import styles from './ethernet_page.module.css';
import { blocked } from './network_state';
import { chip, dhcpHint, dirty, lastSynced, sourceLine, validate } from './time_logic';
import { discardTime, editTime, saveTime, time } from './time_state';

/** The board's clock in the browser's time zone, ticking each second from the last answer. */
function useBoardTime(): string {
  const st = time.st.value;
  const [now, setNow] = useState(() => monotonicMs());
  useEffect(() => {
    const t = setInterval(() => setNow(monotonicMs()), 1000);
    return () => clearInterval(t);
  }, []);
  if (!st || st.now === null) return 'Not set';
  const ms = st.now * 1000 + Math.max(0, now - time.readAtMs.value);
  return `${new Date(Math.floor(ms / 1000) * 1000).toLocaleString()} (your time zone; the board keeps UTC)`;
}

/** Time: the board asks a time server after every power-up. */
export function TimeSection() {
  const st = time.st.value;
  const form = time.form.value;
  const saved = time.saved.value;
  const line = time.line.value;
  const boardTime = useBoardTime();
  const off = blocked.value || time.saving.value;
  if (!st || !form || !saved)
    return (
      <div data-testid="tm-message">
        <MessageLine text={line.text} tone={line.tone} />
      </div>
    );
  const c = chip(st);
  const errors = validate(form);
  const isDirty = dirty(saved, form);
  const custom = form.mode === 'custom';
  const source = sourceLine(st, network.value);
  return (
    <div class={styles.form}>
      <p class={styles.text}>
        <Chip tone={c.tone}>{c.text}</Chip> The board has no battery clock. It asks a time server
        after every power-up, so that status pages and syslog show real dates.
      </p>
      <Row label="Board time" value={boardTime} />
      <Row label="Last synced" value={lastSynced(st)} />
      <div class={styles.v6}>
        <span class={styles.muted}>Server</span>
        <span class={styles.v6list}>
          {st.servers.length
            ? st.servers.map((s) => (
                <span key={s.address}>
                  <span class={styles.mono}>{s.address}</span>
                  {s.answered && (
                    <>
                      {' '}
                      <Chip tone="ok">answered</Chip>
                    </>
                  )}
                </span>
              ))
            : 'None'}
          {source && <span class={styles.muted}>{source}</span>}
        </span>
      </div>
      <label class={styles.check}>
        <input
          type="checkbox"
          checked={form.enabled}
          disabled={off}
          onChange={(e) => editTime({ enabled: (e.currentTarget as HTMLInputElement).checked })}
        />{' '}
        Set the clock from the network (NTP)
      </label>
      {form.enabled ? (
        <>
          <Segmented
            label="Time server"
            options={[
              { value: 'auto', text: 'Automatic' },
              { value: 'custom', text: 'Custom server' },
            ]}
            value={form.mode}
            disabled={off}
            onChange={(mode) => editTime({ mode })}
          />
          {custom ? (
            <Field
              label="Custom time server"
              hint={`A hostname or an IP address. The board uses only this server and does not fall back to another.${dhcpHint(st) ? ` ${dhcpHint(st)}` : ''}`}
              error={errors.server ?? (time.serverError.value || undefined)}
            >
              <input
                type="text"
                size={30}
                value={form.server}
                disabled={off}
                onInput={(e) => editTime({ server: (e.currentTarget as HTMLInputElement).value })}
              />
            </Field>
          ) : (
            <p class={styles.hint}>
              Automatic uses the server your router hands out. If it hands out none, the board asks
              pool.ntp.org.
            </p>
          )}
        </>
      ) : (
        <p class={styles.hint}>Off: the board never contacts a time server.</p>
      )}
      <div class={styles.actions}>
        <Button disabled={off || !isDirty} onClick={discardTime}>
          Discard
        </Button>
        <Button
          variant="primary"
          disabled={off || !isDirty || !!errors.server}
          onClick={() => void saveTime()}
        >
          Save
        </Button>
      </div>
      <div data-testid="tm-message">
        <MessageLine text={line.text} tone={line.tone} />
      </div>
    </div>
  );
}
