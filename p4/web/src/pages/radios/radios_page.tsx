import { useEffect, useRef, useState } from 'preact/hooks';
import type { ChannelInfo, DeviceChannels, DevicePins } from '../../api/types';
import { hrefFor } from '../../shell/nav';
import { status } from '../../state/board';
import { operation } from '../../state/operation';
import { usePagePoller } from '../../state/use_page_poller';
import { Button } from '../../ui/button';
import { Chip } from '../../ui/chip';
import { Icon, type IconName } from '../../ui/icons';
import { MessageLine } from '../../ui/message_line';
import { AddWiredDialog } from './add_wired_dialog';
import { ConfigureDialog } from './configure_dialog';
import { findChannel, labelOf, type RowView, rowView, threadChip } from './logic';
import { anyStarting } from './move_tracker';
import styles from './radios_page.module.css';
import { forgetChannel, loadRadios, radios, saveChannel } from './radios_state';
import { UsbSpeedCard } from './usb_speed_card';
import { addButton, isWired } from './wired_logic';
import { deleteWired, loadPins, saveWired, wired } from './wired_state';

const POLL_MS = 5000;
const STARTING_POLL_MS = 2000;
const ICONS: Record<RowView['icon'], IconName> = {
  off: 'off',
  otbr: 'network',
  'rcp-proxy': 'proxy',
  ziggurat: 'zigbee',
  gone: 'unplugged',
};

function Row({
  ch,
  snap,
  table,
  onOpen,
}: {
  ch: ChannelInfo;
  snap: DeviceChannels | null;
  table: DevicePins | null;
  onOpen: () => void;
}) {
  const v = rowView(ch, snap, table);
  return (
    <tr class={styles.row} data-gone={v.gone ? 'true' : undefined} onClick={onOpen}>
      <th scope="row">
        <strong class={styles.label}>{ch.label}</strong>
        <span class={styles.id}>{v.idSub || ch.id}</span>
      </th>
      <td>
        {v.fwText}
        {v.fwSub && <span class={styles.sub}>{v.fwSub}</span>}
      </td>
      <td>
        <span class={styles.mode}>
          <Icon name={ICONS[v.icon]} size={16} />
          {v.modeText}
        </span>
        {v.modeSub && <span class={styles.sub}>{v.modeSub}</span>}
      </td>
      <td>
        <Chip tone={v.state.tone}>{v.state.text}</Chip>
      </td>
      <td>
        <span class={styles.sub}>{v.activity}</span>
        {v.external && (
          <a href={hrefFor('usbip')} onClick={(e) => e.stopPropagation()}>
            Open USB/IP
          </a>
        )}
      </td>
      <td>
        <Button
          onClick={(e) => {
            e.stopPropagation();
            onOpen();
          }}
        >
          Configure
        </Button>
      </td>
    </tr>
  );
}

/**
 * Radios: every radio the board knows, its mode and settings, and the USB port speed. Reads /device/channels and
 * /device/usb every 5 s (2 s while a radio starts); status comes from the board store. On firmware with wired radios
 * it reads /device/pins once per visit (the dialogs and the actions read it again). Calls only /device/....
 */
export function RadiosPage() {
  usePagePoller(loadRadios, POLL_MS, {
    fastMs: () => (anyStarting(radios.snap.value) ? STARTING_POLL_MS : null),
  });
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const pinsRead = useRef(false);
  const snap = radios.snap.value;
  const table = wired.pins.value;
  const add = addButton(snap, table);
  const s = status.value;
  const busy = operation.value !== null;
  const ch = openId ? findChannel(snap, openId) : null;

  // The opened radio left the list (forgotten elsewhere): its dialog closes.
  useEffect(() => {
    if (openId && snap && !ch) setOpenId(null);
  }, [openId, snap, ch]);

  // The header's pins, for the rows' pin labels and the Add button: once per visit, never on the poll.
  useEffect(() => {
    if (!add.show || pinsRead.current) return;
    pinsRead.current = true;
    void loadPins();
  }, [add.show]);

  const chip = threadChip(
    s,
    typeof s?.otbr_channel === 'string' ? labelOf(snap, s.otbr_channel) : null,
  );
  const line = radios.line.value;
  const stale = radios.stale.value;

  return (
    <div class={styles.page}>
      <div class={styles.head}>
        <h1 class={styles.title}>Radios</h1>
        {chip && (
          <span role="status" data-testid="radios-chip">
            <Chip tone={chip.tone}>{chip.text}</Chip>
          </span>
        )}
        {add.show && (
          <div class={styles.add}>
            <Button disabled={add.disabled || busy} onClick={() => setAdding(true)}>
              Add a wired radio
            </Button>
            {add.hint && (
              <span class={styles.addHint} data-testid="add-hint">
                {add.hint}
              </span>
            )}
          </div>
        )}
      </div>
      <p class={styles.lead}>
        Every radio the board knows. Each one runs this board's Thread border router, serves its
        serial line to another computer, or does nothing.
      </p>
      {stale && <p class={styles.warn}>{stale}</p>}
      <section class={styles.card}>
        <div class={styles.scroll}>
          <table class={styles.table} aria-label="Radios">
            <thead>
              <tr>
                <th scope="col">Radio</th>
                <th scope="col">Firmware</th>
                <th scope="col">Mode</th>
                <th scope="col">State</th>
                <th scope="col">Activity</th>
                <th scope="col">
                  <span class="visually-hidden">Configure</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {(snap?.channels ?? []).map((c) => (
                <Row key={c.id} ch={c} snap={snap} table={table} onOpen={() => setOpenId(c.id)} />
              ))}
            </tbody>
          </table>
        </div>
        <p class={styles.hint}>
          Unplugged radios stay listed with their settings and get them back when plugged in again.
          Every plugged-in stick is checked first (about 3 s); a mode its firmware can't run stays
          off.{add.show && ' A wired radio is checked when it is added and at every start.'}
        </p>
      </section>
      <div data-testid="radios-message">
        <MessageLine text={line.text} tone={line.tone} />
      </div>
      <UsbSpeedCard />
      {adding && <AddWiredDialog onClose={() => setAdding(false)} />}
      {ch && (
        <ConfigureDialog
          key={ch.id}
          ch={ch}
          snap={snap}
          status={s}
          busy={busy}
          onClose={() => setOpenId(null)}
          table={table}
          onSave={(requests, fromId) =>
            isWired(ch) ? saveWired(ch, requests, fromId) : saveChannel(ch, requests, fromId)
          }
          onForget={() => forgetChannel(ch)}
          onDelete={() => deleteWired(ch)}
        />
      )}
    </div>
  );
}
