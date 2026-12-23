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
  const lead = STATUS_TEXT[r.status] ?? `Request failed (HTTP ${r.status})`;
  const rest = r.detail || r.error;
  return rest ? `${lead}: ${rest}` : lead;
}
