import { signal } from '@preact/signals';
import { request } from '../../api/client';
import type { DeviceNames } from '../../api/types';
import { errorMessage } from '../../lib/errors';
import {
  dirty,
  fromApi,
  merge,
  type NameField,
  type NamesForm,
  PARTS,
  type Part,
  redirectTarget,
  toBody,
} from './names_logic';
import { blocked } from './network_state';

// The mDNS and hostname forms: one form, two parts, each saved on its own. Polls never overwrite a dirty form.

const PUT_TIMEOUT_MS = 10000;
/** mDNS probes the new name before the board answers by it. */
const SETTLE_MS = 2000;
const READ_FAILED = 'The names could not be read: ';
const FIELDS: NameField[] = ['hostname', 'ha_name', 'dhcp_name'];

export type Line = { text: string; tone: 'plain' | 'error' };
const EMPTY: Line = { text: '', tone: 'plain' };

export const names = {
  api: signal<DeviceNames | null>(null),
  saved: signal<NamesForm | null>(null),
  form: signal<NamesForm | null>(null),
  serverErrors: signal<Partial<Record<NameField, string>>>({}),
  lines: { mdns: signal<Line>(EMPTY), host: signal<Line>(EMPTY) },
  saving: signal(false),
};

export function resetNames(): void {
  names.api.value = null;
  names.saved.value = null;
  names.form.value = null;
  names.serverErrors.value = {};
  names.lines.mdns.value = EMPTY;
  names.lines.host.value = EMPTY;
  names.saving.value = false;
}

/** GET /device/names; the form follows unless any field is dirty. Skipped while a save runs. */
export async function loadNames(): Promise<boolean> {
  if (names.saving.value) return true;
  const r = await request<DeviceNames>('GET', '/device/names');
  if (!r.ok || !r.data) {
    names.lines.mdns.value = {
      text: READ_FAILED + (r.ok ? 'no answer body' : errorMessage(r)),
      tone: 'error',
    };
    return false;
  }
  const s = fromApi(r.data);
  const form = names.form.value;
  const saved = names.saved.value;
  const editing = !!form && !!saved && dirty(saved, form);
  names.api.value = r.data;
  names.saved.value = s;
  if (!editing) names.form.value = s;
  if (names.lines.mdns.value.text.startsWith(READ_FAILED)) names.lines.mdns.value = EMPTY;
  return true;
}

/** An edit; ignored while blocked or saving. Unticking "Same as hostname" with no name fills in the live one. */
export function editNames(patch: Partial<NamesForm>): void {
  const form = names.form.value;
  if (!form || blocked.value || names.saving.value) return;
  const next = { ...form, ...patch };
  if (patch.follows === false && !next.ha_name)
    next.ha_name = names.api.value?.ha_name_effective ?? '';
  names.form.value = next;
  names.serverErrors.value = {};
  names.lines.mdns.value = EMPTY;
  names.lines.host.value = EMPTY;
}

export function discardNames(part: Part): void {
  const form = names.form.value;
  const saved = names.saved.value;
  if (!form || !saved) return;
  names.form.value = merge(form, saved, part);
  names.serverErrors.value = {};
  names.lines[part].value = EMPTY;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Saves one part: the other part's last saved values go with it, not its unsaved edits. After 2 s the names are read
 * again; a page opened by the old .local name moves to the new one.
 */
export async function saveNames(part: Part): Promise<void> {
  const form = names.form.value;
  const saved = names.saved.value;
  const before = names.api.value;
  if (!form || !saved || !before || blocked.value || names.saving.value) return;
  const line = names.lines[part];
  names.saving.value = true;
  try {
    const r = await request<DeviceNames>('PUT', '/device/names', {
      body: toBody(merge(saved, form, part)),
      timeoutMs: PUT_TIMEOUT_MS,
    });
    if (!r.ok || !r.data) {
      if (!r.ok && r.status === 400 && FIELDS.includes(r.field as NameField)) {
        names.serverErrors.value = { [r.field as NameField]: r.detail ?? r.error };
        line.value = { text: 'The board refused the name: see the field above.', tone: 'error' };
      } else {
        line.value = {
          text: r.ok ? 'The board sent no answer body.' : errorMessage(r),
          tone: 'error',
        };
      }
      return;
    }
    line.value =
      r.data.applied === false
        ? {
            text: `Saved, but not everything took effect yet: ${r.data.detail ?? ''}`,
            tone: 'error',
          }
        : { text: 'Saved.', tone: 'plain' };
    await sleep(SETTLE_MS);
    const g = await request<DeviceNames>('GET', '/device/names');
    const after = g.ok && g.data ? g.data : r.data;
    const target = redirectTarget(location, before, after);
    if (target) {
      line.value = { text: `Saved. Moving to ${target} ...`, tone: 'plain' };
      location.assign(target);
      return;
    }
    const newSaved = fromApi(after);
    const other: Part = part === 'mdns' ? 'host' : 'mdns';
    const keep = names.form.value ?? form;
    names.api.value = after;
    names.saved.value = newSaved;
    names.form.value = merge(newSaved, keep, other);
  } finally {
    names.saving.value = false;
  }
}

export function partDirty(part: Part): boolean {
  const form = names.form.value;
  const saved = names.saved.value;
  return !!form && !!saved && dirty(saved, form, part);
}

export function partFields(part: Part): NameField[] {
  return PARTS[part].filter((f): f is NameField => FIELDS.includes(f as NameField));
}
