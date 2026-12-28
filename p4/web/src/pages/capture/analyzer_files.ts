// Downloads the packet analyzer (Wiregasm: Wireshark as WebAssembly) from the CDN and checks every byte of it.
// Nothing here runs before a person asked for the analyzer.

import type { AnalyzerFiles, LoadFailure } from './analyzer_types';

export const ANALYZER_BASE = 'https://cdn.jsdelivr.net/npm/@goodtools/wiregasm@2.1.0/dist/';

/** The files of exactly this version: SHA-256 (base64) and size. */
export const ANALYZER_FILES = [
  { name: 'wiregasm.js', sha256: 'I08aUoEqhHycjHCUg0RQpMBvGtSMe9jtrLlRgEBO9Ho=', bytes: 377155 },
  {
    name: 'wiregasm.wasm.gz',
    sha256: 'dTZjxCpipZMjcxTNRSP9f1663fZP6WUDiamobmcMigE=',
    bytes: 21500452,
  },
  {
    name: 'wiregasm.data.gz',
    sha256: 'uB+lG5su3d7JuhwAYZ2Dpb2GozBILNuzUvzvaEFpOuM=',
    bytes: 523229,
  },
] as const satisfies readonly { name: string; sha256: string; bytes: number }[];

type AnalyzerFile = (typeof ANALYZER_FILES)[number];
type LoadResult =
  | { ok: true; files: AnalyzerFiles }
  | { ok: false; failure: LoadFailure }
  | { ok: false; cancelled: true };

/** What the download takes. */
export const ANALYZER_BYTES = ANALYZER_FILES.reduce((sum, file) => sum + file.bytes, 0);
const STALL_MS = 15_000;
const WRONG_SHA256 = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';

/** Ends all downloads with one reason. */
class LoadError extends Error {
  constructor(readonly failure: LoadFailure) {
    super(failure.detail);
  }
}

/** The bytes of `blob`, or a rejection when their checksum differs. `crypto.subtle` does not exist on plain HTTP. */
async function checked(blob: Blob, sha256: string): Promise<ArrayBuffer> {
  const url = URL.createObjectURL(blob);
  try {
    return await (await fetch(url, { integrity: `sha256-${sha256}` })).arrayBuffer();
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** What this browser lacks for the analyzer, or null. */
export async function missingFeature(scope: typeof globalThis): Promise<string | null> {
  if (typeof scope.WebAssembly === 'undefined') return 'WebAssembly';
  if (typeof scope.Worker === 'undefined') return 'web workers';
  if (typeof scope.DecompressionStream === 'undefined') return 'gzip decompression';
  const refuses = await checked(new Blob(['x']), WRONG_SHA256).then(
    () => false,
    () => true,
  );
  return refuses ? null : 'checksum checks for downloads';
}

const refused = (file: AnalyzerFile) =>
  new LoadError({ kind: 'refused', detail: `${file.name}: checksum does not match` });

async function download(
  file: AnalyzerFile,
  init: RequestInit,
  onData: (bytes: number) => void,
): Promise<ArrayBuffer> {
  const url = ANALYZER_BASE + file.name;
  const unreachable = (e: unknown) =>
    new LoadError({
      kind: 'unreachable',
      detail: `${url}: ${e instanceof Error ? e.message : String(e)}`,
    });
  const parts: Uint8Array<ArrayBuffer>[] = [];
  try {
    const answer = await fetch(url, init);
    if (!answer.ok)
      throw new LoadError({
        kind: 'unreachable',
        detail: `${url}: HTTP ${answer.status}`,
        status: answer.status,
      });
    const reader = answer.body?.getReader();
    let size = 0;
    for (;;) {
      const next = await reader?.read();
      if (!next || next.done) break;
      size += next.value.length;
      if (size > file.bytes) throw refused(file);
      parts.push(next.value);
      onData(next.value.length);
    }
  } catch (e) {
    throw e instanceof LoadError ? e : unreachable(e);
  }
  return checked(new Blob(parts), file.sha256).catch(() => {
    throw refused(file);
  });
}

/** Gets the three files. `fresh` goes past the browser's cache, for the attempt after a refused file. */
export async function loadAnalyzerFiles(opts: {
  onProgress(done: number, total: number): void;
  signal: AbortSignal;
  fresh: boolean;
}): Promise<LoadResult> {
  const missing = await missingFeature(globalThis);
  if (missing)
    return {
      ok: false,
      failure: { kind: 'unsupported', detail: `This browser lacks ${missing}.` },
    };

  if (opts.signal.aborted) return { ok: false, cancelled: true };

  const stop = new AbortController();
  let end: (reason: Error) => void = () => {};
  const ended = new Promise<never>((_, reject) => {
    end = reject;
  });
  const cancel = () => end(new Error('cancelled'));
  // One clock for all three: on a slow line the small files may wait for the large one.
  let clock: ReturnType<typeof setTimeout> | undefined;
  const restartClock = () => {
    clearTimeout(clock);
    clock = setTimeout(() => {
      const detail = `${ANALYZER_BASE}: No data for ${STALL_MS / 1000} s`;
      end(new LoadError({ kind: 'unreachable', detail }));
    }, STALL_MS);
  };
  try {
    opts.signal.addEventListener('abort', cancel);
    restartClock();
    const init: RequestInit = {
      signal: stop.signal,
      mode: 'cors',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: opts.fresh ? 'reload' : 'default',
    };
    let done = 0;
    const onData = (bytes: number) => {
      done += bytes;
      restartClock();
      opts.onProgress(done, ANALYZER_BYTES);
    };
    const downloads = Promise.all(ANALYZER_FILES.map((file) => download(file, init, onData)));
    const [js, wasmGz, dataGz] = await Promise.race([downloads, ended]);
    return { ok: true, files: { js, wasmGz, dataGz } as AnalyzerFiles };
  } catch (e) {
    if (opts.signal.aborted) return { ok: false, cancelled: true };
    if (e instanceof LoadError) return { ok: false, failure: e.failure };
    throw e;
  } finally {
    clearTimeout(clock);
    opts.signal.removeEventListener('abort', cancel);
    stop.abort();
  }
}
