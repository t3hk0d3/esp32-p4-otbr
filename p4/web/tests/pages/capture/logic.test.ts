import { describe, expect, it } from 'vitest';
import type { DeviceStatus } from '../../../src/api/types';
import {
  activeView,
  captureUrl,
  LENGTHS,
  liveCommand,
  startBlock,
  threadNotice,
} from '../../../src/pages/capture/logic';
import { hrefFor } from '../../../src/shell/nav';
import { STATUS } from '../overview/fixtures';

describe('capture.logic', () => {
  describe('LENGTHS', () => {
    it('are 30 s, 1 min, 10 min and 1 h', () => {
      expect(LENGTHS).toEqual([30, 60, 600, 3600]);
    });
  });

  describe('captureUrl', () => {
    describe('on a channel and a duration', () => {
      it('carries both', () => {
        expect(captureUrl('15', 60)).toBe('/device/sniffer.pcap?channel=15&duration=60');
      });
    });
    describe.each(['', '  '])('on a blank channel %j', (channel) => {
      it('leaves the channel to the board', () => {
        expect(captureUrl(channel, 600)).toBe('/device/sniffer.pcap?duration=600');
      });
    });
    describe.each(['10', '27', 'abc', '15.5'])('on channel %s', (channel) => {
      it('is null', () => {
        expect(captureUrl(channel, 60)).toBeNull();
      });
    });
    describe.each([0, 3601, Number.NaN, 1.5])('on duration %s', (duration) => {
      it('is null', () => {
        expect(captureUrl('', duration)).toBeNull();
      });
    });
  });

  describe('liveCommand', () => {
    it('streams the capture into Wireshark', () => {
      expect(liveCommand('board.lan', '/device/sniffer.pcap?duration=60')).toBe(
        "curl -N 'http://board.lan/device/sniffer.pcap?duration=60' | wireshark -k -i -",
      );
    });
    describe('on the login on', () => {
      it('adds the header with a placeholder for the token', () => {
        expect(liveCommand('board.lan', '/device/sniffer.pcap?duration=60', true)).toBe(
          "curl -N -H 'Authorization: Bearer <token>' 'http://board.lan/device/sniffer.pcap?duration=60' | wireshark -k -i -",
        );
      });
    });
  });

  describe('activeView', () => {
    describe('on 42 of 60 s', () => {
      it('gives the title, time left, figures and progress', () => {
        expect(
          activeView({ channel: 15, frames: 9, drops: 1, elapsed_s: 42, duration_s: 60 }, 0),
        ).toEqual({
          title: 'Capturing on channel 15',
          left: '0:18',
          frames: '9',
          drops: '1',
          pct: 70,
        });
      });
    });
    describe('on seconds since the last answer', () => {
      it('counts the time left down, never below 0:00', () => {
        const sn = { channel: 15, frames: 0, drops: 0, elapsed_s: 42, duration_s: 60 };
        expect(activeView(sn, 5).left).toBe('0:13');
        expect(activeView(sn, 60).left).toBe('0:00');
        expect(activeView(sn, 60).pct).toBe(100);
      });
    });
  });

  describe('startBlock', () => {
    describe('on no status yet', () => {
      it('is null', () => {
        expect(startBlock(null)).toBeNull();
      });
    });
    describe('on a running border router', () => {
      it('is null', () => {
        expect(startBlock(STATUS)).toBeNull();
      });
    });
    describe('on a running capture', () => {
      it('says so', () => {
        expect(startBlock({ ...STATUS, mode: 'SNIFFER' })).toBe('A capture is already running.');
      });
    });
    describe('on another mode', () => {
      it('names it', () => {
        expect(startBlock({ ...STATUS, mode: 'RADIO_FAULT' })).toBe(
          'The border router is not running (RADIO_FAULT).',
        );
      });
    });
  });

  describe('threadNotice', () => {
    describe('on no radio in Thread border router mode', () => {
      it('says capture needs one and links Radios', () => {
        expect(threadNotice({ ...STATUS, otbr_channel: null })).toEqual({
          text: 'Packet capture needs a radio in Thread border router mode.',
          href: hrefFor('radios'),
          label: 'Open Radios',
        });
      });
    });
    describe.each(['NO_RADIO', 'RADIO_FAULT'])('on mode %s', (mode) => {
      it('says the radio is unavailable, with the reason', () => {
        const s: DeviceStatus = { ...STATUS, mode, fault_reason: 'radio unplugged' };
        expect(threadNotice(s)?.text).toBe(
          'No radio in OTBR mode: the radio that runs Thread is unavailable (radio unplugged).',
        );
      });
    });
    describe('on a running border router or no status', () => {
      it('is null', () => {
        expect(threadNotice(STATUS)).toBeNull();
        expect(threadNotice(null)).toBeNull();
      });
    });
  });
});
