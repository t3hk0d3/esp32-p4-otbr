// A board that captures, and the CDN with the packet analyzer, for the Capture page's end-to-end specs. The analyzer is
// the real one, from tests/analyzer/node_modules.

import { readFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
import type { WindowLimits } from '../src/pages/capture/frame_window';
import { routeStatus } from './board';

const DIST = resolve('tests/analyzer/node_modules/@goodtools/wiregasm/dist');
const CAPTURES = resolve('tests/captures');
const PCAP_HEADER = 24;
const RECORD_HEADER = 16;

type CaptureName = 'thread' | 'zigbee' | 'crash';
type CaptureInfo = { keys: string[]; split: number; dataset?: string };
export const CAPTURE_INFO: Record<CaptureName, CaptureInfo> = JSON.parse(
  readFileSync(resolve(CAPTURES, 'captures.json'), 'utf8'),
);

/** The records of a test capture, `seconds` later than they were made; only its second half when asked. */
export function records(name: CaptureName, seconds = 0, half: 'all' | 'second' = 'all'): Buffer {
  const bytes = Buffer.from(readFileSync(resolve(CAPTURES, `${name}.pcap`)).subarray(PCAP_HEADER));
  let second = 0;
  let number = 1;
  for (let at = 0; at < bytes.length; ) {
    if (number === CAPTURE_INFO[name].split) second = at;
    number++;
    bytes.writeUInt32LE(bytes.readUInt32LE(at) + seconds, at);
    at += RECORD_HEADER + bytes.readUInt32LE(at + 8);
  }
  return half === 'all' ? bytes : bytes.subarray(second);
}

/** Answers the three files of the analyzer in place of the CDN, and gives the addresses that were asked for. */
export async function stubCdn(page: Page, how: 'ok' | 'blocked' | 'changed'): Promise<string[]> {
  const asked: string[] = [];
  await page.route('https://cdn.jsdelivr.net/**', async (route) => {
    asked.push(route.request().url());
    if (how === 'blocked') return route.abort();
    const name = route.request().url().split('/').pop() ?? '';
    const body = readFileSync(resolve(DIST, name));
    if (how === 'changed' && name === 'wiregasm.wasm.gz') body[1000] = (body[1000] ?? 0) ^ 1;
    return route.fulfill({
      body,
      headers: { 'access-control-allow-origin': '*' },
      contentType: 'application/octet-stream',
    });
  });
  return asked;
}

export type CaptureServer = {
  feed(records: Buffer): void;
  /** Ends the capture, as when its time is up. */
  end(): void;
  /** Everything sent so far, with the file header. */
  sent(): Buffer;
  /** Captures asked for so far. */
  started(): number;
  active(): boolean;
  /** Resolves when the page has closed the connection of a capture that did not end. */
  closed: Promise<void>;
  close(): void;
};

/** Streams captures from a server of its own: a routed answer cannot stay open. The page's real request goes there. */
export async function captureServer(page: Page): Promise<CaptureServer> {
  let answer: ServerResponse | null = null;
  let sent = Buffer.alloc(0);
  let started = 0;
  let tellClosed = () => {};
  const closed = new Promise<void>((done) => {
    tellClosed = done;
  });
  const send = (bytes: Buffer) => {
    sent = Buffer.concat([sent, bytes]);
    answer?.write(bytes);
  };
  const server = createServer((_, response) => {
    started++;
    answer = response;
    sent = Buffer.alloc(0);
    response.on('close', () => {
      if (answer !== response) return;
      answer = null;
      tellClosed();
    });
    response.writeHead(200, { 'content-type': 'application/vnd.tcpdump.pcap' });
    send(readFileSync(resolve(CAPTURES, 'thread.pcap')).subarray(0, PCAP_HEADER));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  await page.route(
    (url) => url.pathname === '/device/sniffer.pcap',
    (route) => route.continue({ url: `http://127.0.0.1:${port}/device/sniffer.pcap` }),
  );
  return {
    feed: send,
    end() {
      const ending = answer;
      answer = null;
      ending?.end();
    },
    sent: () => sent,
    started: () => started,
    active: () => answer !== null,
    closed,
    close() {
      server.closeAllConnections();
      server.close();
    },
  };
}

/** The rest of the board: its network's key, a status that follows the capture, and the way to stop it. */
export async function stubBoard(page: Page, server: CaptureServer): Promise<void> {
  await routeStatus(page, (status) =>
    server.started() === 0
      ? status
      : {
          ...status,
          mode: server.active() ? 'SNIFFER' : 'BR_RUNNING',
          sniffer: {
            active: server.active(),
            ended_by_fault: false,
            channel: 26,
            frames: 0,
            drops: 0,
            elapsed_s: 1,
            duration_s: 600,
          },
        },
  );
  await page.route(
    (url) => url.pathname === '/node/dataset/active',
    (route) => route.fulfill({ body: CAPTURE_INFO.thread.dataset ?? '' }),
  );
  await page.route(
    (url) => url.pathname === '/device/sniffer',
    (route) => {
      server.end();
      return route.fulfill({ json: { status: 'ok' } });
    },
  );
}

/** A window small enough for a test to fill. */
export async function smallWindow(page: Page, limits: WindowLimits): Promise<void> {
  await page.addInitScript((value) => {
    window.__captureLimits = value;
  }, limits);
}
