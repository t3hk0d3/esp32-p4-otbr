import { describe, expect, it } from 'vitest';
import type { DeviceNetwork, DeviceZigbee } from '../../../src/api/types';
import {
  clientView,
  memoryView,
  networkRows,
  reasonLine,
  sharedChannel,
  stateFacts,
  trafficRows,
  zhaAddress,
  zhaPath,
} from '../../../src/pages/zigbee/logic';
import { RUNNING, STATUS, zb } from './fixtures';

const NNBSP = '\u202f';
const values = (rows: { label: string; value: string }[]) =>
  Object.fromEntries(rows.map((r) => [r.label, r.value]));

describe('zigbee.logic', () => {
  describe('zhaPath', () => {
    it('is ws://<host>/zigbee, with the port and brackets the browser has', () => {
      expect(zhaPath('board.lan')).toBe('ws://board.lan/zigbee');
      expect(zhaPath('[fd00::1]:8080')).toBe('ws://[fd00::1]:8080/zigbee');
    });
  });

  describe('zhaAddress', () => {
    const NOTE = 'No network carries Zigbee. Give one the Zigbee role on the Ethernet page.';
    const net = (roles: [string[], string[]]): DeviceNetwork => ({
      interfaces: [
        { name: 'mgmt', vlan: 10, ipv4: '10.0.10.5', roles: roles[0] as never },
        { name: 'thread_bb', vlan: 20, ipv4: '10.0.20.7', roles: roles[1] as never },
      ],
    });

    describe('one VLAN with Zigbee, opened on it', () => {
      it('is the path on the page host', () => {
        const one = { interfaces: [{ name: 'eth', vlan: 0, ipv4: '192.168.1.7' }] };
        expect(zhaAddress(one, '192.168.1.7:8080')).toEqual({
          path: 'ws://192.168.1.7:8080/zigbee',
          note: null,
        });
      });
    });
    describe('two VLANs, Zigbee on the other one', () => {
      it('is the path on that address with the page port', () => {
        expect(zhaAddress(net([['admin'], ['zigbee']]), '10.0.10.5:8080')).toEqual({
          path: 'ws://10.0.20.7:8080/zigbee',
          note: null,
        });
      });
    });
    describe('no VLAN with Zigbee', () => {
      it('has no path and says which page to use', () => {
        expect(zhaAddress(net([['admin'], ['rcp-proxy']]), '10.0.10.5')).toEqual({
          path: null,
          note: NOTE,
        });
      });
    });
    describe('Zigbee on a VLAN without an IPv4 address', () => {
      it('has no path and no note', () => {
        const n = net([['admin'], ['zigbee']]);
        n.interfaces = (n.interfaces ?? []).map((i) => ({
          ...i,
          ipv4: i.name === 'thread_bb' ? null : i.ipv4,
        }));
        expect(zhaAddress(n, '10.0.10.5')).toEqual({ path: null, note: null });
      });
    });
    describe('no network answer yet', () => {
      it('is the path on the page host', () => {
        expect(zhaAddress(null, 'board.lan').path).toBe('ws://board.lan/zigbee');
        expect(zhaAddress({}, 'board.lan').path).toBe('ws://board.lan/zigbee');
      });
    });
  });

  describe('stateFacts', () => {
    describe('on a running coordinator', () => {
      it('names the radio, the start time and the resets', () => {
        expect(values(stateFacts(RUNNING))).toEqual({
          Radio: 'ESP32-C6 (built-in)',
          'Running since': new Date(1789999000 * 1000).toLocaleString(),
          'Radio resets': '6',
        });
      });
    });

    describe('on no_radio', () => {
      it('still shows the start time', () => {
        expect(values(stateFacts(zb({ state: 'no_radio' })))['Running since']).toContain('2026');
      });
    });

    describe.each(['starting', 'idle', 'incompatible'] as const)('on %s', (state) => {
      it('shows a dash for the start time', () => {
        expect(values(stateFacts(zb({ state })))['Running since']).toBe('-');
      });
    });

    describe('on started 0 and started null', () => {
      it('says "clock not set" and a dash', () => {
        expect(values(stateFacts(zb({ started: 0 })))['Running since']).toBe('clock not set');
        expect(values(stateFacts(zb({ started: null })))['Running since']).toBe('-');
      });
    });

    describe('on a USB radio and on no channel', () => {
      it('names the stick, or a dash', () => {
        expect(values(stateFacts(zb({ channel: 'usb-303a-1001' }))).Radio).toBe(
          'USB radio usb-303a-1001',
        );
        expect(values(stateFacts(zb({ channel: '' }))).Radio).toBe('-');
      });
    });

    describe('on a body without counters', () => {
      it('shows a dash for the resets', () => {
        const z = { ...RUNNING, counters: undefined } as unknown as DeviceZigbee;
        expect(values(stateFacts(z))['Radio resets']).toBe('-');
      });
    });
  });

  describe('reasonLine', () => {
    it.each(['starting', 'no_radio', 'running'] as const)(
      'on %s with a reason shows it',
      (state) => {
        expect(reasonLine(zb({ state, reason: 'radio reinit: firmware push' }))).toBe(
          'Reason: radio reinit: firmware push',
        );
      },
    );

    it.each(['idle', 'incompatible'] as const)(
      'on %s is null (the state line is the reason)',
      (state) => {
        expect(reasonLine(zb({ state, reason: 'radio not present' }))).toBeNull();
      },
    );

    it('without a reason is null', () => {
      expect(reasonLine(zb({ state: 'no_radio', reason: '' }))).toBeNull();
    });
  });

  describe('clientView', () => {
    describe('on a connected client', () => {
      it('shows the chip "connected" and the address, since and frames', () => {
        const v = clientView(RUNNING);
        expect(v.chip).toEqual({ text: 'connected', tone: 'ok' });
        expect(values(v.rows)).toEqual({
          Address: '192.168.1.20',
          'Connected since': new Date(1790000000 * 1000).toLocaleString(),
          'Frames in / out': '7 / 8',
        });
      });
    });

    describe('on no client and a last one', () => {
      it('shows "not connected", the last client and when it left', () => {
        const v = clientView(
          zb({ client: null, last_client: { address: '192.168.1.20', left: 0 } }),
        );
        expect(v.chip).toEqual({ text: 'not connected', tone: 'plain' });
        expect(values(v.rows)).toEqual({ 'Last client': '192.168.1.20', Left: 'clock not set' });
      });
    });

    describe('on neither', () => {
      it('says none since start', () => {
        expect(values(clientView(zb({ client: null })).rows)).toEqual({
          'Last client': 'none since start',
        });
      });
    });
  });

  describe('networkRows', () => {
    describe('on a radio configuration', () => {
      it('shows channel, PAN ID, coordinator, short address and TX power', () => {
        expect(values(networkRows(RUNNING))).toEqual({
          Channel: '15',
          'PAN ID': '0x28f4',
          Coordinator: 'd8:85:ac:ff:fe:f9:cb:4c',
          'Short address': '0x0000',
          'TX power': '8 dBm',
        });
      });
    });

    describe('on radio null', () => {
      it('shows dashes', () => {
        expect(Object.values(values(networkRows(zb({ radio: null }))))).toEqual([
          '-',
          '-',
          '-',
          '-',
          '-',
        ]);
      });
    });
  });

  describe('trafficRows', () => {
    it('shows the seven counters grouped', () => {
      expect(values(trafficRows(RUNNING))).toEqual({
        Received: `48${NNBSP}913`,
        Dropped: '1',
        Sent: '9',
        'Not acknowledged': '2',
        'Channel busy': '3',
        Failed: '4',
        'Energy scans': '5',
      });
    });

    it('shows dashes for a body without counters', () => {
      const z = { ...RUNNING, counters: undefined } as unknown as DeviceZigbee;
      expect(new Set(Object.values(values(trafficRows(z))))).toEqual(new Set(['-']));
    });
  });

  describe('memoryView', () => {
    it('shows the heap in use and its peak', () => {
      expect(memoryView(RUNNING)).toEqual({
        current: '184 KB',
        line: 'in use by the coordinator, peak 231 KB',
      });
    });

    it('shows a dash for a body without heap', () => {
      const z = { ...RUNNING, heap: undefined } as unknown as DeviceZigbee;
      expect(memoryView(z)).toEqual({ current: '-', line: '' });
    });
  });

  describe('sharedChannel', () => {
    const on = (channel: number | null) => ({
      ...STATUS,
      thread: STATUS.thread && { ...STATUS.thread, channel },
    });

    it('is the channel when Thread and Zigbee use the same one', () => {
      expect(sharedChannel(on(15), RUNNING)).toBe(15);
    });

    it('is null when they differ', () => {
      expect(sharedChannel(on(20), RUNNING)).toBeNull();
    });

    it("is null while Thread's channel is unknown", () => {
      expect(sharedChannel(on(null), RUNNING)).toBeNull();
      expect(sharedChannel(on(0), RUNNING)).toBeNull();
      expect(sharedChannel({ ...STATUS, thread: null }, RUNNING)).toBeNull();
    });

    it('is null while Zigbee has no radio configuration or no answer', () => {
      expect(sharedChannel(on(15), zb({ radio: null }))).toBeNull();
      expect(sharedChannel(on(15), null)).toBeNull();
      expect(sharedChannel(null, RUNNING)).toBeNull();
    });
  });
});
