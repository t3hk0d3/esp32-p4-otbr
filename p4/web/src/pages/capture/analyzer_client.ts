// Runs the packet analyzer sealed off: a worker in a hidden frame that can reach neither the board nor the internet.
// It is somebody else's code and it gets the network keys, so nothing it says is taken on trust.

import { monotonicMs } from '../../lib/clock';
import type {
  AnalyzerFiles,
  AnalyzerSetup,
  FrameDetail,
  FrameField,
  FrameRow,
  LoadFailure,
  RowsAnswer,
  WorkerRequest,
} from './analyzer_types';
import { analyzerWorker } from './analyzer_worker';

/** Wireshark in its frame. One request at a time; when one fails with AnalyzerStopped, the analyzer is gone. */
export interface Analyzer {
  /** The Wireshark version. */
  version: string;
  /** Opens a whole pcap file. Gives its number of frames. */
  replace(file: Uint8Array): Promise<number>;
  /** Adds whole frames to the file and opens it again. Gives its number of frames. */
  append(frames: Uint8Array): Promise<number>;
  /** Matching frames, from the given match on; 'end' gives the last ones. */
  rows(filter: string, from: number | 'end', count: number): Promise<RowsAnswer>;
  /** Wireshark's reason why this is not a filter, or null. */
  checkFilter(text: string): Promise<string | null>;
  /** The frames up to this number that later ones need to be decrypted. */
  origins(upTo: number): Promise<number[]>;
  frame(number: number): Promise<FrameDetail>;
  stop(): void;
}

/** The analyzer is gone: it failed, it did not answer, or `stop()` ended it. */
export class AnalyzerStopped extends Error {
  constructor(
    override readonly cause: 'crash' | 'silent' | 'closed',
    reason: string,
  ) {
    super(reason);
  }
}

const SILENT_TICKS = 30;
const TICK_MS = 1000;
/** A tick this late means that the device slept, not that the analyzer is silent. */
const LATE_MS = 2000;

// The frame may not connect to anything. That it may not open an address either is up to the page's own policy
// (index.html). Wiregasm does not start without 'unsafe-eval'.
const POLICY =
  "default-src 'none'; script-src 'unsafe-inline' blob: 'wasm-unsafe-eval' 'unsafe-eval'; worker-src blob:; connect-src 'none'";

/** The frame's own script: it starts the worker with the first message, and passes messages on. */
const FRAME = `<!doctype html><meta http-equiv="Content-Security-Policy" content="${POLICY}"><script>
let worker;
onmessage = (e) => {
  if (e.source !== parent) return;
  if (!worker) {
    const code = new Blob([e.data.code], { type: 'text/javascript' });
    worker = new Worker(URL.createObjectURL(code));
    worker.onmessage = (m) => parent.postMessage(m.data, '*');
    worker.onerror = (m) => parent.postMessage({ crash: m.message || 'the worker failed' }, '*');
  }
  worker.postMessage(e.data.request);
};
parent.postMessage({ ready: true }, '*');
</script>`;

/** An answer that is not what was asked for. */
const wrong = (what: string) => new AnalyzerStopped('crash', `wrong answer: ${what}`);

function record(value: unknown, what: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object') throw wrong(what);
  return value as Record<string, unknown>;
}

function list<T>(value: unknown, what: string, read: (item: unknown) => T): T[] {
  if (!Array.isArray(value)) throw wrong(what);
  return value.map(read);
}

function text(value: unknown, what: string): string {
  if (typeof value !== 'string') throw wrong(what);
  return value;
}

function flag(value: unknown, what: string): boolean {
  if (typeof value !== 'boolean') throw wrong(what);
  return value;
}

function whole(value: unknown, what: string, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > max)
    throw wrong(what);
  return value;
}

function toRow(value: unknown): FrameRow {
  const row = record(value, 'row');
  return {
    number: whole(row.number, 'row number'),
    source: text(row.source, 'source'),
    destination: text(row.destination, 'destination'),
    protocol: text(row.protocol, 'protocol'),
    rssi: text(row.rssi, 'rssi'),
    info: text(row.info, 'info'),
    encrypted: flag(row.encrypted, 'encrypted'),
  };
}

function toRows(value: unknown, count: number): RowsAnswer {
  const answer = record(value, 'rows');
  const rows = list(answer.rows, 'rows', toRow);
  if (rows.length > count) throw wrong('too many rows');
  return { matched: whole(answer.matched, 'matched'), from: whole(answer.from, 'from'), rows };
}

function toField(value: unknown): FrameField {
  const field = record(value, 'field');
  return {
    label: text(field.label, 'label'),
    start: whole(field.start, 'start'),
    length: whole(field.length, 'length'),
    view: whole(field.view, 'view'),
    reference: field.reference === null ? null : whole(field.reference, 'reference'),
    filter: text(field.filter, 'filter'),
    children: list(field.children, 'children', toField),
  };
}

function toDetail(value: unknown, number: number): FrameDetail {
  const detail = record(value, 'frame');
  if (detail.number !== number) throw wrong('another frame');
  return {
    number,
    views: list(detail.views, 'views', (item) => {
      const view = record(item, 'view');
      if (!(view.bytes instanceof Uint8Array)) throw wrong('bytes');
      return { name: text(view.name, 'view name'), bytes: view.bytes };
    }),
    fields: list(detail.fields, 'fields', toField),
  };
}

type OpenRequest = {
  id: number;
  resolve(value: unknown): void;
  reject(reason: AnalyzerStopped): void;
  silentTicks: number;
};

/** The frame, its messages and its clock. */
class SealedFrame {
  private readonly element = document.createElement('iframe');
  /** The first request, until the frame is ready for it. */
  private waiting: (() => void) | null = null;
  private open: OpenRequest | null = null;
  private lastId = 0;
  private lastTick = monotonicMs();
  private readonly ticker = setInterval(() => this.tick(), TICK_MS);
  private ended: AnalyzerStopped | null = null;

  constructor() {
    this.element.setAttribute('sandbox', 'allow-scripts');
    this.element.hidden = true;
    this.element.setAttribute('srcdoc', FRAME);
    window.addEventListener('message', this.onMessage);
    document.body.append(this.element);
  }

  /** Sends one request. `read` checks the answer; what it throws ends the analyzer. */
  ask<T>(
    request: WorkerRequest,
    read: (value: unknown) => T,
    options: { code?: string; transfer?: Transferable[] } = {},
  ): Promise<T> {
    if (this.ended) return Promise.reject(this.ended);
    if (this.open) return Promise.reject(new Error('the analyzer is busy'));
    const id = ++this.lastId;
    const answer = new Promise<unknown>((resolve, reject) => {
      this.open = { id, resolve, reject, silentTicks: 0 };
    });
    // Its origin is opaque, so there is no target origin to name.
    const send = () =>
      this.element.contentWindow?.postMessage(
        { code: options.code, request: { id, ...request } },
        '*',
        options.transfer ?? [],
      );
    if (options.code) this.waiting = send;
    else send();
    return answer.then((value) => {
      try {
        return read(value);
      } catch (e) {
        const reason = e instanceof AnalyzerStopped ? e : wrong(String(e));
        this.end(reason);
        throw reason;
      }
    });
  }

  end(reason: AnalyzerStopped): void {
    if (this.ended) return;
    this.ended = reason;
    clearInterval(this.ticker);
    window.removeEventListener('message', this.onMessage);
    this.element.remove();
    this.open?.reject(reason);
    this.open = null;
  }

  private readonly onMessage = (event: MessageEvent) => {
    if (event.source !== this.element.contentWindow || event.source === null) return;
    const data: unknown = event.data;
    if (data === null || typeof data !== 'object') return;
    const message = data as Record<string, unknown>;
    if ('ready' in message) {
      this.waiting?.();
      this.waiting = null;
    } else if ('crash' in message) {
      this.end(new AnalyzerStopped('crash', String(message.crash)));
    } else if (this.open && message.id === this.open.id) {
      if ('error' in message) {
        this.end(new AnalyzerStopped('crash', String(message.error)));
      } else {
        const { resolve } = this.open;
        this.open = null;
        resolve(message.value);
      }
    }
  };

  private tick(): void {
    const now = monotonicMs();
    const late = now - this.lastTick - TICK_MS > LATE_MS;
    this.lastTick = now;
    if (!this.open || late) return;
    this.open.silentTicks += 1;
    if (this.open.silentTicks >= SILENT_TICKS)
      this.end(new AnalyzerStopped('silent', `no answer for ${SILENT_TICKS} s`));
  }
}

/** A copy of just these bytes: sending a part of a buffer would send all of it. */
const ownBytes = (bytes: Uint8Array) => new Uint8Array(bytes);

/** Starts Wireshark with these files and settings. The caller keeps the files, for a restart. */
export async function startAnalyzer(
  files: AnalyzerFiles,
  setup: AnalyzerSetup,
): Promise<{ ok: true; analyzer: Analyzer } | { ok: false; failure: LoadFailure }> {
  const frame = new SealedFrame();
  let version: string;
  try {
    version = await frame.ask({ op: 'start', files, setup }, (v) => text(v, 'version'), {
      code: `(${analyzerWorker.toString()})(self)`,
    });
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    return {
      ok: false,
      failure: { kind: 'unsupported', detail: `The analyzer did not start: ${detail}` },
    };
  }
  const send = (op: 'replace' | 'append', bytes: Uint8Array) => {
    const own = ownBytes(bytes);
    const request: WorkerRequest = op === 'replace' ? { op, file: own } : { op, frames: own };
    return frame.ask(request, (v) => whole(v, 'number of frames'), { transfer: [own.buffer] });
  };
  return {
    ok: true,
    analyzer: {
      version,
      replace: (file) => send('replace', file),
      append: (added) => send('append', added),
      rows: (filter, from, count) =>
        frame.ask({ op: 'rows', filter, from, count }, (v) => toRows(v, count)),
      checkFilter: (typed) =>
        frame.ask({ op: 'checkFilter', text: typed }, (v) =>
          v === null ? null : text(v, 'filter reason'),
        ),
      origins: (upTo) =>
        frame.ask({ op: 'origins', upTo }, (v) =>
          list(v, 'origins', (n) => whole(n, 'origin', upTo)),
        ),
      frame: (number) => frame.ask({ op: 'frame', number }, (v) => toDetail(v, number)),
      stop: () => frame.end(new AnalyzerStopped('closed', 'closed')),
    },
  };
}
