// Wired radios (radio modules on the header's UART pins) and the maintenance jumper setting: what the Radios page
// shows and checks before it asks the board. The board stays the authority on pins.

import type {
  ChannelInfo,
  DeviceChannels,
  DevicePins,
  DeviceStatus,
  PinRole,
  WiredPins,
} from '../../api/types';

/** The speeds the API takes for a wired radio. */
export const WIRED_BAUDS = [38400, 57600, 115200, 230400, 460800, 921600, 1000000, 2000000];
/** The maintenance jumper's pins. */
export const JUMPER_GPIOS = [4, 5, 22];
/** The board keeps a name of at most this many bytes of UTF-8. */
export const NAME_MAX_BYTES = 47;

export const ROLES: PinRole[] = ['tx', 'rx', 'rts', 'cts', 'reset'];
const ROLE_NAMES: Record<PinRole, string> = {
  tx: 'TX',
  rx: 'RX',
  rts: 'RTS',
  cts: 'CTS',
  reset: 'reset',
};

/** The Add and Configure dialogs' wiring: a pin is its GPIO number as text, '' for none. */
export type WiringDraft = { name: string } & Record<PinRole, string>;

export function isWired(ch: ChannelInfo): boolean {
  return ch.kind === 'uart';
}

/** Locked at boot because it uses a pin of the maintenance jumper: only Off, a rename, a rewire and a delete work. */
export function isLocked(ch: ChannelInfo): boolean {
  return isWired(ch) && ch.uart?.locked === true;
}

/** The "Add a wired radio" button. Firmware without wired radios (no `uart_max`) shows none. */
export function addButton(
  snap: DeviceChannels | null,
  table: DevicePins | null,
): { show: boolean; disabled: boolean; hint: string } {
  const max = snap?.uart_max;
  if (!snap || typeof max !== 'number') return { show: false, disabled: true, hint: '' };
  if (table && !table.mapped)
    return { show: true, disabled: true, hint: "This board's header is not mapped yet." };
  if (snap.channels.filter(isWired).length >= max)
    return {
      show: true,
      disabled: true,
      hint: `The board takes ${max} wired radios. Delete one to add another.`,
    };
  return { show: true, disabled: false, hint: '' };
}

/** Under a wired radio's name: its id and its pins by header label ("uart-1 · pins 7 TX, 11 RX, 13 reset"). */
export function pinsLine(ch: ChannelInfo, table: DevicePins | null): string {
  const pins = ch.uart?.pins;
  if (!isWired(ch) || !pins) return ch.id;
  const wired = ROLES.filter((r) => typeof pins[r] === 'number');
  if (wired.length === 0) return ch.id;
  const labels = wired.map((r) => table?.pins.find((p) => p.gpio === pins[r])?.header);
  const known = labels.every((l) => typeof l === 'string' && l !== '');
  const parts = wired.map((r, i) =>
    known ? `${labels[i]} ${ROLE_NAMES[r]}` : `GPIO ${pins[r]} ${ROLE_NAMES[r]}`,
  );
  return `${ch.id} · ${known ? 'pins ' : ''}${parts.join(', ')}`;
}

export type PinOption = { value: string; text: string; disabled: boolean };

/**
 * The options of one role's dropdown. A pin the board does not allow, one of the other wired radio and one picked for
 * another role of this draft are greyed with the reason; the role's own pick always stays selectable.
 */
export function pinOptions(
  table: DevicePins,
  role: PinRole,
  draft: WiringDraft,
  ownId: string | null,
): PinOption[] {
  const required = role === 'tx' || role === 'rx';
  const out: PinOption[] = [
    required
      ? { value: '', text: 'Choose a pin', disabled: true }
      : { value: '', text: '— none —', disabled: false },
  ];
  const own = draft[role];
  for (const p of table.pins) {
    const value = String(p.gpio);
    const other = ROLES.find((r) => r !== role && draft[r] === value);
    const why = !p.usable
      ? p.reason || 'not usable'
      : p.used_by && p.used_by !== ownId
        ? `used by ${p.used_by}`
        : other
          ? `picked for ${ROLE_NAMES[other]}`
          : '';
    out.push({
      value,
      text: `Pin ${p.header} · GPIO ${p.gpio}${why ? ` — ${why}` : ''}`,
      disabled: why !== '' && value !== own,
    });
  }
  if (own !== '' && !out.some((o) => o.value === own))
    out.push({ value: own, text: `GPIO ${own} — not on this board's header`, disabled: false });
  return out;
}

export function emptyDraft(): WiringDraft {
  return { name: '', tx: '', rx: '', rts: '', cts: '', reset: '' };
}

export function draftOf(ch: ChannelInfo): WiringDraft {
  const d = emptyDraft();
  d.name = ch.label;
  for (const r of ROLES) {
    const gpio = ch.uart?.pins?.[r];
    if (typeof gpio === 'number') d[r] = String(gpio);
  }
  return d;
}

export type WiringProblem = { text: string; field: PinRole | 'name' };

/** What stops a draft before any request; null when it can be sent. */
export function checkWiring(draft: WiringDraft): WiringProblem | null {
  const name = draft.name.trim();
  if (name === '') return { text: 'Give the radio a name.', field: 'name' };
  if (new TextEncoder().encode(name).length > NAME_MAX_BYTES)
    return {
      text: `The name is too long: at most ${NAME_MAX_BYTES} characters (fewer with accented letters or emoji).`,
      field: 'name',
    };
  if (draft.tx === '') return { text: 'Pick the pin for the board TX.', field: 'tx' };
  if (draft.rx === '') return { text: 'Pick the pin for the board RX.', field: 'rx' };
  if ((draft.rts === '') !== (draft.cts === ''))
    return {
      text: 'RTS and CTS go together: pick both or neither.',
      field: draft.rts === '' ? 'rts' : 'cts',
    };
  for (let i = 1; i < ROLES.length; i++) {
    const role = ROLES[i] as PinRole;
    if (draft[role] === '') continue;
    const first = ROLES.slice(0, i).find((r) => draft[r] === draft[role]);
    if (first)
      return {
        text: `GPIO ${draft[role]} is picked twice: for ${ROLE_NAMES[first]} and ${ROLE_NAMES[role]}.`,
        field: role,
      };
  }
  return null;
}

/** The `pins` of a request: numbers, and null for a role that is not wired. */
export function pinsBody(draft: WiringDraft): WiredPins {
  const pin = (text: string) => (text === '' ? null : Number(text));
  return {
    tx: pin(draft.tx),
    rx: pin(draft.rx),
    rts: pin(draft.rts),
    cts: pin(draft.cts),
    reset: pin(draft.reset),
  };
}

export function samePins(a: WiredPins, b: WiredPins): boolean {
  return ROLES.every((r) => (a[r] ?? null) === (b[r] ?? null));
}

/** The role a refusal names: its detail starts with `pins.<role>`. */
export function refusedRole(detail: string | null): PinRole | null {
  const m = /^pins\.(tx|rx|rts|cts|reset)\b/.exec(detail ?? '');
  return m ? (m[1] as PinRole) : null;
}

/** The maintenance jumper setting. `seen`: the board saw the jumper at this start. */
export function jumperView(status: DeviceStatus | null): {
  show: boolean;
  enabled: boolean;
  restartRequired: boolean;
  seen: boolean;
} {
  const j = status?.jumper;
  if (!j || typeof j.enabled !== 'boolean')
    return { show: false, enabled: false, restartRequired: false, seen: false };
  return {
    show: true,
    enabled: j.enabled,
    restartRequired: j.restart_required === true,
    seen: j.present === true,
  };
}

/** The wired radios the next restart switches off and locks when the jumper is turned on. */
export function jumperDisables(snap: DeviceChannels | null): ChannelInfo[] {
  return (snap?.channels ?? []).filter((ch) => {
    const pins = ch.uart?.pins;
    return (
      isWired(ch) &&
      !isLocked(ch) &&
      !!pins &&
      ROLES.some((r) => JUMPER_GPIOS.includes(pins[r] as number))
    );
  });
}
