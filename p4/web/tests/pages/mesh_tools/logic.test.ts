import { describe, expect, it } from 'vitest';
import {
  checkPskd,
  commissionerChip,
  pingDroppedText,
  pingRequest,
  pingView,
} from '../../../src/pages/mesh_tools/logic';

describe('mesh_tools.logic', () => {
  describe('checkPskd', () => {
    it.each(['', '   '])('asks for the code for %j', (text) => {
      expect(checkPskd(text)).toBe('Enter the PSKd printed on the device (or its QR code).');
    });

    it.each(['J01NM', 'A'.repeat(33)])('wants 6 to 32 characters for %j', (text) => {
      expect(checkPskd(text)).toBe('The PSKd has 6 to 32 characters.');
    });

    it.each(['J01NME!', 'ABCDEI', 'ABCDEO', 'ABCDEQ', 'ABCDEZ', 'J01 NME'])(
      'refuses %j for its characters',
      (text) => {
        expect(checkPskd(text)).toBe(
          'The PSKd uses only digits and capital letters, without I, O, Q and Z.',
        );
      },
    );

    it.each(['J01NME', 'ABCDEFGHJKLMNPRSTUVWXY0123456789', ' J01NME ', 'j01nme'])(
      'accepts %j',
      (text) => {
        expect(checkPskd(text)).toBeNull();
      },
    );
  });

  describe('commissionerChip', () => {
    it.each([
      ['disabled', 'Off', 'plain'],
      ['petitioning', 'Starting', 'warn'],
      ['active', 'On', 'ok'],
      [null, 'Unknown', 'plain'],
    ] as const)('for %s', (state, text, tone) => {
      expect(commissionerChip(state)).toEqual({ text, tone });
    });
  });

  describe('pingRequest', () => {
    it('builds the body with the defaults and the timeout', () => {
      expect(pingRequest(' fd11:22::1 ', '', '')).toEqual({
        ok: true,
        body: { address: 'fd11:22::1', count: 4, size: 32 },
        timeoutMs: 10000,
      });
    });

    it.each([
      ['0', 4],
      ['abc', 4],
      ['-3', 1],
      ['99', 10],
      ['3.7', 3],
      ['7', 7],
    ])('count %j becomes %i', (text, count) => {
      const r = pingRequest('fd11:22::1', text, '32');
      expect(r.ok && r.body.count).toBe(count);
      expect(r.ok && r.timeoutMs).toBe(count * 1000 + 6000);
    });

    it.each([
      ['', 32],
      ['0', 32],
      ['2', 4],
      ['9999', 512],
      ['64', 64],
    ])('size %j becomes %i', (text, size) => {
      const r = pingRequest('fd11:22::1', '4', text);
      expect(r.ok && r.body.size).toBe(size);
    });

    it('asks for an address', () => {
      expect(pingRequest('  ', '4', '32')).toEqual({
        ok: false,
        problem: 'Enter an IPv6 address.',
      });
    });

    it('refuses what is no IPv6 address', () => {
      expect(pingRequest('192.168.1.1', '4', '32')).toEqual({
        ok: false,
        problem: 'Not an IPv6 address, e.g. fd11:22::1 or fe80::1.',
      });
    });
  });

  describe('pingView', () => {
    const reply = (seq: number) => ({ from: 'fd11:22::1', seq, size: 32, rtt: 12, hlim: 64 });

    it('shows the reply lines and the summary', () => {
      const v = pingView({
        replies: [reply(1), reply(2)],
        statistics: {
          sent: 2,
          received: 2,
          loss_percent: 0,
          rtt_min: 10,
          rtt_avg: 12,
          rtt_max: 15,
        },
      });
      expect(v.lines).toEqual([
        '32 bytes from fd11:22::1: seq=1 hlim=64 time=12ms',
        '32 bytes from fd11:22::1: seq=2 hlim=64 time=12ms',
      ]);
      expect(v.summary).toEqual({
        packets: '2 sent, 2 received',
        loss: '0.0%',
        lossTone: 'ok',
        rtt: '10 / 12 / 15 ms',
      });
    });

    it('says so when no reply came', () => {
      const v = pingView({ replies: [], statistics: { sent: 4, received: 0, loss_percent: 100 } });
      expect(v.lines).toEqual(['No replies received (100% loss)']);
      expect(v.summary).toEqual({
        packets: '4 sent, 0 received',
        loss: '100.0%',
        lossTone: 'bad',
        rtt: null,
      });
    });

    it('warns on partial loss', () => {
      const v = pingView({
        replies: [reply(1)],
        statistics: { sent: 4, received: 1, loss_percent: 75, rtt_min: 9, rtt_avg: 9, rtt_max: 9 },
      });
      expect(v.summary.lossTone).toBe('warn');
      expect(v.summary.loss).toBe('75.0%');
    });

    it('is bad, not ok, when nothing was sent', () => {
      const v = pingView({ replies: [], statistics: { sent: 0, received: 0, loss_percent: 0 } });
      expect(v.summary.lossTone).toBe('bad');
    });

    it('survives a result without replies or statistics', () => {
      const v = pingView({} as never);
      expect(v.lines).toEqual(['No replies received (100% loss)']);
      expect(v.summary).toEqual({
        packets: '0 sent, 0 received',
        loss: '?%',
        lossTone: 'bad',
        rtt: null,
      });
    });
  });

  describe('pingDroppedText', () => {
    it('says what a dropped ping can mean', () => {
      expect(pingDroppedText).toBe(
        'The board gave no answer. The address may not be one it can ping, or another ping is running (the Topology page pings too).',
      );
    });
  });
});
