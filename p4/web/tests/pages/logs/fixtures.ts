import type { DeviceLogging } from '../../../src/api/types';

export function settings(): DeviceLogging {
  return {
    max_level: 'verbose',
    channels: {
      uart: { level: 'info' },
      jtag: { level: 'off', host: false },
      syslog: { level: 'warning', target: '192.168.1.10', state: 'sending' },
    },
    components: { '*': 'info', ziggurat: 'debug' },
    known_tags: ['radio_mux', 'zigbee', 'ziggurat', 'OPENTHREAD'],
    viewers: 0,
    counters: {
      uart: { sent: 0, dropped: 0 },
      jtag: { sent: 0, dropped: 0 },
      syslog: { sent: 0, dropped: 0 },
      live: { sent: 0, dropped: 0 },
    },
  };
}

/** A WebSocket stand-in: open(), recv(), drop(code); records what was sent and how it was closed. */
export class FakeSocket {
  static all: FakeSocket[] = [];
  url: string;
  sent: string[] = [];
  closedWith: number | null = null;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  constructor(url: string) {
    this.url = url;
    FakeSocket.all.push(this);
  }
  send(data: string) {
    this.sent.push(data);
  }
  close(code?: number) {
    this.closedWith = code ?? 1005;
  }
  open() {
    this.onopen?.(new Event('open'));
  }
  recv(data: string) {
    this.onmessage?.({ data } as MessageEvent);
  }
  drop(code: number) {
    this.onclose?.({ code } as CloseEvent);
  }
}
