import { signal } from '@preact/signals';
import { type ApiResult, outcomeUnknown, request } from '../../api/client';
import type { DeviceUpdate } from '../../api/types';
import { errorMessage } from '../../lib/errors';
import { refreshStatus, status, update } from '../../state/board';
import { afterBoardBack, GIVE_UP_TEXT, waitForBoard } from '../../state/board_wait';
import { holdOperation, operation } from '../../state/operation';
import {
  afterUpdateText,
  checkFailedText,
  checkUpdateUrl,
  checkUploadSize,
  factoryInstall,
  installerDoneText,
  installerFailureText,
  installerProgressText,
  REBOOT_TEXT,
  radioFirmwareUrl,
  rcpFailedText,
  releaseName,
  updateAction,
  updateAfterWrongInstaller,
  updateNeedsCheck,
  updateReplyText,
} from './logic';

// The Firmware page's state and actions. Module state: leaving the page during an install keeps its line and its
// lock. A firmware install replaces the web image, so the page loads again once the board is back; the note about
// how it went survives that reload in sessionStorage.

const CHECKING_TEXT = 'Checking GitHub for the latest release...';
const UPLOAD_LOST =
  'The board closed the connection (likely rejected the upload: check size and busy state).';
const KEY_BEFORE = 'ota:before';
const KEY_AFTER = 'update:after';

export type Line = { text: string; tone: 'plain' | 'error' };
const EMPTY: Line = { text: '', tone: 'plain' };
export type Card = 'upd' | 'ota' | 'rcp' | 'recover';
export type Source = { file: File | null } | { url: string };

export const fw = {
  lines: {
    upd: signal<Line>(EMPTY),
    ota: signal<Line>(EMPTY),
    rcp: signal<Line>(EMPTY),
    recover: signal<Line>(EMPTY),
  },
  /** An install result or an after-reboot note owns the Updates line: check lines leave it alone. */
  sticky: signal(false),
  /** The radio console, once shown. */
  log: signal<string | null>(null),
};

/** The checking line is the one on screen (so a done check clears it). */
let checkingShown = false;
/** The after-reboot note was shown on this page load. */
let noteShown = false;

export function resetFirmware(): void {
  for (const l of Object.values(fw.lines)) l.value = EMPTY;
  fw.sticky.value = false;
  fw.log.value = null;
  checkingShown = false;
  noteShown = false;
}

/* ---- sessionStorage, which may be missing or refuse ---- */

function storageGet(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key: string, value: string): void {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // no note after the reload, nothing else is lost
  }
}

function storageRemove(key: string): void {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // nothing to clean up
  }
}

/* ---- the update check ---- */

function setUpdate(u: DeviceUpdate): void {
  update.value = u;
  const line = fw.lines.upd;
  if (fw.sticky.value) return;
  if (u.state === 'checking') {
    line.value = { text: CHECKING_TEXT, tone: 'plain' };
    checkingShown = true;
  } else if (u.state === 'failed') {
    line.value = { text: checkFailedText(u), tone: 'error' };
    checkingShown = false;
  } else if (checkingShown) {
    line.value = EMPTY;
    checkingShown = false;
  }
}

async function startCheck(): Promise<void> {
  const r = await request<DeviceUpdate>('GET', '/device/update?check=true');
  if (r.ok && r.data) setUpdate(r.data);
  else if (!fw.sticky.value)
    fw.lines.upd.value = {
      text: r.ok ? 'The board sent no answer body.' : errorMessage(r),
      tone: 'error',
    };
}

/** On page open: the cached state, then a check when it is never or older than an hour. */
export async function openUpdates(): Promise<void> {
  const r = await request<DeviceUpdate>('GET', '/device/update');
  if (!r.ok || !r.data) return;
  setUpdate(r.data);
  // A check while an install runs would be refused (409 busy); the next visit checks.
  if (updateNeedsCheck(r.data) && operation.value === null) await startCheck();
}

export async function checkAgain(): Promise<void> {
  if (operation.value !== null || update.value?.state === 'checking') return;
  fw.sticky.value = false;
  checkingShown = false;
  fw.lines.upd.value = EMPTY;
  await startCheck();
}

/** A page poller task: reads the state while a check runs, nothing otherwise. */
export async function followCheck(): Promise<boolean> {
  if (update.value?.state !== 'checking') return true;
  const r = await request<DeviceUpdate>('GET', '/device/update');
  if (r.ok && r.data) {
    setUpdate(r.data);
    return true;
  }
  return false;
}

/* ---- installs ---- */

function running(): string {
  return status.value?.app?.version ?? update.value?.running?.app ?? '';
}

/** The board reboots into the new image: hold the lock until it is back, then load the page again. */
async function rebootAndReload(
  hold: { release(): void },
  line: typeof fw.lines.upd,
): Promise<void> {
  const result = await waitForBoard(new AbortController().signal);
  if (result === 'back') afterBoardBack('reload');
  else if (result === 'gave_up') line.value = { text: GIVE_UP_TEXT, tone: 'error' };
  // After a reload the page is gone; the lock goes with it either way.
  hold.release();
}

function failureText(r: Extract<ApiResult<unknown>, { ok: false }>, upload: boolean): string {
  return upload && r.status === 0 ? UPLOAD_LOST : errorMessage(r);
}

/** Why a manual install cannot start: no file, a size the board refuses, or a URL it cannot use. Null when it can. */
export function sourceProblem(kind: 'bundle' | 'rcp', source: Source): string | null {
  if ('url' in source) return checkUpdateUrl(source.url);
  if (!source.file) return 'Choose a file first.';
  return checkUploadSize(kind, source.file.size);
}

/** Installs the latest release (the factory installer first when the radio needs it). */
export async function installUpdate(): Promise<void> {
  const u = update.value;
  const action = u ? updateAction(u) : null;
  if (!u || !action) return;
  const hold = holdOperation('Update');
  if (!hold) return;
  const line = fw.lines.upd;
  fw.sticky.value = true;
  let prefix = '';
  let waiting = false;
  try {
    if (factoryInstall(u, status.value?.fault_reason)) {
      line.value = { text: installerProgressText(u), tone: 'plain' };
      const r = await request('POST', radioFirmwareUrl(u.release?.installer_url ?? ''), {
        timeoutMs: 0,
      });
      if (r.ok) {
        await refreshStatus();
        prefix = `${installerDoneText(u.radio_chip)} `;
      } else if (!updateAfterWrongInstaller(u, r)) {
        line.value = {
          text: installerFailureText(outcomeUnknown(r) ? null : r, errorMessage(r), u.radio_chip),
          tone: 'error',
        };
        if (r.status !== 0) await refreshStatus();
        return;
      }
    }
    line.value = {
      text: `${prefix}The device is downloading ${releaseName(u)} from GitHub and installing it ...`,
      tone: 'plain',
    };
    const r = await request('POST', `/device/update${action.force ? '?force=1' : ''}`, {
      timeoutMs: 0,
    });
    const reply = updateReplyText(r, u.release?.rcp);
    if (reply?.rebooting) {
      storageSet(KEY_BEFORE, running());
      storageSet(KEY_AFTER, JSON.stringify({ rcpFailed: reply.rcpFailed }));
      line.value = { text: prefix + reply.text, tone: 'plain' };
      waiting = true;
      void rebootAndReload(hold, line);
      return;
    }
    if (reply) {
      line.value = { text: prefix + reply.text, tone: 'plain' };
      hold.release();
      await refreshStatus();
      await startCheck();
      return;
    }
    line.value = {
      text: prefix + errorMessage(r as Extract<typeof r, { ok: false }>),
      tone: 'error',
    };
  } finally {
    if (!waiting) hold.release();
  }
}

/** Installs a bundle from a file or a URL; the board reboots into it. Check sourceProblem first. */
export async function installBundle(source: Source): Promise<void> {
  if (sourceProblem('bundle', source)) return;
  const hold = holdOperation('Install');
  if (!hold) return;
  const line = fw.lines.ota;
  let waiting = false;
  try {
    let r: ApiResult<unknown>;
    const upload = 'file' in source;
    if ('file' in source && source.file) {
      line.value = {
        text: `Uploading ${source.file.name} (${source.file.size} bytes)...`,
        tone: 'plain',
      };
      r = await request('POST', '/device/ota', { raw: source.file, timeoutMs: 0 });
    } else {
      const url = 'url' in source ? source.url.trim() : '';
      line.value = { text: `The device is downloading ${url} ...`, tone: 'plain' };
      r = await request('POST', '/device/ota/url', { body: { url }, timeoutMs: 0 });
    }
    if (!r.ok) {
      line.value = { text: failureText(r, upload), tone: 'error' };
      return;
    }
    storageSet(KEY_BEFORE, running());
    line.value = { text: REBOOT_TEXT, tone: 'plain' };
    waiting = true;
    void rebootAndReload(hold, line);
  } finally {
    if (!waiting) hold.release();
  }
}

/** Installs the radio firmware from a file or a URL; no reboot. Check sourceProblem first. */
export async function installRadio(source: Source): Promise<void> {
  if (sourceProblem('rcp', source)) return;
  const hold = holdOperation('Radio firmware');
  if (!hold) return;
  const line = fw.lines.rcp;
  try {
    let r: ApiResult<{ installed?: string | null }>;
    const upload = 'file' in source;
    if ('file' in source && source.file) {
      line.value = {
        text: `Uploading ${source.file.name} (${source.file.size} bytes)...`,
        tone: 'plain',
      };
      r = await request('POST', radioFirmwareUrl(''), { raw: source.file, timeoutMs: 0 });
    } else {
      const url = 'url' in source ? source.url.trim() : '';
      line.value = { text: `The device is downloading ${url} ...`, tone: 'plain' };
      r = await request('POST', radioFirmwareUrl(url), { timeoutMs: 0 });
    }
    if (!r.ok) {
      line.value = { text: failureText(r, upload), tone: 'error' };
      return;
    }
    const installed = r.data?.installed;
    line.value = {
      text: `Radio firmware installed${installed ? `: ${installed}` : ''}.`,
      tone: 'plain',
    };
    await refreshStatus();
  } finally {
    hold.release();
  }
}

/** Rewrites the radio's base image over the maintenance jumper. */
export async function recoverRadio(): Promise<void> {
  const hold = holdOperation('Radio recovery');
  if (!hold) return;
  const line = fw.lines.recover;
  try {
    line.value = {
      text: 'Rewriting the radio co-processor base image through the ROM loader (this takes a while)...',
      tone: 'plain',
    };
    const r = await request<{ detail?: string }>('POST', '/device/radio/recover', { timeoutMs: 0 });
    line.value = r.ok
      ? { text: r.data?.detail || 'Done.', tone: 'plain' }
      : { text: errorMessage(r), tone: 'error' };
    await refreshStatus();
  } finally {
    hold.release();
  }
}

export async function showRadioConsole(): Promise<void> {
  const r = await request<string>('GET', '/device/radio/log', { as: 'text' });
  if (r.ok) fw.log.value = r.data || '(empty)';
  else fw.lines.recover.value = { text: errorMessage(r), tone: 'error' };
}

/**
 * The note after the reload of an install, once per page load: in the Updates card after an update from GitHub,
 * else in the Border Router card after a manual bundle. `now` is the running version.
 */
export function showAfterReboot(now: string): void {
  if (noteShown) return;
  noteShown = true;
  const before = storageGet(KEY_BEFORE);
  const after = storageGet(KEY_AFTER);
  storageRemove(KEY_BEFORE);
  storageRemove(KEY_AFTER);
  if (after !== null) {
    let rcpFailed: string | null = null;
    try {
      rcpFailed = (JSON.parse(after) as { rcpFailed?: string | null }).rcpFailed ?? null;
    } catch {
      rcpFailed = null;
    }
    const appChanged = !before || before !== now;
    const parts = [
      afterUpdateText(before, now),
      rcpFailed ? rcpFailedText(rcpFailed, appChanged) : null,
    ].filter(Boolean);
    if (parts.length) {
      fw.sticky.value = true;
      fw.lines.upd.value = { text: parts.join(' '), tone: rcpFailed ? 'error' : 'plain' };
    }
    return;
  }
  const note = afterUpdateText(before, now);
  if (note) fw.lines.ota.value = { text: note, tone: 'plain' };
}
