import { hrefFor } from '../../shell/nav';
import { Button } from '../../ui/button';
import { Chip } from '../../ui/chip';
import { Field } from '../../ui/field';
import { MessageLine } from '../../ui/message_line';
import { Row } from '../../ui/row';
import { pingView } from './logic';
import styles from './mesh_tools_page.module.css';
import { ping, toolsState } from './tools_state';

const LOSS_TONE = { ok: 'ok', warn: 'warn', bad: 'bad' } as const;

/** Ping an IPv6 address from the border router. The board answers once, when the ping has ended. */
export function PingSection() {
  const s = toolsState;
  const busy = s.pingBusy.value;
  const result = s.pingResult.value;
  const view = result ? pingView(result) : null;

  return (
    <>
      <p class={styles.text}>
        Send ICMPv6 echo requests from the Thread Border Router to an IPv6 address on the Thread
        mesh or beyond. You can also ping a node from the <a href={hrefFor('topology')}>Topology</a>{' '}
        page.
      </p>
      <form
        class={styles.form}
        onSubmit={(e) => {
          e.preventDefault();
          void ping();
        }}
      >
        <Field
          label="Destination IPv6 Address"
          hint="Enter a Thread mesh-local, link-local, or routable IPv6 address"
        >
          <input
            type="text"
            class={styles.mono}
            autocomplete="off"
            spellcheck={false}
            placeholder="e.g. fd11:22::1 or fe80::1"
            value={s.pingAddress.value}
            disabled={busy}
            onInput={(e) => {
              s.pingAddress.value = e.currentTarget.value;
            }}
          />
        </Field>
        <div class={styles.pair}>
          <Field label="Count" hint="Number of echo requests (1–10)">
            <input
              type="text"
              inputMode="numeric"
              value={s.pingCount.value}
              disabled={busy}
              onInput={(e) => {
                s.pingCount.value = e.currentTarget.value;
              }}
            />
          </Field>
          <Field label="Payload Size (bytes)" hint="Payload size excluding headers (4–512)">
            <input
              type="text"
              inputMode="numeric"
              value={s.pingSize.value}
              disabled={busy}
              onInput={(e) => {
                s.pingSize.value = e.currentTarget.value;
              }}
            />
          </Field>
        </div>
        <div class={styles.actions}>
          <Button variant="primary" disabled={busy} onClick={() => void ping()}>
            {busy ? 'Pinging...' : 'Ping'}
          </Button>
        </div>
      </form>
      <MessageLine text={s.pingLine.value.text} tone={s.pingLine.value.tone} />

      {view && (
        <div class={styles.result}>
          <pre class={styles.replies}>
            {view.lines.map((line, i) => (
              // Two replies can read the same, and the lines of one answer never change order.
              <span key={i}>{`${line}\n`}</span>
            ))}
          </pre>
          <Row label="Packets" value={view.summary.packets} />
          <div class={styles.lossRow}>
            <span class={styles.muted}>Packet Loss</span>
            <Chip tone={LOSS_TONE[view.summary.lossTone]}>{view.summary.loss}</Chip>
          </div>
          {view.summary.rtt && <Row label="RTT (min/avg/max)" value={view.summary.rtt} />}
        </div>
      )}
    </>
  );
}
