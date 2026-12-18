import { useEffect, useState } from 'preact/hooks';
import { wallMs } from '../../lib/clock';
import { hrefFor } from '../../shell/nav';
import { operation } from '../../state/operation';
import { usePagePoller } from '../../state/use_page_poller';
import { Button } from '../../ui/button';
import { Chip } from '../../ui/chip';
import { MessageLine } from '../../ui/message_line';
import { Panel } from '../../ui/panel';
import { Row } from '../../ui/row';
import { Segmented } from '../../ui/segmented';
import { Switch } from '../../ui/switch';
import {
  blockedText,
  deviceFacts,
  hostOnly,
  interfaceName,
  pendingText,
  rebootText,
  sinceText,
  startFailed,
  statFigures,
  switchText,
  view,
} from './logic';
import styles from './usbip_page.module.css';
import { kickClient, loadUsbip, saveEnabled, usbipState } from './usbip_state';

const POLL_MS = 3000;

/** A command box: one line per row, comment lines dimmed. */
function Commands({ lines }: { lines: string[] }) {
  return (
    <pre class={styles.commands}>
      {lines.map((l) => (
        <span
          key={l}
          class={l.startsWith('#') || l.startsWith('REM ') ? styles.comment : undefined}
        >
          {`${l}\n`}
        </span>
      ))}
    </pre>
  );
}

/**
 * USB/IP: share the device on the USB-A port over the network. Reads /device/usbip every 3 s; the switch stages a
 * change that Save and Reboot sends.
 */
export function UsbipPage() {
  usePagePoller(loadUsbip, POLL_MS);
  const s = usbipState.status.value;
  const busy = operation.value !== null;
  const [staged, setStaged] = useState<boolean | null>(null);
  const [os, setOs] = useState<'linux' | 'windows'>('linux');

  // The stored value caught up with the staged one (changed in another tab): nothing waits any more.
  useEffect(() => {
    if (s && staged !== null && s.enabled === staged) setStaged(null);
  }, [s, staged]);

  const v = view(s, location.host);
  const saving = usbipState.saving.value;
  const shown = staged ?? saving ?? s?.enabled ?? false;
  const line = usbipState.line.value;
  const refused = usbipState.refused.value;
  const stale = usbipState.stale.value;

  const stage = () => {
    if (!s || busy) return;
    const next = !shown;
    setStaged(next === s.enabled ? null : next);
    usbipState.refused.value = null;
    usbipState.line.value = { text: '', tone: 'plain' };
  };

  const save = () => {
    if (staged === null || busy) return;
    const value = staged;
    setStaged(null);
    void saveEnabled(value).then(() => loadUsbip());
  };

  return (
    <div class={styles.page}>
      <div class={styles.head}>
        <h1 class={styles.title}>USB/IP</h1>
        <span data-testid="usbip-chip">
          <Chip tone={v.chip.tone}>{v.chip.text}</Chip>
        </span>
      </div>
      <p class={styles.lead}>
        Share the device on the USB-A port with another computer over the network. That computer's
        own drivers run it, so it works with devices this board has no driver for.
      </p>
      {stale && <p class={styles.warn}>{stale}</p>}

      <Panel title="Export the USB port">
        <Switch
          label="Export the USB port"
          checked={shown}
          disabled={!s || busy}
          onChange={stage}
        />
        {saving === null && <p class={styles.text}>{switchText(s)}</p>}
        <p class={styles.hint}>
          No password and no encryption: anyone on the {interfaceName(s)} can take the device and do
          anything with it, including flashing it.
        </p>
        {staged !== null && (
          <div class={styles.saveRow}>
            <p class={styles.text}>{rebootText(staged)}</p>
            <Button variant="primary" disabled={busy} onClick={save}>
              Save and Reboot
            </Button>
          </div>
        )}
        <div data-testid="usbip-message">
          <MessageLine text={line.text} tone={line.tone} />
        </div>
        {refused !== null && (
          <p class={styles.warn} data-testid="usbip-refused">
            {refused} Change it on the <a href={hrefFor('radios')}>Radios page</a>, then turn USB/IP
            on.
          </p>
        )}
        {s?.state === 'blocked' && (
          <p class={styles.warn}>
            {blockedText(s)} <a href={hrefFor('radios')}>Open Radios</a>
          </p>
        )}
        {s && startFailed(s) && (
          <p class={styles.warn}>{`${s.reason}. Reboot the board to try again.`}</p>
        )}
        {s?.pending_reboot && s.state !== 'blocked' && <p class={styles.warn}>{pendingText(s)}</p>}
      </Panel>

      {s && v.show.device && (
        <div class={styles.cards}>
          <Panel title="Device on the port">
            {s.device ? (
              <>
                <p class={styles.devName}>
                  {s.device.product || `${s.device.vid}:${s.device.pid}`}
                </p>
                {s.device.manufacturer && <p class={styles.hint}>{s.device.manufacturer}</p>}
                {s.state === 'unsupported' && (
                  <p class={styles.bad}>{s.reason || 'This device cannot be exported.'}</p>
                )}
                {deviceFacts(s.device).map(([k, val]) => (
                  <Row key={k} label={k} value={val} />
                ))}
              </>
            ) : (
              <p class={styles.hint}>Nothing is plugged into the USB-A port.</p>
            )}
          </Panel>

          <Panel title="Client">
            {s.client ? (
              <>
                <Row label="Computer" value={hostOnly(s.client.addr)} />
                <Row label="Since" value={sinceText(s.client.since, wallMs())} />
                <p class={styles.hint}>
                  Only one computer at a time. Kick drops it; the device is reset and offered again.
                </p>
                <Button disabled={busy} onClick={() => void kickClient()}>
                  Kick
                </Button>
              </>
            ) : (
              <p class={styles.hint}>
                {s.state === 'exportable' ? 'No computer has attached it yet.' : 'No client.'}
              </p>
            )}
          </Panel>

          <Panel title="Since boot">
            <div class={styles.tiles}>
              {statFigures(s).map((f) => (
                <div key={f.label} class={styles.tile}>
                  <span class={styles.tileLabel}>{f.label}</span>
                  <span class={styles.tileValue}>{f.value}</span>
                  <span class={styles.hint}>{f.sub}</span>
                </div>
              ))}
            </div>
          </Panel>

          <Panel title="How to attach">
            <Segmented
              label="System"
              options={[
                { value: 'linux', text: 'Linux' },
                { value: 'windows', text: 'Windows' },
              ]}
              value={os}
              onChange={setOs}
            />
            <Commands lines={os === 'linux' ? v.commands.linux : v.commands.windows} />
            <p class={styles.hint}>
              If the device resets or is unplugged, the computer sees it unplugged: attach again
              with the same command. For a device that should stay attached, run the attach in a
              retry loop or a systemd unit (see the docs). Not supported: hubs, audio/webcams
              (isochronous), more than one computer at a time.
            </p>
          </Panel>
        </div>
      )}
    </div>
  );
}
