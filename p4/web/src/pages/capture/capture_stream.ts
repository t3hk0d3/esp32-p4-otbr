// A running capture as it comes from the board. The board captures as long as the request is open.

import { type ApiResult, requestStream } from '../../api/client';
import { PcapReader } from './pcap';

/** The board switches the radio over before it answers. */
const START_TIMEOUT_MS = 10_000;

/**
 * Starts a capture; aborting the signal closes it. `start` gets the file header once, before any frame. `end` says
 * whether the board ended it or the connection broke; it is not called after an abort.
 */
export async function openCapture(
  url: string,
  on: {
    start(header: Uint8Array): void;
    frames(records: Uint8Array[]): void;
    end(how: 'ended' | 'lost'): void;
  },
  signal: AbortSignal,
): Promise<{ ok: true } | Extract<ApiResult<never>, { ok: false }>> {
  // Its own abort closes the request after a broken stream.
  const abort = new AbortController();
  signal.addEventListener('abort', () => abort.abort(), { once: true });
  const answer = await requestStream(url, { timeoutMs: START_TIMEOUT_MS, signal: abort.signal });
  if (!answer.ok) return answer;

  const pcap = new PcapReader();
  let started = false;
  /** Reports everything these bytes complete. */
  function take(bytes: Uint8Array): void {
    let records = pcap.push(bytes);
    if (!started && pcap.header) {
      started = true;
      on.start(pcap.header);
    }
    while (records.length > 0) {
      on.frames(records);
      // Throws when a record that cannot be right comes next.
      records = pcap.push(new Uint8Array());
    }
  }

  async function read(body: ReadableStream<Uint8Array>): Promise<'ended' | 'lost'> {
    const reader = body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (abort.signal.aborted || done) return 'ended';
        take(value);
      }
    } catch {
      return 'lost';
    }
  }

  void read(answer.data).then((how) => {
    if (abort.signal.aborted) return;
    abort.abort();
    on.end(how);
  });
  return { ok: true };
}
