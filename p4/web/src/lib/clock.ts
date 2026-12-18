// Two clocks: a monotonic one for intervals and waits, the wall clock only for what shows a date or time.

/** Milliseconds on a clock that never jumps (performance.now): for delays, timeouts and "N s ago". */
export function monotonicMs(): number {
  return performance.now();
}

/** Milliseconds since the epoch (Date.now): only for wall-clock displays. */
export function wallMs(): number {
  return Date.now();
}
