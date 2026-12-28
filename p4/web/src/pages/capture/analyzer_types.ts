// The types the page and the packet analyzer share. Types only: the worker's source runs on its own.

/** The analyzer's three files as they come from the CDN; the last two are gzipped. */
export type AnalyzerFiles = { js: ArrayBuffer; wasmGz: ArrayBuffer; dataGz: ArrayBuffer };

/** Why there is no analyzer. `status` is the HTTP status when the CDN answered with an error. */
export type LoadFailure = {
  kind: 'unreachable' | 'refused' | 'unsupported';
  detail: string;
  status?: number;
};

/** What the analyzer is started with: Wireshark's key tables by file name, and the board's mesh-local prefix. */
export type AnalyzerSetup = { keyFiles: Record<string, string>; meshLocalPrefix: string | null };

/** One line of the frame list. `number` counts the frames of the analyzer's file, from 1. */
export type FrameRow = {
  number: number;
  source: string;
  destination: string;
  protocol: string;
  rssi: string;
  info: string;
  /** No key has opened it, or its sender is not known: what the filter "Not decrypted" shows. */
  encrypted: boolean;
};
export type RowsAnswer = { matched: number; from: number; rows: FrameRow[] };

/**
 * A line of the decoded frame: `length` bytes from `start` in the byte view `view`, the frame it refers to, and the
 * filter for its value; empty when there is none.
 */
export type FrameField = {
  label: string;
  start: number;
  length: number;
  view: number;
  reference: number | null;
  filter: string;
  children: FrameField[];
};
export type FrameDetail = {
  number: number;
  views: { name: string; bytes: Uint8Array }[];
  fields: FrameField[];
};

/** What the page asks the worker for. `from: 'end'` asks for the last `count` matching rows. */
export type WorkerRequest =
  | { op: 'start'; files: AnalyzerFiles; setup: AnalyzerSetup }
  | { op: 'replace'; file: Uint8Array }
  | { op: 'append'; frames: Uint8Array }
  | { op: 'rows'; filter: string; from: number | 'end'; count: number }
  | { op: 'checkFilter'; text: string }
  | { op: 'origins'; upTo: number }
  | { op: 'frame'; number: number };
export type WorkerAnswer = { id: number; value: unknown } | { id: number; error: string };

/** The part of the worker's global scope the analyzer uses. */
export type WorkerScope = {
  onmessage: ((event: { data: { id: number } & WorkerRequest }) => void) | null;
  postMessage(answer: WorkerAnswer): void;
  importScripts(url: string): void;
  /** Set by Wiregasm's script. */
  loadWiregasm?: (options: object) => Promise<WiregasmModule>;
};

/** A list in Wiregasm's memory: it stays there until it is deleted. */
export type WiregasmList<T> = { size(): number; get(index: number): T; delete(): void };
export type WiregasmField = {
  label: string;
  filter: string;
  start: number;
  length: number;
  data_source_idx: number;
  type: string;
  tree: WiregasmList<WiregasmField>;
};
export type WiregasmSession = {
  load(): { code: number; error: string; summary: { packet_count: number } };
  /** A `limit` of 0 gives every match. */
  getFrames(
    filter: string,
    skip: number,
    limit: number,
  ): {
    matched: number;
    frames: WiregasmList<{ number: number; columns: WiregasmList<string> }>;
  };
  getFrame(number: number): {
    number: number;
    comments: WiregasmList<string>;
    data_sources: WiregasmList<{ name: string; data: string }>;
    tree: WiregasmList<WiregasmField>;
    follow: WiregasmList<WiregasmList<string>>;
  };
  delete(): void;
};
/** The part of Wiregasm 2.1.0 the worker uses. */
export type WiregasmModule = {
  HEAPU8: Uint8Array;
  FS: {
    mkdirTree(path: string): void;
    writeFile(path: string, data: string | Uint8Array, options?: { flags: string }): void;
  };
  DissectSession: new (path: string) => WiregasmSession;
  init(): boolean;
  wiresharkVersion(): string;
  setPref(module: string, name: string, value: string): { code: number; error: string };
  applyPreferences(): void;
  checkFilter(text: string): { ok: boolean; error: string };
};
