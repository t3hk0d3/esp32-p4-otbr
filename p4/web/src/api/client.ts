export type ApiResult<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; error: string; detail: string | null };

export interface RequestOptions {
  body?: unknown;
  timeoutMs?: number;
  signal?: AbortSignal;
}

const DEFAULT_TIMEOUT_MS = 5000;

function asText(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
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
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const onCallerAbort = () => controller.abort();
  if (opts.signal) {
    if (opts.signal.aborted) controller.abort();
    else opts.signal.addEventListener('abort', onCallerAbort, { once: true });
  }
  const init: RequestInit = { method, signal: controller.signal };
  if (opts.body !== undefined) {
    init.headers = { 'Content-Type': 'application/json' };
    init.body = JSON.stringify(opts.body);
  }
  try {
    const response = await fetch(path, init);
    const body = await readJson(response);
    if (response.ok) return { ok: true, status: response.status, data: body as T };
    const obj =
      body !== null && typeof body === 'object' ? (body as Record<string, unknown>) : null;
    const error = asText(obj?.error);
    return {
      ok: false,
      status: response.status,
      error: error ?? `http_${response.status}`,
      detail: asText(obj?.detail),
    };
  } catch {
    return { ok: false, status: 0, error: timedOut ? 'timeout' : 'network', detail: null };
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onCallerAbort);
  }
}
