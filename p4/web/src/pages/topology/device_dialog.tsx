import { useEffect, useRef } from 'preact/hooks';
import { Button } from '../../ui/button';
import { Chip } from '../../ui/chip';
import { Field } from '../../ui/field';
import { Modal } from '../../ui/modal';
import { bansState } from '../router_bans/bans_state';
import { isBanned } from '../router_bans/logic';
import { BanAction, BanLine } from './ban_action';
import { DeviceAddresses } from './device_addresses';
import styles from './device_dialog.module.css';
import { DeviceFacts } from './device_facts';
import { canRename, chips, pairingNote } from './dialog_logic';
import { focusQuietly } from './mesh_map';
import type { Device } from './model';
import { type Model, nameOf } from './names';
import { RawRecords } from './raw_records';
import {
  closeDevice,
  dialog,
  model,
  saveRename,
  showOnMap,
  startRename,
  takeMapScroll,
  topologyState,
} from './topology_state';

/** The id of the element around the map card: "Show on map" scrolls it into view. */
export const MAP_CARD_ID = 'topology-map';

const NAME_LABEL = 'Name for this device (kept in this browser only)';
const NO_STORAGE_NOTE = "This browser can't save names. They last until the page is reloaded.";

/** The rename form: the current nickname (empty without one), focused; Save or Enter keeps it. */
function RenameForm({ d }: { d: Device }) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const names = topologyState.names.value;
  const ext = d.ext ?? '';
  const nickname = Object.hasOwn(names, ext) ? names[ext] : '';
  const save = () => saveRename(input.current?.value ?? '');
  return (
    <form
      class={styles.rename}
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <Field label={NAME_LABEL}>
        <input ref={input} type="text" maxLength={64} autocomplete="off" defaultValue={nickname} />
      </Field>
      <Button onClick={save}>Save</Button>
      {!topologyState.storageOk.value && <p class={styles.note}>{NO_STORAGE_NOTE}</p>}
    </form>
  );
}

function Body({ m, d }: { m: Model; d: Device }) {
  const note = pairingNote(m, d);
  return (
    <>
      {dialog.renaming.value ? (
        <RenameForm d={d} />
      ) : (
        canRename(d) && (
          <button type="button" class={styles.link} onClick={startRename}>
            Rename
          </button>
        )
      )}
      <div class={styles.chips}>
        {chips(m, d, isBanned(bansState.list.value, d.ext)).map((c) => (
          <Chip key={c} tone="plain">
            {c}
          </Chip>
        ))}
      </div>
      <BanLine key={d.id} ext={d.ext} />
      <DeviceFacts m={m} d={d} />
      <RawRecords m={m} d={d} />
      {note && <p class={`${styles.note} ${styles.muted}`}>{note}</p>}
      <DeviceAddresses m={m} d={d} />
    </>
  );
}

/**
 * The device dialog (B 2.5): a wide Modal titled with the device's name. Close, Esc and a click outside close it;
 * "Show on map" closes it, moves focus to the device's map node and scrolls the map card into view.
 */
export function DeviceDialog() {
  const m = model.value;
  const id = topologyState.selected.value;
  const d = m && id !== null ? m.byId.get(id) : undefined;
  const open = topologyState.dialogOpen.value && d !== undefined;

  // Modal is a child, so its effect (focus back to the opener) has run before this one: focus then moves on to the
  // device's map node, so it is not left off screen, and the map card scrolls into view.
  useEffect(() => {
    if (open || !takeMapScroll()) return;
    const card = document.getElementById(MAP_CARD_ID);
    const id = topologyState.selected.peek();
    const node = [...(card?.querySelectorAll<SVGElement>('[data-id]') ?? [])].find(
      (n) => n.dataset.id === id,
    );
    if (node) focusQuietly(node);
    card?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [open]);

  return (
    <Modal
      wide
      open={open}
      title={m && d ? nameOf(m, d) : ''}
      onClose={closeDevice}
      footer={
        <>
          <Button onClick={showOnMap}>Show on map</Button>
          {d && <BanAction device={d} />}
          <Button variant="primary" onClick={closeDevice}>
            Close
          </Button>
        </>
      }
    >
      {m && d && <Body m={m} d={d} />}
    </Modal>
  );
}
