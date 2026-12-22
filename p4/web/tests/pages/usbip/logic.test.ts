import { describe, expect, it } from 'vitest';
import {
  deviceFacts,
  exposureText,
  hostOnly,
  rebootText,
  sinceText,
  startFailed,
  statFigures,
  switchText,
  view,
} from '../../../src/pages/usbip/logic';
import {
  ATTACHED,
  BLOCKED,
  CP2102,
  EXPORTABLE,
  NO_DEVICE,
  NOW_S,
  OFF,
  PENDING_OFF,
  PENDING_ON,
  START_FAILED,
  UNSUPPORTED,
} from './fixtures';

const NNBSP = ' ';
const ALL = { device: true, client: true, stats: true, attach: true };
const NONE = { device: false, client: false, stats: false, attach: false };

describe('usbip.logic', () => {
  describe('view', () => {
    describe.each([
      ['off', OFF, 'Off', 'plain', NONE],
      ['blocked', BLOCKED, 'Not running', 'bad', NONE],
      ['a failed start', START_FAILED, 'Not running', 'bad', NONE],
      ['turned on but not rebooted', PENDING_ON, 'Reboot pending', 'warn', NONE],
      ['no device', NO_DEVICE, 'No device', 'warn', ALL],
      ['an unsupported device', UNSUPPORTED, 'Cannot export', 'bad', ALL],
      ['an exportable device', EXPORTABLE, 'Ready to attach', 'ok', ALL],
      ['an attached device', ATTACHED, 'Attached', 'ok', ALL],
    ] as const)('on %s', (_name, status, text, tone, show) => {
      it('gives the chip and which cards show', () => {
        const v = view(status, 'board.lan');
        expect(v.chip).toEqual({ text, tone });
        expect(v.show).toEqual(show);
      });
    });

    describe('on no status yet', () => {
      it('gives a "-" chip', () => {
        expect(view(null, 'board.lan').chip).toEqual({ text: '-', tone: 'plain' });
      });
    });

    describe("on the board's address", () => {
      it('the commands carry it and the default bus id', () => {
        const v = view(OFF, 'board.lan');
        for (const lines of [v.commands.linux, v.commands.windows]) {
          expect(lines).toContain('usbip list -r board.lan');
          expect(lines.some((l) => l.endsWith('usbip attach -r board.lan -b 1-1'))).toBe(true);
        }
      });
    });

    describe('on a page address with a port', () => {
      it('leaves the port out', () => {
        expect(view(OFF, '192.168.10.5:8080').commands.linux).toContain(
          'usbip list -r 192.168.10.5',
        );
        expect(view(OFF, '[fd00::1]:80').commands.linux).toContain('usbip list -r fd00::1');
      });
    });

    describe('on the two systems', () => {
      it('Linux loads the driver and Windows points to usbip-win2', () => {
        const v = view(OFF, 'board.lan');
        expect(v.commands.linux).toContain('sudo modprobe vhci-hcd');
        expect(v.commands.windows.join('\n')).toContain('usbip-win2');
      });
    });
  });

  describe('startFailed', () => {
    it('is true for enabled, off, no reboot pending and a reason', () => {
      expect(startFailed(START_FAILED)).toBe(true);
      expect(startFailed(BLOCKED)).toBe(false);
      expect(startFailed(PENDING_ON)).toBe(false);
      expect(startFailed(null)).toBe(false);
    });
  });

  describe('hostOnly', () => {
    it.each([
      ['board.lan:80', 'board.lan'],
      ['[fd00::1]:80', 'fd00::1'],
      ['fd00::1', 'fd00::1'],
      ['', ''],
    ])('%s gives %s', (input, out) => {
      expect(hostOnly(input)).toBe(out);
    });
  });

  describe('sinceText', () => {
    describe('on an epoch second', () => {
      it('is the time since then', () => {
        expect(sinceText(NOW_S - 1000, NOW_S * 1000)).toBe('16 min');
      });
    });
    describe('on 0 (the clock unset)', () => {
      it('is "unknown"', () => {
        expect(sinceText(0, NOW_S * 1000)).toBe('unknown');
      });
    });
  });

  describe('switchText', () => {
    it.each([
      [PENDING_OFF, 'Turns off at the next reboot. Until then the port stays exported.'],
      [OFF, 'Off. The USB port belongs to the Radios page.'],
      [
        EXPORTABLE,
        'On. Whatever you plug into the USB-A port is offered on TCP 3240. Radios on the USB port are not used meanwhile.',
      ],
      [BLOCKED, 'On, but not running: see below.'],
    ])('gives today’s text', (status, text) => {
      expect(switchText(status)).toBe(text);
    });
  });

  describe('rebootText', () => {
    it('names what turning on and off does', () => {
      expect(rebootText(true)).toContain('afterwards the USB port is shared over the network');
      expect(rebootText(false)).toContain('a computer that has the device attached loses it');
      expect(rebootText(true)).toContain('Save and Reboot restarts the board (about 30 s)');
    });
  });

  describe('deviceFacts', () => {
    it('lists ids, serial, speed, bus id and interfaces', () => {
      expect(deviceFacts(CP2102)).toEqual([
        ['IDs', '10c4:ea60'],
        ['Serial', 'abc123'],
        ['Speed', 'full (12 Mbit/s)'],
        ['Bus id', '1-1'],
        ['Interfaces', '1 interface · 2 endpoints'],
      ]);
    });
    it('leaves out an empty serial and keeps an unknown speed word', () => {
      const facts = deviceFacts({ ...CP2102, serial: '', speed: 'unknown' });
      expect(facts.map((f) => f[0])).not.toContain('Serial');
      expect(facts).toContainEqual(['Speed', 'unknown']);
    });
  });

  describe('exposureText', () => {
    const OPEN = 'No password and no encryption: anyone on ';
    const TAKE = ' can take the device and do anything with it, including flashing it.';
    describe('on networks that carry USB/IP', () => {
      it.each([
        ['single', 'the Ethernet network'],
        ['mgmt', 'the management network'],
        ['thread_bb', 'the Thread backbone network'],
        ['both', 'either network'],
      ])('%s: anyone on %s can take the device', (iface, words) => {
        expect(exposureText({ ...OFF, interface: iface })).toBe(`${OPEN}${words}${TAKE}`);
      });
    });
    describe('on no network carrying USB/IP', () => {
      it('says the server cannot be reached from any network', () => {
        expect(exposureText({ ...OFF, interface: 'none' })).toBe(
          'No network carries USB/IP: the server cannot be reached from any network. Give a network the USB/IP role on the Ethernet page.',
        );
      });
    });
    describe('on an unknown value or no status', () => {
      it('names the management network', () => {
        const mgmt = `${OPEN}the management network${TAKE}`;
        expect(exposureText({ ...OFF, interface: 'x' })).toBe(mgmt);
        expect(exposureText(null)).toBe(mgmt);
      });
    });
  });

  describe('statFigures', () => {
    it('gives the four figures in the Task 1 formats', () => {
      expect(statFigures(EXPORTABLE)).toEqual([
        { label: 'Sessions', value: '3', sub: '1 refused' },
        { label: 'Transfers', value: `11${NNBSP}950`, sub: '2 errors · 48 cancelled' },
        { label: 'From device', value: '1 MB', sub: 'to device 64 KB' },
        {
          label: 'Buffers in use',
          value: '4 KB',
          sub: 'peak 16 KB of 408 KB (reads 256 KB) · queue peak 2 KB',
        },
      ]);
    });
  });
});
