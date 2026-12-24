import type { ApiResult } from '../api/client';

const STATUS_TEXT: Record<number, string> = {
  409: 'The device is busy',
  412: 'Not possible without the maintenance jumper',
  413: 'Too large',
  502: 'Transfer failed',
  503: 'Not available now',
};

/** Text for a failed call: an explanation of the status, then the detail (or the error code) from the board. */
export function errorMessage(r: Extract<ApiResult<unknown>, { ok: false }>): string {
  if (r.error === 'bad_json') return 'The board sent an answer that could not be read.';
  if (r.status === 0)
    return 'No answer from the board (the connection was closed or it is rebooting).';
  if (r.lost)
    return 'The connection was lost, and the board needs a login. Log in, then check the result before you try again.';
  // The detail is for programs ("send a valid token").
  if (r.status === 401) return 'The board needs a login. Log in, then try again.';
  if (r.status === 429)
    return `Too many wrong passwords. Try again ${r.retryAfterS ? `in ${r.retryAfterS} s` : 'later'}.`;
  const lead = STATUS_TEXT[r.status] ?? `Request failed (HTTP ${r.status})`;
  const rest = r.detail || r.error;
  return rest ? `${lead}: ${rest}` : lead;
}
