// The real analyzer (tests/analyzer) and the test captures (tests/captures) for tests in the Node environment.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import type {
  FrameDetail,
  RowsAnswer,
  WiregasmModule,
  WorkerAnswer,
  WorkerRequest,
  WorkerScope,
} from '../../../src/pages/capture/analyzer_types';

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
const DIST = path('../../analyzer/node_modules/@goodtools/wiregasm/dist/');
const CAPTURES = path('../../captures/');
const load = createRequire(import.meta.url)(`${DIST}wiregasm.js`) as (o: object) => unknown;

export type ListedFrame = { kind: string; readable: boolean; rssi: number };
export type ListedCapture = {
  file: string;
  keys: string[];
  frames: ListedFrame[];
  split: number;
  dataset: string;
};
export const CAPTURE_LIST = JSON.parse(readFileSync(`${CAPTURES}captures.json`, 'utf8')) as Record<
  'thread' | 'zigbee' | 'crash',
  ListedCapture
>;

/** A pcap file as its header and its records, so that a test can put another file together. */
export function captureFile(name: 'thread' | 'zigbee' | 'crash') {
  const bytes = new Uint8Array(readFileSync(CAPTURES + CAPTURE_LIST[name].file));
  const view = new DataView(bytes.buffer);
  const records: Uint8Array[] = [];
  for (let at = 24; at < bytes.length; ) {
    const end = at + 16 + view.getUint32(at + 8, true);
    records.push(bytes.slice(at, end));
    at = end;
  }
  return { bytes, header: bytes.slice(0, 24), records };
}

export function join(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const buffer = (name: string): ArrayBuffer => new Uint8Array(readFileSync(DIST + name)).buffer;

/** Starts `worker` as the frame does. Calls reject with the analyzer's reason when it crashes. */
export async function startReal(
  worker: (scope: WorkerScope) => void,
  keyFiles: Record<string, string>,
  meshLocalPrefix: string | null = null,
) {
  const open = new Map<number, (answer: WorkerAnswer) => void>();
  let module: WiregasmModule | undefined;
  let lastId = 0;
  const scope: WorkerScope = {
    onmessage: null,
    postMessage(answer) {
      open.get(answer.id)?.(answer);
      open.delete(answer.id);
    },
    importScripts() {
      scope.loadWiregasm = async (options) => {
        module = (await load(options)) as WiregasmModule;
        return module;
      };
    },
  };
  worker(scope);
  const ask = <T>(request: WorkerRequest): Promise<T> =>
    new Promise((resolve, reject) => {
      const id = ++lastId;
      open.set(id, (a) => ('error' in a ? reject(new Error(a.error)) : resolve(a.value as T)));
      scope.onmessage?.({ data: { id, ...request } });
    });
  const version = await ask<string>({
    op: 'start',
    files: {
      js: buffer('wiregasm.js'),
      wasmGz: buffer('wiregasm.wasm.gz'),
      dataGz: buffer('wiregasm.data.gz'),
    },
    setup: { keyFiles, meshLocalPrefix },
  });
  return {
    version,
    memory: () => module?.HEAPU8.length ?? 0,
    replace: (file: Uint8Array) => ask<number>({ op: 'replace', file }),
    append: (frames: Uint8Array) => ask<number>({ op: 'append', frames }),
    rows: (filter: string, from: number | 'end' = 0, count = 1000) =>
      ask<RowsAnswer>({ op: 'rows', filter, from, count }),
    checkFilter: (text: string) => ask<string | null>({ op: 'checkFilter', text }),
    origins: (upTo: number) => ask<number[]>({ op: 'origins', upTo }),
    frame: (number: number) => ask<FrameDetail>({ op: 'frame', number }),
  };
}

export type RealAnalyzer = Awaited<ReturnType<typeof startReal>>;
