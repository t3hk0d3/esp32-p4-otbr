export type ApiResult<T> =
  | { ok: true; status: number; data: T }
  | {
      ok: false;
      status: number;
      error: string;
      detail: string | null;
      /** The refused field, when a 400 names one (PUT /device/names, /device/time). */
      field?: string;
      /** The seconds a 429 says to wait (Retry-After). */
      retryAfterS?: number;
      /** The board's answer to a write was lost and a login is needed: a 401 that may not have come from the board. */
      lost?: true;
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

let unauthorized: () => void = () => {};
let loginNeeded: () => Promise<boolean> = async () => false;

/** `hook` runs on every 401 but those of /auth/ (there it is a wrong password). One hook: a later one replaces it. */
export function onUnauthorized(hook: () => void): void {
  unauthorized = hook;
}

/**
 * `hook` says whether a login is needed after a write ended in a network failure: the board refuses an upload without
 * reading it all, and the browser then loses the 401 with the connection. True makes the write's result a 401 marked
 * `lost`.
 */
export function onLostWrite(hook: () => Promise<boolean>): void {
  loginNeeded = hook;
}

/** No answer came, so the board may have done what a write asked; any other failure is its refusal. */
export function outcomeUnknown(r: Extract<ApiResult<unknown>, { ok: false }>): boolean {
  return r.status === 0 || r.lost === true;
}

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

type Failure = Extract<ApiResult<never>, { ok: false }>;

const isAuthPath = (path: string) => path.startsWith('/auth/');

/** What an answer with an error status says. `value` is its body, or null when that was no JSON. */
function failure(path: string, response: Response, value: unknown): Failure {
  const obj =
    value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : null;
  const error = asText(obj?.error);
  const field = asText(obj?.field);
  const retryAfterS = Number(response.headers.get('Retry-After'));
  if (response.status === 401 && !isAuthPath(path)) unauthorized();
  return {
    ok: false,
    status: response.status,
    error: error ?? `http_${response.status}`,
    // Thread REST names its reason ErrorMessage, the Thread web GUI message.
    detail: asText(obj?.detail) ?? asText(obj?.ErrorMessage) ?? asText(obj?.message),
    ...(field ? { field } : {}),
    ...(response.status === 429 && retryAfterS > 0 ? { retryAfterS } : {}),
  };
}

/** A signal that fires after `timeoutMs` (0: never) and when the caller's does. */
function abortAfter(timeoutMs: number, caller: AbortSignal | undefined) {
  const controller = new AbortController();
  let timedOut = false;
  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : undefined;
  const onCallerAbort = () => controller.abort();
  if (caller?.aborted) controller.abort();
  else caller?.addEventListener('abort', onCallerAbort, { once: true });
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    stopTimer: () => clearTimeout(timer),
    forgetCaller: () => caller?.removeEventListener('abort', onCallerAbort),
  };
}

/** Calls the board and never throws: HTTP errors, timeouts and network failures come back as `ok: false`. */
export async function request<T>(
  method: 'GET' | 'PUT' | 'POST' | 'DELETE',
  path: string,
  opts: RequestOptions = {},
): Promise<ApiResult<T>> {
  const abort = abortAfter(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS, opts.signal);
  const init: RequestInit = { method, signal: abort.signal };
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
    return failure(path, response, body.kind === 'json' ? body.value : null);
  } catch {
    const lostWrite = method !== 'GET' && !isAuthPath(path) && !abort.signal.aborted;
    if (lostWrite && (await loginNeeded()))
      return { ok: false, status: 401, error: 'unauthorized', detail: null, lost: true };
    return { ok: false, status: 0, error: abort.timedOut() ? 'timeout' : 'network', detail: null };
  } finally {
    abort.stopTimer();
    abort.forgetCaller();
  }
}

/**
 * GETs an answer that goes on, and hands out its body as it arrives. Errors come back as those of `request`. The
 * timeout is for the beginning of the answer; the caller's signal ends the body too.
 */
export async function requestStream(
  path: string,
  opts: { timeoutMs?: number; signal?: AbortSignal },
): Promise<ApiResult<ReadableStream<Uint8Array>>> {
  const abort = abortAfter(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS, opts.signal);
  try {
    const response = await fetch(path, { method: 'GET', signal: abort.signal });
    if (response.ok)
      return {
        ok: true,
        status: response.status,
        data: response.body ?? new Blob([]).stream(),
      };
    const body = await readBody(response);
    return failure(path, response, body.kind === 'json' ? body.value : null);
  } catch {
    return { ok: false, status: 0, error: abort.timedOut() ? 'timeout' : 'network', detail: null };
  } finally {
    abort.stopTimer();
  }
}
