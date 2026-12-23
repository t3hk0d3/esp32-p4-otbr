// OpenThread's per-radio preference of a Thread neighbour, as /device/status (TREL peers) and /device/topology (this
// board's links) give it: {ieee802154, trel}, each 0..255 or null when the neighbour does not use that radio.

import type { RadioPreference } from '../api/types';

/** The preference for `radio`, or null when there is none or it is no number. */
export function radioPref(
  p: RadioPreference | null | undefined,
  radio: 'ieee802154' | 'trel',
): number | null {
  const v = p?.[radio];
  return typeof v === 'number' ? v : null;
}

/** A preference as a whole percent of 255: 255 is "100%", 220 (OpenThread's TREL threshold) "86%". */
export function preferencePercent(pref: number): string {
  return `${Math.round((pref * 100) / 255)}%`;
}

/** Both radios are used and TREL's preference is below 15.4's (raw values): the tunnel is losing to the radio. */
export function trelLow(p: RadioPreference | null | undefined): boolean {
  const radio = radioPref(p, 'ieee802154');
  const trel = radioPref(p, 'trel');
  return radio !== null && trel !== null && trel < radio;
}

/** "15.4 90% · TREL 22%" as parts; `low` marks a TREL figure below the radio's. [] when neither radio is used. */
export function preferenceParts(
  p: RadioPreference | null | undefined,
): { text: string; low: boolean }[] {
  const radio = radioPref(p, 'ieee802154');
  const trel = radioPref(p, 'trel');
  const parts: { text: string; low: boolean }[] = [];
  if (radio !== null) parts.push({ text: `15.4 ${preferencePercent(radio)}`, low: false });
  if (radio !== null && trel !== null) parts.push({ text: ' · ', low: false });
  if (trel !== null) {
    parts.push({ text: 'TREL ', low: false });
    parts.push({ text: preferencePercent(trel), low: trelLow(p) });
  }
  return parts;
}
