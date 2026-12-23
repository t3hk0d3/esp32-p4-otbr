import { useEffect, useState } from 'preact/hooks';
import type {
  ChannelInfo,
  DeviceChannels,
  DevicePins,
  DeviceStatus,
  PinRole,
} from '../../api/types';
import { hrefFor } from '../../shell/nav';
import { Button } from '../../ui/button';
import { ConfirmDialog } from '../../ui/confirm_dialog';
import { Field } from '../../ui/field';
import { MessageLine } from '../../ui/message_line';
import { Modal } from '../../ui/modal';
import { Segmented } from '../../ui/segmented';
import styles from './configure_dialog.module.css';
import { JumperPanel } from './jumper_panel';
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
import {
  draftOf,
  isLocked,
  isWired,
  refusedRole,
  WIRED_BAUDS,
  type WiringDraft,
} from './wired_logic';
import { loadPins, wired } from './wired_state';
import wiringStyles from './wiring.module.css';
import { WiringFields } from './wiring_fields';

type Props = {
  ch: ChannelInfo;
  snap: DeviceChannels | null;
  status: DeviceStatus | null;
  busy: boolean;
  onClose: () => void;
  /** Sends the plan's requests; resolves with the error text, or null when the dialog can close. */
  onSave: (requests: Record<string, unknown>[], fromId: string | null) => Promise<string | null>;
  onForget: () => Promise<string | null>;
  /** The board's header, for a wired radio's pin dropdowns; null while it is not read. */
  table: DevicePins | null;
  /** Deletes a wired radio; resolves like onForget. */
  onDelete: () => Promise<string | null>;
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

/**
 * Configure one radio: its mode (a group of mode cards), its RCP proxy and serial line settings, and Forget. A wired
 * radio also has its name, its wiring (changed only while its stored mode is off) and Delete.
 */
export function ConfigureDialog({
  ch,
  snap,
  status,
  busy,
  onClose,
  onSave,
  onForget,
  table,
  onDelete,
}: Props) {
  const [d, setD] = useState<Draft>(() => initialDraft(ch));
  const [line, setLine] = useState<Line>({ text: '', tone: 'plain' });
  const [asking, setAsking] = useState<'forget' | 'delete' | null>(null);
  const [invalid, setInvalid] = useState<PinRole | 'name' | null>(null);
  const set = (patch: Partial<Draft>) => setD((prev) => ({ ...prev, ...patch }));

  const wiredRadio = isWired(ch);
  const pinsError = wired.pinsError.value;
  const locked = isLocked(ch);
  const storedOff = ch.stored_mode === 'off';
  const wiring = d.wiring;
  // A wired radio's pin table is read when its dialog opens: another tab or the jumper setting may have changed it.
  useEffect(() => {
    if (wiredRadio) void loadPins();
  }, [wiredRadio]);
  /** A wiring change; flow control goes off with RTS or CTS, which it needs. */
  const setWiring = (next: WiringDraft) => {
    setInvalid(null);
    set({ wiring: next, ...(next.rts === '' || next.cts === '' ? { flow: false } : {}) });
  };

  // A wired radio is never unplugged: it is unavailable only for a moment, while a rewire or a delete closes it.
  const gone = !present(ch) && !wiredRadio;
  const isExternal = external(snap, ch);
  const from = threadElsewhere(snap, ch, status);
  const moveHere = d.pick === 'otbr' && ch.mode !== 'otbr';
  const reboot = rebootNote(snap, ch, d.pick, status);
  const closing = closingNote(snap, ch, d.pick);
  const flowOk = wiring ? wiring.rts !== '' && wiring.cts !== '' : !!ch.caps?.flow_control;
  const baud = ch.line?.baud;
  const speeds = wiredRadio ? WIRED_BAUDS : BAUDS;
  const bauds = baud && !speeds.includes(baud) ? [...speeds, baud] : speeds;

  const save = async () => {
    if (busy) return;
    const p = plan(ch, snap, d, status);
    if ('error' in p) {
      setLine({ text: p.error, tone: 'error' });
      setInvalid(p.field ?? null);
      return;
    }
    setInvalid(null);
    if (p.requests.length === 0) {
      onClose();
      return;
    }
    setLine({ text: 'Saving...', tone: 'plain' });
    const error = await onSave(p.requests, from?.id ?? null);
    if (error === null) {
      onClose();
      return;
    }
    setLine({ text: error, tone: 'error' });
    // A refused pin: the board's detail names its role ("Refused: pins.tx: ...").
    if (wiredRadio) setInvalid(refusedRole(error.replace(/^Refused: /, '')));
  };

  const remove = async () => {
    const act = asking === 'delete' ? onDelete : onForget;
    setAsking(null);
    const error = await act();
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
            <Button disabled={busy} onClick={() => setAsking('forget')}>
              Forget this radio
            </Button>
          )}
          {wiredRadio && !storedOff && <span class={styles.hint}>Set the mode to Off first.</span>}
          {wiredRadio && (
            <Button disabled={busy || !storedOff} onClick={() => setAsking('delete')}>
              Delete this radio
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
      {wiring && (
        <Field label="Name" invalid={invalid === 'name'}>
          <input
            class={wiringStyles.name}
            type="text"
            autocomplete="off"
            value={wiring.name}
            onInput={(e) =>
              setWiring({ ...wiring, name: (e.currentTarget as HTMLInputElement).value })
            }
          />
        </Field>
      )}
      {locked && (
        <p class={styles.warn} data-testid="locked-note">
          {`Locked: ${ch.error || ch.channel_reason || 'it uses a pin of the maintenance jumper'}. `}
          Rewire it onto other pins, or turn the maintenance jumper off in the built-in radio's
          settings and restart.
        </p>
      )}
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

      {wiring && (
        <div class={styles.panel}>
          <h3 class={styles.panelTitle}>Wiring</h3>
          {!storedOff && (
            <p class={styles.hint}>Set the mode to Off and save to change the wiring.</p>
          )}
          {pinsError && (
            <p class={styles.warn}>{`The board's pins could not be read: ${pinsError}`}</p>
          )}
          {(table || !pinsError) && (
            <WiringFields
              table={table}
              draft={wiring}
              ownId={ch.id}
              disabled={!storedOff}
              invalid={invalid}
              inPanel={true}
              onChange={setWiring}
            />
          )}
          <p class={styles.hint}>
            After a wiring fix with the same pins, the board checks the radio again at its next
            restart.
          </p>
        </div>
      )}

      {(ch.usb || wiredRadio) && (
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
            {wiredRadio
              ? 'Needs RTS and CTS wired.'
              : flowOk
                ? 'CP210x bridges only; needed by EFR32 radios at 460800.'
                : 'Not supported by this USB bridge.'}
          </p>
        </div>
      )}

      {ch.kind === 'builtin' && <JumperPanel />}

      <div data-testid="dialog-message">
        <MessageLine text={line.text} tone={line.tone} />
      </div>

      {asking && (
        <ConfirmDialog
          open={true}
          title={`${asking === 'delete' ? 'Delete' : 'Forget'} ${ch.label}`}
          confirmLabel={asking === 'delete' ? 'Delete' : 'Forget'}
          onConfirm={() => void remove()}
          onCancel={() => setAsking(null)}
        >
          <p>
            {asking === 'delete'
              ? `Delete ${ch.label}? Its wiring and settings are deleted.`
              : `Forget ${ch.label}? Its stored settings are deleted.`}
          </p>
        </ConfirmDialog>
      )}
    </Modal>
  );
}
