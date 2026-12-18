// What the Firmware page shows and checks: ported from FirmwareLogic (static/firmware.js) and the upload limits of
// DeviceCommon, with today's texts.

import type { ApiResult } from '../../api/client';
import type { DeviceStatus, DeviceUpdate } from '../../api/types';

/** The bundle: a 44-byte header, the 2 MB web image and the 8 MB app image. */
export const BUNDLE_MAX_BYTES = 44 + 0x200000 + 0x800000;
/** The radio firmware partition of the radio co-processor. */
export const RCP_MAX_BYTES = 0x180000;
/** The status' fault_reason of a radio that still runs its factory ESP-Hosted firmware. */
export const FACTORY_FAULT = 'esp-hosted firmware';
export const POWER_WARNING =
  'Do not power off or reset the board until it is done: a power cut while the installer writes leaves a radio co-processor that only the maintenance jumper or a USB-UART adapter can repair.';
/** A check older than this is repeated when the page opens (strictly greater). */
export const UPDATE_CHECK_MAX_AGE_S = 3600;
/** A firmware install replaces the web image too: the page loads again when the board is back. */
export const REBOOT_TEXT =
  'Update installed. The board is rebooting; this page reloads when it is back.';

export type Tone = 'ok' | 'warn' | 'bad' | 'plain';
type Failure = Extract<ApiResult<unknown>, { ok: false }>;

/** The single radio firmware endpoint: a file upload without source, or an empty body with ?from_url=. */
export function radioFirmwareUrl(fromUrl: string): string {
  const base = '/device/radio/firmware';
  return fromUrl ? `${base}?from_url=${encodeURIComponent(fromUrl)}` : base;
}

/** Message for a source URL the device cannot use, or null. */
export function checkUpdateUrl(url: string): string | null {
  const u = String(url).trim();
  if (u === '') return 'Enter a URL.';
  if (!/^https?:\/\//.test(u)) return 'The URL must start with http:// or https://';
  return null;
}

/** Message for a file the device refuses by its size, or null. */
export function checkUploadSize(kind: 'bundle' | 'rcp', size: number): string | null {
  const max = kind === 'bundle' ? BUNDLE_MAX_BYTES : RCP_MAX_BYTES;
  if (!size) return 'The file is empty.';
  if (size > max) return `Too large: ${size} bytes, the device accepts at most ${max} bytes.`;
  return null;
}

/** The radio file names of a radio chip id; the C6's for anything else. */
export function radioFiles(chip: string | null | undefined): {
  rcp: string;
  installer: string;
  chip: string;
} {
  const short = /^esp32(c\d+)$/.exec(String(chip ?? ''))?.[1] ?? 'c6';
  return {
    rcp: `${short}_rcp.bin`,
    installer: `${short}_installer.bin`,
    chip: `ESP32-${short.toUpperCase()}`,
  };
}

/**
 * Hint for the radio card from status.fault_reason. A fault while Thread runs on a USB radio is that radio's: no hint.
 * The "wrong radio chip" hint is shown without the highlight (the old page computed it and never showed it).
 */
export function faultHint(
  reason: string | null | undefined,
  otbrChannel: string | null | undefined,
  chip: string | null | undefined,
): { highlight: boolean; text: string } {
  const f = radioFiles(chip);
  if (otbrChannel && !otbrChannel.startsWith('builtin-')) return { highlight: false, text: '' };
  if (reason === 'no rcp firmware')
    return {
      highlight: true,
      text: `The radio co-processor has no valid firmware. Install ${f.rcp} below.`,
    };
  if (reason === FACTORY_FAULT)
    return {
      highlight: true,
      text: `The radio co-processor still runs its factory ESP-Hosted firmware. Install from GitHub above does both steps; or install ${f.installer} below first (once), then ${f.rcp}.`,
    };
  if (reason === 'rcp incompatible')
    return {
      highlight: true,
      text: `The radio firmware does not match this border router build. Install the ${f.rcp} of this release below.`,
    };
  if (reason === 'wrong radio chip')
    return {
      highlight: false,
      text: "This firmware is for a board with another radio chip than this board has. Install the right board's firmware from the Flash page.",
    };
  return { highlight: false, text: '' };
}

export function jumperPresent(status: DeviceStatus | null): boolean {
  return status?.jumper?.present === true;
}

/**
 * The maintenance jumper setting runs off: stored off, and no restart pending (a board that was just told to turn it
 * off still listens until its restart). Firmware without the setting: false.
 */
export function jumperOff(status: DeviceStatus | null): boolean {
  const j = status?.jumper;
  return j?.enabled === false && j.restart_required !== true;
}

/** The setting is stored on but the board still runs with it off: the jumper works after a restart. */
export function jumperWaits(status: DeviceStatus | null): boolean {
  const j = status?.jumper;
  return j?.enabled === true && j.restart_required === true;
}

/** Confirm text before a manual install: `what` the file name or URL, `running` the Border Router version. */
export function installQuestion(
  card: 'ota' | 'rcp',
  what: string,
  running: string | null | undefined,
  faultReason: string | null | undefined,
): string {
  if (card === 'ota')
    return `Install ${what} and reboot? The board now runs ${running || 'an unknown version'}; Thread and the web UI are gone for about a minute.`;
  if (faultReason === FACTORY_FAULT)
    return `Install the radio firmware ${what}? This replaces the factory ESP-Hosted firmware and takes about 5 minutes. ${POWER_WARNING}`;
  return `Install the radio firmware ${what}? The Thread network stops for about half a minute.`;
}

/** Note after the reboot of an update: `before` the version before it (null: no update was waited for). */
export function afterUpdateText(before: string | null | undefined, now: string): string | null {
  if (!before) return null;
  if (before === now)
    return `The board is back and still runs ${now} (the bundle had the same version, or the update was rolled back).`;
  return `Update done: the board now runs ${now} (before: ${before}).`;
}

export function rcpInstalledText(installed: string | null | undefined): string {
  if (installed === null || installed === undefined) return 'unknown (probe failed)';
  return installed === '' ? 'none (no valid RCP firmware)' : String(installed);
}

/* ---- the Updates card (GET /device/update) ---- */

export function releaseName(u: DeviceUpdate | null): string {
  return u?.release?.tag || 'the latest release';
}

/** The page starts a check: never checked, or the last one is older than an hour (not while one runs). */
export function updateNeedsCheck(u: DeviceUpdate): boolean {
  if (u.state === 'checking') return false;
  if (u.state === 'never') return true;
  return typeof u.checked_age_s === 'number' && u.checked_age_s > UPDATE_CHECK_MAX_AGE_S;
}

export function appDiffers(u: DeviceUpdate): boolean {
  return u.app === 'newer' || u.app === 'unknown';
}

export function updateChip(u: DeviceUpdate): { text: string; tone: Tone } {
  if (u.state === 'checking') return { text: 'Checking', tone: 'plain' };
  if (u.state === 'failed') return { text: 'Check failed', tone: 'bad' };
  if (u.state === 'never' || !u.release) return { text: 'Not checked', tone: 'plain' };
  if (u.app === 'older') return { text: 'Newer than the release', tone: 'plain' };
  if (appDiffers(u))
    return {
      text: u.release.tag ? `${u.release.tag} available` : 'Update available',
      tone: 'warn',
    };
  if (u.rcp_differs) return { text: 'Radio firmware differs', tone: 'warn' };
  return { text: 'Up to date', tone: 'ok' };
}

/** A version row: the release version and, under it, what is installed. */
export function versionRow(
  release: string | null | undefined,
  installed: string | null | undefined,
  newer: boolean,
): { value: string; was: string } {
  if (release === null || release === undefined || release === '') return { value: '-', was: '' };
  if (installed === release) return { value: release, was: 'same as installed' };
  const was =
    installed === null || installed === undefined
      ? 'unknown'
      : installed === ''
        ? 'none'
        : installed;
  return { value: release, was: `installed: ${was}${newer ? ' (newer)' : ''}` };
}

export function checkedText(u: DeviceUpdate): string {
  const age = u.checked_age_s;
  if (typeof age !== 'number') return '-';
  const text =
    age < 60
      ? 'just now'
      : age < 3600
        ? `${Math.floor(age / 60)} min ago`
        : `${Math.floor(age / 3600)} h ago`;
  return u.state === 'failed' ? `${text} (the last check failed)` : text;
}

/** What Install does, or null (nothing to install, no result, or a check running). */
export function updateAction(
  u: DeviceUpdate,
): { label: string; primary: boolean; force: boolean } | null {
  if (u.state === 'checking' || !u.release) return null;
  const name = releaseName(u);
  if (u.app === 'older') return { label: `Install ${name} anyway`, primary: false, force: true };
  if (appDiffers(u)) return { label: `Install ${name} and reboot`, primary: true, force: false };
  if (u.rcp_differs)
    return { label: `Install the radio firmware of ${name}`, primary: true, force: false };
  return null;
}

export function releaseHasRcp(u: DeviceUpdate): boolean {
  return !!u.release?.rcp;
}

/** Install first puts the installer on the radio: it runs its factory firmware and the release names its installer. */
export function factoryInstall(
  u: DeviceUpdate | null,
  faultReason: string | null | undefined,
): boolean {
  return faultReason === FACTORY_FAULT && !!u?.release?.installer_url && !!u && releaseHasRcp(u);
}

/** What follows the installer in the texts of a factory install. */
export function afterInstaller(u: DeviceUpdate): string {
  const name = releaseName(u);
  const rcp = radioFiles(u.radio_chip).rcp;
  if (u.app === 'older') return `then installs ${name} anyway (the bundle and ${rcp}) and reboots`;
  if (appDiffers(u)) return `then installs ${name} (the bundle and ${rcp}) and reboots`;
  return `then installs ${rcp}`;
}

export function updateHint(u: DeviceUpdate, faultReason: string | null | undefined): string {
  if (u.state === 'checking' || !u.release)
    return 'The board downloads the bundle and, when it differs, the radio firmware from the same release, then reboots.';
  const name = releaseName(u);
  if (factoryInstall(u, faultReason))
    return `The radio co-processor still runs its factory firmware. The board first downloads ${radioFiles(u.radio_chip).installer} from ${name} and installs it through that firmware (about 5 minutes), ${afterInstaller(u)}.`;
  if (u.app === 'older')
    return `This board runs a build that is newer than ${name}. Installing goes back to the release${releaseHasRcp(u) ? ' and rewrites the radio firmware (the Thread network stops for about half a minute).' : '.'}`;
  const app = appDiffers(u);
  if (app && u.rcp_differs)
    return `The board downloads the bundle and the radio firmware from ${name}, rewrites the radio (the Thread network stops for about half a minute), then reboots.`;
  if (app) return `The board downloads the bundle from ${name}, then reboots.`;
  if (u.rcp_differs)
    return `The board downloads the radio firmware from ${name} and rewrites the radio. The Thread network stops for about half a minute.`;
  return 'Nothing to install: the board runs the latest release.';
}

/** Confirm text before the install; `running` is the Border Router version of the last status. */
export function updateQuestion(
  u: DeviceUpdate,
  running: string | null | undefined,
  faultReason: string | null | undefined,
): string {
  const name = releaseName(u);
  const now = running || u.running?.app || 'an unknown version';
  if (factoryInstall(u, faultReason))
    return `Install the radio firmware of ${name} from GitHub? The radio co-processor still runs its factory firmware: the board first installs ${radioFiles(u.radio_chip).installer} through it (about 5 minutes), ${afterInstaller(u)}${u.app === 'older' || appDiffers(u) ? ` (it now runs ${now})` : ''}. ${POWER_WARNING}`;
  const gone = 'Thread and the web UI are gone for about a minute';
  if (u.app === 'older')
    return `The board runs ${now}, which is a build that is newer than this release (${name}). Install ${name} from GitHub anyway and reboot? ${releaseHasRcp(u) ? 'The radio firmware is rewritten too, so the Thread network stops for about half a minute. ' : ''}${gone} during the reboot.`;
  if (appDiffers(u))
    return `Install ${name} from GitHub and reboot? The board now runs ${now}; ${u.rcp_differs ? 'the radio firmware is rewritten too, so the Thread network stops for about half a minute, and ' : ''}${gone} during the reboot.`;
  return `Install the radio firmware of ${name} from GitHub? The Thread network stops for about half a minute.`;
}

export function installerProgressText(u: DeviceUpdate): string {
  return `The device is downloading ${radioFiles(u.radio_chip).installer} of ${releaseName(u)} and installing it through the factory firmware. This takes about 5 minutes. ${POWER_WARNING}`;
}

/**
 * Error line when the installer step of a factory install failed: `r` the refusal (null when the connection was
 * lost), `failure` its text as the page words it.
 */
export function installerFailureText(
  r: Failure | null,
  failure: string,
  chip: string | null | undefined,
): string {
  const name = radioFiles(chip).installer;
  if (r && r.status === 502 && r.error === 'fetch_failed')
    return `The release has no ${name}, or it could not be downloaded: ${failure}. Nothing was changed.`;
  if (r && r.status === 400 && r.error === 'invalid_image')
    return `The ${name} of the release does not fit the firmware the board runs: ${failure}. Nothing was sent to the radio co-processor.`;
  if (r && r.status !== 502 && r.status !== 0) return failure; // refused before anything was sent (busy, ...)
  return `The installer did not finish: ${failure}. The radio co-processor may still be installing: wait about 5 minutes without powering off the board, then reload this page. If the radio fault still says esp-hosted firmware, press Install again.`;
}

/**
 * A refused installer still lets POST /device/update run: it was made for another base version, and the update
 * installs a new bundle, whose base version it then fits.
 */
export function updateAfterWrongInstaller(u: DeviceUpdate, r: Failure | null): boolean {
  return (
    !!r &&
    r.status === 400 &&
    r.error === 'invalid_image' &&
    /wrong c\d+_installer\.bin/.test(String(r.detail)) &&
    (appDiffers(u) || u.app === 'older')
  );
}

export function checkFailedText(u: DeviceUpdate): string {
  return `The check failed${u.error ? `: ${u.error}` : ''}. The board needs internet access and DNS.`;
}

/**
 * The POST /device/update reply: its line, whether the board reboots, and the radio failure to keep across the
 * reload; null when it is a refusal. `stamp` is the radio firmware version of the last check.
 */
export function updateReplyText(
  r: ApiResult<unknown>,
  stamp: string | null | undefined,
): { text: string; rebooting: boolean; rcpFailed: string | null } | null {
  if (!r.ok) return null;
  const b = (r.data ?? {}) as { rebooting?: boolean; rcp?: string; detail?: string };
  if (b.rebooting)
    return {
      text: REBOOT_TEXT,
      rebooting: true,
      rcpFailed: b.rcp === 'failed' ? String(b.detail || 'unknown error') : null,
    };
  return {
    text: `Radio firmware installed${stamp ? `: ${stamp}` : ''}.`,
    rebooting: false,
    rcpFailed: null,
  };
}

/** Line after the reboot of an update whose radio firmware push failed; `appChanged` false: rolled back. */
export function rcpFailedText(detail: string, appChanged: boolean): string {
  if (appChanged === false) return `The radio firmware was not updated either: ${detail}.`;
  return `The Border Router was updated, but the radio firmware was not: ${detail}. Install again to update the radio firmware only.`;
}

export function installerDoneText(chip: string | null | undefined): string {
  return `${radioFiles(chip).installer} installed.`;
}

/** "owner/name" of a repository URL; the URL itself when it has no path. */
export function repoLabel(url: string): string {
  return /^[a-z]+:\/\/[^/]+\/(.+?)\/*$/i.exec(String(url))?.[1] ?? String(url);
}

/** The URL when the page may link to it (https only), else null. */
export function linkUrl(url: string | null | undefined): string | null {
  return /^https:\/\//i.test(String(url ?? '')) ? String(url) : null;
}
