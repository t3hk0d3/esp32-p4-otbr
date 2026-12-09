export type ApiResult<T> =
  | { ok: true; status: number; data: T }
  | {
      ok: false;
      status: number;
      error: string;
      detail: string | null;
      /** The refused field, when a 400 names one (PUT /device/names, /device/time). */
      field?: string;
    };

export interface RequestOptions {
  /** Sent as JSON. */
  body?: unknown;
  /** Sent as it is, as application/octet-stream (a file upload). */
  raw?: Blob;
  /** Sent as it is, as text/plain (Thread REST takes a dataset as hex text). */
  text?: string;
  /** 0: no timeout (install POSTs the board holds until the job ends). */
  timeoutMs?: number;
  signal?: AbortSignal;
  /** 'text': asks for text/plain and gives the answer body as text (GET /device/radio/log, a dataset as hex). */
  as?: 'json' | 'text';
}

const DEFAULT_TIMEOUT_MS = 5000;

function asText(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/** The body as JSON; `empty` for no body at all, `bad` for text that does not parse. A stalled body rejects on abort. */
async function readBody(
  response: Response,
): Promise<{ kind: 'json'; value: unknown } | { kind: 'empty' | 'bad' }> {
  const text = await response.text();
  if (text === '') return { kind: 'empty' };
  try {
    return { kind: 'json', value: JSON.parse(text) };
  } catch {
    return { kind: 'bad' };
  }
}

/** Calls the board and never throws: HTTP errors, timeouts and network failures come back as `ok: false`. */
export async function request<T>(
  method: 'GET' | 'PUT' | 'POST' | 'DELETE',
  path: string,
  opts: RequestOptions = {},
): Promise<ApiResult<T>> {
  const controller = new AbortController();
  let timedOut = false;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : undefined;
  const onCallerAbort = () => controller.abort();
  if (opts.signal) {
    if (opts.signal.aborted) controller.abort();
    else opts.signal.addEventListener('abort', onCallerAbort, { once: true });
  }
  const init: RequestInit = { method, signal: controller.signal };
  if (opts.raw !== undefined) {
    init.headers = { 'Content-Type': 'application/octet-stream' };
    init.body = opts.raw;
  } else if (opts.text !== undefined) {
    init.headers = { 'Content-Type': 'text/plain' };
    init.body = opts.text;
  } else if (opts.body !== undefined) {
    init.headers = { 'Content-Type': 'application/json' };
    init.body = JSON.stringify(opts.body);
  }
  if (opts.as === 'text') init.headers = { ...init.headers, Accept: 'text/plain' };
  try {
    const response = await fetch(path, init);
    if (opts.as === 'text' && response.ok)
      return { ok: true, status: response.status, data: (await response.text()) as T };
    const body = await readBody(response);
    if (response.ok) {
      if (body.kind === 'json') return { ok: true, status: response.status, data: body.value as T };
      if (body.kind === 'empty') return { ok: true, status: response.status, data: null as T };
      return { ok: false, status: response.status, error: 'bad_json', detail: null };
    }
    const value = body.kind === 'json' ? body.value : null;
    const obj =
      value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : null;
    const error = asText(obj?.error);
    const field = asText(obj?.field);
    return {
      ok: false,
      status: response.status,
      error: error ?? `http_${response.status}`,
      // Thread REST names its reason ErrorMessage, the Thread web GUI message.
      detail: asText(obj?.detail) ?? asText(obj?.ErrorMessage) ?? asText(obj?.message),
      ...(field ? { field } : {}),
    };
  } catch {
    return { ok: false, status: 0, error: timedOut ? 'timeout' : 'network', detail: null };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onCallerAbort);
  }
}
