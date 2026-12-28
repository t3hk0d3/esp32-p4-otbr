// The board's capture format: a 24-byte file header, then records of a 16-byte header and the frame.

const FILE_HEADER = 24;
const RECORD_HEADER = 16;
/** No frame is this long: a record that claims more means that the stream is broken. */
const MAX_LENGTH = 65_535;

const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** Cuts a capture that arrives in pieces into whole records. */
export class PcapReader {
  /** The file header, once it is there. */
  header: Uint8Array | null = null;
  private rest = new Uint8Array();

  /**
   * The records that are complete now, each with its header. Throws at a record that cannot be right; when there are
   * records before it, it gives those first and throws at the next call.
   */
  push(bytes: Uint8Array): Uint8Array[] {
    const data = new Uint8Array(this.rest.length + bytes.length);
    data.set(this.rest);
    data.set(bytes, this.rest.length);
    let at = 0;
    if (!this.header) {
      if (data.length < FILE_HEADER) {
        this.rest = data;
        return [];
      }
      this.header = data.slice(0, FILE_HEADER);
      at = FILE_HEADER;
    }
    const records: Uint8Array[] = [];
    while (at + RECORD_HEADER <= data.length) {
      const length = view(data).getUint32(at + 8, true);
      if (length > MAX_LENGTH) {
        if (records.length === 0) throw new Error(`a record of ${length} bytes`);
        break;
      }
      const end = at + RECORD_HEADER + length;
      if (end > data.length) break;
      records.push(data.slice(at, end));
      at = end;
    }
    this.rest = data.slice(at);
    return records;
  }
}

/** When the radio heard this record: seconds of its own clock. */
export function recordTime(record: Uint8Array): number {
  const v = view(record);
  return v.getUint32(0, true) + v.getUint32(4, true) / 1_000_000;
}
