import { useState } from 'preact/hooks';
import type { ChannelInfo, DeviceChannels, DeviceStatus } from '../../api/types';
import { hrefFor } from '../../shell/nav';
import { Button } from '../../ui/button';
import { ConfirmDialog } from '../../ui/confirm_dialog';
import { Field } from '../../ui/field';
import { MessageLine } from '../../ui/message_line';
import { Modal } from '../../ui/modal';
import { Segmented } from '../../ui/segmented';
import styles from './configure_dialog.module.css';
import {
  BAUDS,
  cardWhy,
  closingNote,
  currentMode,
  type Draft,
  external,
  MODES,
  moveText,
  plan,
  present,
  proxyOf,
  rebootNote,
  subtitle,
  threadElsewhere,
  USBIP_REASON,
} from './logic';
import { draftOf, isWired } from './wired_logic';

type Props = {
  ch: ChannelInfo;
  snap: DeviceChannels | null;
  status: DeviceStatus | null;
  busy: boolean;
  onClose: () => void;
  /** Sends the plan's requests; resolves with the error text, or null when the dialog can close. */
  onSave: (requests: Record<string, unknown>[], fromId: string | null) => Promise<string | null>;
  onForget: () => Promise<string | null>;
};

type Line = { text: string; tone: 'plain' | 'error' };

function initialDraft(ch: ChannelInfo): Draft {
  const p = proxyOf(ch);
  return {
    pick: currentMode(ch),
    touched: false,
    direction: p.direction,
    adapter: p.adapter,
    framing: p.framing,
    host: p.host,
    port: String(p.port),
    baud: String(ch.line?.baud ?? BAUDS[0]),
    flow: !!ch.caps?.flow_control && !!ch.line?.flow_control,
    wiring: isWired(ch) ? draftOf(ch) : null,
  };
}

function proxyHint(d: Draft): string {
  if (d.direction === 'connect')
    return 'The board dials out and retries every 1 to 30 s while the host is away.';
  if (d.adapter === 'udp')
    return 'The first address that sends becomes the peer; others are dropped until it has been silent for 30 s.';
  return 'The first client to connect keeps the radio until it disconnects.';
}

/** Configure one radio: its mode (a group of mode cards), its RCP proxy and serial line settings, and Forget. */
export function ConfigureDialog({ ch, snap, status, busy, onClose, onSave, onForget }: Props) {
  const [d, setD] = useState<Draft>(() => initialDraft(ch));
  const [line, setLine] = useState<Line>({ text: '', tone: 'plain' });
  const [asking, setAsking] = useState(false);
  const set = (patch: Partial<Draft>) => setD((prev) => ({ ...prev, ...patch }));

  const gone = !present(ch);
  const isExternal = external(snap, ch);
  const from = threadElsewhere(snap, ch, status);
  const moveHere = d.pick === 'otbr' && ch.mode !== 'otbr';
  const reboot = rebootNote(snap, ch, d.pick, status);
  const closing = closingNote(snap, ch, d.pick);
  const flowOk = !!ch.caps?.flow_control;
  const baud = ch.line?.baud;
  const bauds = baud && !BAUDS.includes(baud) ? [...BAUDS, baud] : BAUDS;

  const save = async () => {
    if (busy) return;
    const p = plan(ch, snap, d, status);
    if ('error' in p) {
      setLine({ text: p.error, tone: 'error' });
      return;
    }
    if (p.requests.length === 0) {
      onClose();
      return;
    }
    setLine({ text: 'Saving...', tone: 'plain' });
    const error = await onSave(p.requests, from?.id ?? null);
    if (error === null) onClose();
    else setLine({ text: error, tone: 'error' });
  };

  const forget = async () => {
    setAsking(false);
    const error = await onForget();
    if (error === null) onClose();
    else setLine({ text: error, tone: 'error' });
  };

  return (
    <Modal
      open={true}
      title={ch.label}
      onClose={onClose}
      footer={
        <>
          {gone && !isExternal && (
            <Button disabled={busy} onClick={() => setAsking(true)}>
              Forget this radio
            </Button>
          )}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={busy} onClick={() => void save()}>
            {moveHere && from ? 'Move Thread here' : 'Save'}
          </Button>
        </>
      }
    >
      <p class={styles.sub}>{subtitle(ch)}</p>
      {gone && (
        <p class={styles.warn}>
          {isExternal
            ? `${ch.channel_reason || USBIP_REASON}. Its mode and settings are kept and apply again once USB/IP is off; the mode cannot be changed meanwhile.`
            : 'Unplugged. Changes are stored and apply when it is plugged in again; the mode can only be changed while it is plugged in.'}
        </p>
      )}
      {isExternal && (
        <p>
          <a href={hrefFor('usbip')}>Open the USB/IP page</a>
        </p>
      )}

      <div class={styles.cards} role="radiogroup" aria-label="Mode">
        {MODES.map((m) => {
          const why = cardWhy(m.id, ch, snap);
          return (
            // biome-ignore lint/a11y/useSemanticElements: a mode card holds a name, a description and a reason, which a radio input cannot
            <button
              key={m.id}
              type="button"
              role="radio"
              class={styles.card}
              data-mode={m.id}
              aria-checked={d.pick === m.id ? 'true' : 'false'}
              disabled={!!why}
              onClick={() => set({ pick: m.id, touched: true })}
            >
              <strong>{m.name}</strong>
              <span class={styles.desc}>{m.desc}</span>
              {why && <span class={styles.why}>{why}</span>}
            </button>
          );
        })}
      </div>

      {moveHere && (
        <p class={styles.note} data-testid="otbr-note">
          {reboot || moveText(snap, ch, status)}
        </p>
      )}
      {reboot && !moveHere && (
        <p class={styles.warn} data-testid="zigbee-note">
          {reboot}
        </p>
      )}
      {closing && (
        <p class={styles.warn} data-testid="close-note">
          {closing}
        </p>
      )}

      {d.pick === 'rcp-proxy' && (
        <div class={styles.panel}>
          <h3 class={styles.panelTitle}>RCP proxy</h3>
          <Segmented
            label="Direction"
            options={[
              { value: 'listen', text: 'Listen' },
              { value: 'connect', text: 'Connect' },
            ]}
            value={d.direction}
            onChange={(direction) => set({ direction })}
          />
          <Segmented
            label="Network adapter"
            options={[
              { value: 'tcp', text: 'TCP' },
              { value: 'udp', text: 'UDP' },
            ]}
            value={d.adapter}
            onChange={(adapter) => set({ adapter })}
          />
          <div class={styles.row}>
            {d.direction === 'connect' && (
              <Field label="Host">
                <input
                  type="text"
                  size={20}
                  value={d.host}
                  onInput={(e) => set({ host: (e.currentTarget as HTMLInputElement).value })}
                />
              </Field>
            )}
            <Field label={d.direction === 'connect' ? 'Remote port' : 'Local port'}>
              <input
                type="text"
                inputMode="numeric"
                size={6}
                value={d.port}
                onInput={(e) => set({ port: (e.currentTarget as HTMLInputElement).value })}
              />
            </Field>
          </div>
          {d.adapter === 'udp' && (
            <Segmented
              label="Framing"
              options={[
                { value: 'hdlc', text: 'HDLC frames' },
                { value: 'raw', text: 'Raw (testing)' },
              ]}
              value={d.framing}
              onChange={(framing) => set({ framing })}
            />
          )}
          <p class={styles.hint}>{proxyHint(d)}</p>
        </div>
      )}

      {ch.usb && (
        <div class={styles.panel}>
          <h3 class={styles.panelTitle}>Serial line</h3>
          <Field label="Baud">
            <select
              value={d.baud}
              onChange={(e) => set({ baud: (e.currentTarget as HTMLSelectElement).value })}
            >
              {bauds.map((b) => (
                <option key={b} value={String(b)}>
                  {b}
                </option>
              ))}
            </select>
          </Field>
          <label class={styles.check}>
            <input
              type="checkbox"
              checked={flowOk && d.flow}
              disabled={!flowOk}
              onChange={(e) => set({ flow: (e.currentTarget as HTMLInputElement).checked })}
            />{' '}
            Hardware flow control
          </label>
          <p class={styles.hint}>
            {flowOk
              ? 'CP210x bridges only; needed by EFR32 radios at 460800.'
              : 'Not supported by this USB bridge.'}
          </p>
        </div>
      )}

      <div data-testid="dialog-message">
        <MessageLine text={line.text} tone={line.tone} />
      </div>

      {asking && (
        <ConfirmDialog
          open={true}
          title={`Forget ${ch.label}`}
          confirmLabel="Forget"
          onConfirm={() => void forget()}
          onCancel={() => setAsking(false)}
        >
          <p>{`Forget ${ch.label}? Its stored settings are deleted.`}</p>
        </ConfirmDialog>
      )}
    </Modal>
  );
}
