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

/** Bytes as KB, or MB from 1 MiB, with one decimal. */
export function bytesText(bytes: number): string {
  if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(1)} MB`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

/** A load figure with one decimal and a percent sign. */
export function pct(value: number): string {
  return `${Number(value).toFixed(1)}%`;
}
