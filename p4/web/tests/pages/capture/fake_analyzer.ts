// An analyzer for tests of the page: it keeps the file it was given and answers from it, one request at a time.
import { type Analyzer, AnalyzerStopped } from '../../../src/pages/capture/analyzer_client';
import type { FrameRow } from '../../../src/pages/capture/analyzer_types';

export const ACK = 1;
export const UNREADABLE = 2;
export const CONTROL = 4;

/** Record `id` of a capture; one second passes from one to the next. */
export function fakeRecord(id: number, flags = 0): Uint8Array {
  const record = new Uint8Array(19);
  const view = new DataView(record.buffer);
  view.setUint32(0, id, true);
  view.setUint32(8, 3, true);
  view.setUint32(12, 3, true);
  view.setUint16(16, id);
  record[18] = flags;
  return record;
}

/** `id` is 0 for a record without its bytes. */
type FakeFrame = { number: number; id: number; flags: number };

function framesIn(file: Uint8Array): Omit<FakeFrame, 'number'>[] {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const frames = [];
  for (let at = 0; at < file.length; ) {
    const length = view.getUint32(at + 8, true);
    frames.push({
      id: length ? view.getUint16(at + 16) : 0,
      flags: length ? view.getUint8(at + 18) : 0,
    });
    at += 16 + length;
  }
  return frames;
}

/** Splits at the outermost "&&". */
function clausesOf(filter: string): string[] {
  const clauses = [''];
  let depth = 0;
  for (const part of filter.split(/(\(|\)| && )/)) {
    if (part === ' && ' && depth === 0) {
      clauses.push('');
      continue;
    }
    if (part === '(') depth += 1;
    if (part === ')') depth -= 1;
    clauses[clauses.length - 1] += part;
  }
  return clauses.filter(Boolean);
}

function matches(frame: FakeFrame, clause: string): boolean {
  const number = /^frame\.number (<=|<|>|==) (\d+)$/.exec(clause);
  if (number) {
    const n = Number(number[2]);
    if (number[1] === '==') return frame.number === n;
    if (number[1] === '>') return frame.number > n;
    return number[1] === '<' ? frame.number < n : frame.number <= n;
  }
  const every = /^\(every (\d+)\)$/.exec(clause);
  if (every) return frame.id % Number(every[1]) === 0;
  if (clause === '!(wpan.frame_type == 2)') return !(frame.flags & ACK);
  if (clause.startsWith('!(wpan.frame_type == 0')) return true;
  if (clause.startsWith('((')) {
    return (
      (clause.includes('wpan.decrypt_error') && (frame.flags & UNREADABLE) !== 0) ||
      (clause.includes('(mle || ') && (frame.flags & CONTROL) !== 0)
    );
  }
  // No other frame tells more about a device.
  if (/ and wpan\.src(16|64) /.test(`${clause} `)) return false;
  if (/wpan\.|icmpv6|ipv6\./.test(clause)) return true;
  throw new Error(`the fake analyzer does not know ${clause}`);
}

export type FakeAnalyzer = Analyzer & {
  /** Every request, such as "append 3", "rows 0 5" or "frame 7". */
  log: string[];
  /** What a request takes, in ms, by its first word. */
  takes: Record<string, number>;
  /** Gives the reason why the analyzer stops at this request, or nothing. */
  stopsAt: (request: string) => 'crash' | 'silent' | undefined;
  /** The ids of records it stops at when it opens a file that has them. */
  poison: number[];
  /** The ids of the records in its file. */
  ids(): number[];
  /** The ids of the records others need. */
  teachers: number[];
};

export function fakeAnalyzer(): FakeAnalyzer {
  let file: FakeFrame[] = [];
  let busy = false;
  let ended: AnalyzerStopped | null = null;
  let end: (e: AnalyzerStopped) => void = () => {};

  async function ask<T>(request: string, answer: () => T): Promise<T> {
    if (ended) throw ended;
    if (busy) throw new Error(`the analyzer is busy, and was asked for "${request}"`);
    busy = true;
    fake.log.push(request);
    const stopped = new Promise<never>((_, reject) => {
      end = reject;
    });
    const ms = fake.takes[request.split(' ')[0] ?? ''] ?? 0;
    await Promise.race([ms ? new Promise((r) => setTimeout(r, ms)) : null, stopped]);
    busy = false;
    const cause = fake.stopsAt(request);
    if (cause) {
      ended = new AnalyzerStopped(cause, 'boom');
      throw ended;
    }
    const value = answer();
    if (file.some((frame) => fake.poison.includes(frame.id))) {
      ended = new AnalyzerStopped('crash', 'boom');
      throw ended;
    }
    return value;
  }
  const add = (bytes: Uint8Array) => {
    for (const frame of framesIn(bytes)) file.push({ number: file.length + 1, ...frame });
    return file.length;
  };
  const toRow = ({ number, id, flags }: FakeFrame): FrameRow => ({
    number,
    source: String(id),
    destination: '',
    protocol: '',
    rssi: '',
    info: `Reassembled in #${number}`,
    encrypted: (flags & UNREADABLE) !== 0,
  });

  const fake: FakeAnalyzer = {
    version: '5',
    log: [],
    takes: {},
    stopsAt: () => undefined,
    teachers: [],
    poison: [],
    ids: () => file.map((f) => f.id),
    replace: (bytes) =>
      ask(`replace ${framesIn(bytes.subarray(24)).length}`, () => {
        file = [];
        return add(bytes.subarray(24));
      }),
    append: (bytes) => ask(`append ${framesIn(bytes).length}`, () => add(bytes)),
    rows: (filter, from, count) =>
      ask(`rows ${from} ${count}`, () => {
        const clauses = clausesOf(filter);
        const found = file.filter((frame) => clauses.every((clause) => matches(frame, clause)));
        const first = from === 'end' ? Math.max(0, found.length - count) : from;
        return {
          matched: found.length,
          from: first,
          rows: found.slice(first, first + count).map(toRow),
        };
      }),
    checkFilter: (text) =>
      ask(`check ${text}`, () => (text.startsWith('every ') ? null : `"${text}" is no filter`)),
    origins: (upTo) =>
      ask(`origins ${upTo}`, () =>
        file.filter((f) => f.number <= upTo && fake.teachers.includes(f.id)).map((f) => f.number),
      ),
    frame: (number) =>
      ask(`frame ${number}`, () => ({
        number,
        views: [{ name: 'Raw', bytes: new Uint8Array([file[number - 1]?.id ?? 0]) }],
        fields: [
          {
            label: `Response To: ${number - 1}`,
            start: 0,
            length: 1,
            view: 0,
            reference: number - 1,
            filter: '',
            children: [],
          },
        ],
      })),
    stop() {
      ended = new AnalyzerStopped('closed', 'closed');
      end(ended);
    },
  };
  return fake;
}
