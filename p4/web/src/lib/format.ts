/** Remaining trial time as minutes:seconds, "4:59". */
export function formatRemaining(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const rest = s % 60;
  return `${Math.floor(s / 60)}:${rest < 10 ? '0' : ''}${rest}`;
}

/** Uptime in words with the two largest units: "2 d 3 h", "7 h 35 min", "12 min", "40 s". */
export function durationText(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const d = Math.floor(s / 86400);
  const h = Math.floor(s / 3600) % 24;
  const m = Math.floor(s / 60) % 60;
  if (d) return `${d} d ${h} h`;
  if (h) return `${h} h ${m} min`;
  if (m) return `${m} min`;
  return `${s} s`;
}

/** The narrow no-break space (U+202F) between a figure and its unit sign, and between groups of thousands. */
const NNBSP = '\u202f';

/**
 * Bytes in the largest 1024-based unit that fits: "500 B", "1.5 KB", "64 KB", "408 KB", "30.2 MB". One decimal under
 * 100 (dropped when it is 0); whole numbers from 100 and for bytes.
 */
export function bytesText(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const figure =
    unit > 0 && value < 100 ? String(Number(value.toFixed(1))) : String(Math.round(value));
  return `${figure} ${units[unit]}`;
}

/** A percentage with `digits` decimals and a narrow no-break space before the sign: "12.3 %". */
export function pct(value: number, digits = 1): string {
  return `${Number(value).toFixed(digits)}${NNBSP}%`;
}

/** A whole number with its thousands grouped by narrow no-break spaces ("11 950"); "-" for no number. */
export function groupNumber(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '-';
  const sign = n < 0 ? '-' : '';
  return sign + String(Math.abs(Math.round(n))).replace(/\B(?=(\d{3})+(?!\d))/g, NNBSP);
}

/** A board time (epoch seconds) in the browser's locale: "-" for none, "clock not set" for 0. */
export function epochText(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return '-';
  if (!seconds) return 'clock not set';
  return new Date(seconds * 1000).toLocaleString();
}

/** A 16-bit id (PAN ID, short address) as `0x` and four lower-case hex digits, as Thread's PAN ID is shown. */
export function hex16(n: number): string {
  return `0x${n.toString(16).padStart(4, '0')}`;
}

/** An extended address (hex digits) with a colon between the bytes. */
export function extendedText(hex: string): string {
  return hex.match(/.{1,2}/g)?.join(':') ?? '';
}
