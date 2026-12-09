import { signal } from '@preact/signals';
import { request } from '../../api/client';
import type { DeviceTime } from '../../api/types';
import { monotonicMs } from '../../lib/clock';
import { errorMessage } from '../../lib/errors';
import { blocked } from './network_state';
import { dirty, type TimeForm, toBody } from './time_logic';

// The time settings: the board's clock facts and the form. Polls never overwrite a dirty form.

const PUT_TIMEOUT_MS = 10000;
/** The board applies a change on its own task: the reply predates it. */
const RELOAD_MS = 500;

export type Line = { text: string; tone: 'plain' | 'error' };
const EMPTY: Line = { text: '', tone: 'plain' };

export const time = {
  st: signal<DeviceTime | null>(null),
  /** monotonicMs() when `st` arrived: the board time ticks on from there. */
  readAtMs: signal(0),
  saved: signal<TimeForm | null>(null),
  form: signal<TimeForm | null>(null),
  serverError: signal(''),
  line: signal<Line>(EMPTY),
  saving: signal(false),
};

export function resetTime(): void {
  time.st.value = null;
  time.readAtMs.value = 0;
  time.saved.value = null;
  time.form.value = null;
  time.serverError.value = '';
  time.line.value = EMPTY;
  time.saving.value = false;
}

/** The form of an answer; a server the board does not echo keeps the typed one. */
function formOf(body: DeviceTime, typed: string): TimeForm {
  return { enabled: !!body.enabled, mode: body.mode, server: body.server || typed };
}

export async function loadTime(): Promise<boolean> {
  if (time.saving.value) return true;
  const r = await request<DeviceTime>('GET', '/device/time');
  if (!r.ok || !r.data) {
    time.line.value = {
      text: `The time settings could not be read: ${r.ok ? 'no answer body' : errorMessage(r)}`,
      tone: 'error',
    };
    return false;
  }
  const form = time.form.value;
  const saved = time.saved.value;
  const editing = !!form && !!saved && dirty(saved, form);
  const s = formOf(r.data, form?.server ?? '');
  time.st.value = r.data;
  time.readAtMs.value = monotonicMs();
  time.saved.value = s;
  if (!editing) time.form.value = s;
  if (time.line.value.tone === 'error' && !time.serverError.value) time.line.value = EMPTY;
  return true;
}

export function editTime(patch: Partial<TimeForm>): void {
  const form = time.form.value;
  if (!form || blocked.value || time.saving.value) return;
  time.form.value = { ...form, ...patch };
  time.serverError.value = '';
  time.line.value = EMPTY;
}

export function discardTime(): void {
  if (!time.saved.value) return;
  time.form.value = time.saved.value;
  time.serverError.value = '';
  time.line.value = EMPTY;
}

export async function saveTime(): Promise<void> {
  const form = time.form.value;
  if (!form || blocked.value || time.saving.value) return;
  time.saving.value = true;
  try {
    const r = await request<DeviceTime>('PUT', '/device/time', {
      body: toBody(form),
      timeoutMs: PUT_TIMEOUT_MS,
    });
    if (!r.ok) {
      if (r.status === 400 && r.field === 'server') {
        time.serverError.value = r.detail || 'The board refused the server.';
        time.line.value = {
          text: 'The board refused the server: see the field above.',
          tone: 'error',
        };
      } else {
        time.line.value = { text: errorMessage(r), tone: 'error' };
      }
      return;
    }
    if (r.data) time.st.value = r.data;
    time.saved.value = { ...form, server: form.server.trim() };
    time.line.value = { text: 'Saved.', tone: 'plain' };
    setTimeout(() => void loadTime(), RELOAD_MS);
  } finally {
    time.saving.value = false;
  }
}
