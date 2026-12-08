import { errorMessage } from '../lib/errors';
import { type ApiResult, type RequestOptions, request } from './client';

// The Thread web GUI's endpoints (docs/api.md, "Thread web GUI endpoints the web UI uses"). They answer HTTP 200 with
// {error, result, message}: `error` 0 is success, any other number an OpenThread error. Thread REST (/node/...) has
// plain bodies and goes through request().

type Envelope = { error?: unknown; result?: unknown; message?: unknown };

/** Calls a Thread web GUI endpoint: `data` is the envelope's `result`; an OpenThread error comes back as a failure. */
export async function guiRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  opts: RequestOptions = {},
): Promise<ApiResult<T>> {
  const r = await request<Envelope | null>(method, path, opts);
  if (!r.ok) return r;
  const body = r.data;
  if (body === null || typeof body !== 'object' || typeof body.error !== 'number')
    return { ok: false, status: r.status, error: 'bad_json', detail: null };
  if (body.error !== 0) {
    const message = typeof body.message === 'string' ? body.message : null;
    // Some calls put OpenThread's own reason in the result: {status: "error", message: "InvalidArgs"}.
    const inner = (body.result as { message?: unknown } | null)?.message;
    const reason = typeof inner === 'string' && inner !== '' ? inner : null;
    return {
      ok: false,
      status: r.status,
      error: `ot_${body.error}`,
      detail: message && reason ? `${message}: ${reason}` : (message ?? reason),
    };
  }
  return { ok: true, status: r.status, data: body.result as T };
}

/** Text for a failed Thread call (web GUI or REST): what the status means for Thread, with the board's reason. */
export function threadErrorMessage(r: Extract<ApiResult<unknown>, { ok: false }>): string {
  const why = r.detail ? ` (${r.detail})` : '';
  if (r.status === 403)
    return 'Refused on the management address: open the web UI on the Thread backbone address for Thread changes.';
  if (r.status === 409) return `The board is busy${why}.`;
  if (r.status === 503) return `The Thread network is not running${why}.`;
  if (r.status === 200 && r.error !== 'bad_json')
    return r.detail || 'The board refused the request.';
  return errorMessage(r);
}
