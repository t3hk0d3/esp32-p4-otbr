// The frames the page holds during a capture: the newest ones, and in front of them the few older ones without which
// Wireshark could not decrypt the newest (teaching frames). Frames have two numbers: the analyzer counts the records
// of the file it gets, from 1; the page shows the number in the capture, which a frame keeps.

import { recordTime } from './pcap';

export type WindowLimits = {
  /** Frames that stay when older ones leave. */
  keep: number;
  /** Frames at which older ones leave. */
  trimAt: number;
  /** The same while the analyzer is stopped: nobody can say then which frames teach something. */
  stoppedMax: number;
};
export const DEFAULT_LIMITS: WindowLimits = { keep: 20_000, trimAt: 22_000, stoppedMax: 50_000 };
export const TEACHING_MAX = 300;

/** `time`: seconds since the first frame of the capture. `withheld`: the analyzer crashed on it or near it. */
type Frame = { number: number; record: Uint8Array; time: number; withheld: boolean };

const RECORD_HEADER = 16;

/** The record without its bytes: it keeps its place and its time. */
function emptied(record: Uint8Array): Uint8Array {
  const header = record.slice(0, RECORD_HEADER);
  new DataView(header.buffer).setUint32(8, 0, true);
  return header;
}

function join(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const forAnalyzer = (frame: Frame) => (frame.withheld ? emptied(frame.record) : frame.record);

export class FrameWindow {
  private teachers: Frame[] = [];
  private frames: Frame[] = [];
  private lastClock: number | null = null;
  private lastTime = 0;
  /** Frames that arrived. */
  received = 0;

  constructor(
    private readonly header: Uint8Array,
    private readonly limits: WindowLimits,
  ) {}

  add(records: readonly Uint8Array[]): void {
    for (const record of records) {
      const clock = recordTime(record);
      // A radio that restarted counts from 0 again; time goes on from the frame before.
      if (this.lastClock !== null) this.lastTime += Math.max(0, clock - this.lastClock);
      this.lastClock = clock;
      this.received += 1;
      this.frames.push({ number: this.received, record, time: this.lastTime, withheld: false });
    }
  }

  /** Frames of the list. The teaching frames are not among them. */
  get held(): number {
    return this.frames.length;
  }

  get gone(): number {
    return this.received - this.frames.length;
  }

  get teaching(): number {
    return this.teachers.length;
  }

  /** Frames of the list the analyzer gets without their bytes. */
  get withheld(): number {
    return this.frames.reduce((sum, frame) => sum + (frame.withheld ? 1 : 0), 0);
  }

  isWithheld(captureNumber: number): boolean {
    return this.frames[captureNumber - this.gone - 1]?.withheld ?? false;
  }

  get needsTrim(): boolean {
    return this.frames.length >= this.limits.trimAt;
  }

  /** The analyzer's number of the last frame that would leave now. */
  get leavingUpTo(): number {
    return this.teachers.length + Math.max(0, this.frames.length - this.limits.keep);
  }

  /**
   * Lets the frames up to the analyzer's number `upTo` leave. `origins` are the analyzer's numbers of those among them
   * that others need: they stay, hidden. More frames may have arrived since both were asked for.
   */
  trim(upTo: number, origins: readonly number[]): void {
    const known = this.teachers.length;
    const needed = new Set(origins);
    const leaving = this.frames.slice(0, Math.max(0, upTo - known));
    const taught = leaving.filter((_, i) => needed.has(known + i + 1));
    this.teachers = [...this.teachers, ...taught].slice(-TEACHING_MAX);
    this.frames = this.frames.slice(leaving.length);
  }

  /** For a stopped analyzer: whether frames had to leave. */
  trimStopped(): boolean {
    if (this.frames.length < this.limits.stoppedMax) return false;
    this.frames = this.frames.slice(-this.limits.keep);
    return true;
  }

  /** Takes the bytes of the records after the first `from`, up to `to`, from the analyzer's file. Gives how many. */
  withhold(from: number, to?: number): number {
    const failed = [...this.teachers, ...this.frames].slice(from, to).filter((f) => !f.withheld);
    for (const frame of failed) frame.withheld = true;
    return failed.length;
  }

  /** With only the first `to` records, when given. */
  analyzerFile(to?: number): Uint8Array {
    return join([this.header, this.recordsAfter(0, to)]);
  }

  /** What "Save .pcap" gives: the same frames, all with their bytes. */
  savedFile(): Uint8Array {
    return join([this.header, ...[...this.teachers, ...this.frames].map((f) => f.record)]);
  }

  /** The records after the first `count` of the analyzer's file, up to `to`. */
  recordsAfter(count: number, to?: number): Uint8Array {
    return join([...this.teachers, ...this.frames].slice(count, to).map(forAnalyzer));
  }

  captureNumber(analyzerNumber: number): number {
    const teacher = this.teachers[analyzerNumber - 1];
    return teacher ? teacher.number : this.gone + analyzerNumber - this.teachers.length;
  }

  /** Null when the frame is not in the list: it has left, or it never came. */
  analyzerNumber(captureNumber: number): number | null {
    if (captureNumber <= this.gone || captureNumber > this.received) return null;
    return this.teachers.length + captureNumber - this.gone;
  }

  /** Seconds since the first frame of the capture. */
  timeOf(analyzerNumber: number): number {
    const known = this.teachers.length;
    const frame = this.teachers[analyzerNumber - 1] ?? this.frames[analyzerNumber - known - 1];
    return frame?.time ?? 0;
  }
}
