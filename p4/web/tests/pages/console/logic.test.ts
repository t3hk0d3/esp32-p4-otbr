import { describe, expect, it } from 'vitest';
import {
  atEnd,
  backoff,
  CHIPS,
  historyStep,
  MAX_LINES,
  normalise,
  noticeState,
  ownSession,
  PILLS,
  riskyReason,
  rowKind,
  SETTLE_MS,
  splitOutput,
} from '../../../src/pages/console/logic';

describe('console.logic', () => {
  describe('normalise', () => {
    it.each(['ot state', 'state\n', '  state \r\n'])('gives "state" for %j', (line) => {
      expect(normalise(line)).toBe('state');
    });

    it.each(['', '   ', 'ot '])('gives null for %j', (line) => {
      expect(normalise(line)).toBeNull();
    });

    it('drops only one leading "ot" word', () => {
      expect(normalise('ot ot state')).toBe('ot state');
      expect(normalise('otherwise')).toBe('otherwise');
    });
  });

  describe('riskyReason', () => {
    const NET = 'ha-thread-bbc1';

    it.each([
      [
        'factoryreset',
        'Erases the Thread network settings on this board and restarts OpenThread. The board leaves ha-thread-bbc1 until it is joined again.',
      ],
      ['reset', 'Restarts the OpenThread stack. The board leaves the mesh for a few seconds.'],
      [
        'thread stop',
        'Stops Thread on this board. It stops being a border router for ha-thread-bbc1 until Thread is started again.',
      ],
      [
        'ifconfig down',
        'Takes the Thread interface down. The board leaves the mesh until it is brought up again.',
      ],
      [
        'dataset commit active',
        'Changes the network settings. A wrong dataset moves the board to another network.',
      ],
      [
        'dataset init new',
        'Changes the network settings. A wrong dataset moves the board to another network.',
      ],
    ])('explains %s', (cmd, reason) => {
      expect(riskyReason(cmd, NET)).toBe(reason);
    });

    it('says "the Thread network" without a name', () => {
      expect(riskyReason('thread stop', null)).toContain('the Thread network');
    });

    it.each([
      'dataset',
      'dataset active',
      'dataset active -x',
      'dataset pending',
      'dataset pending -x',
      'state',
      'thread start',
      'ifconfig',
    ])('%s is not risky', (cmd) => {
      expect(riskyReason(cmd, NET)).toBeNull();
    });

    it('sees through the "ot" prefix', () => {
      expect(riskyReason('ot factoryreset', NET)).not.toBeNull();
    });
  });

  describe('noticeState', () => {
    it.each([
      ['# Connected to esp-otbr (OpenThread x, router 0x7800)', 'connected'],
      ['# Thread is not running (mode SNIFFER)', 'not-running'],
      ['# Closed: a new console session opened from 192.168.1.20', 'taken-over'],
      ['# Closed: the console was turned off', 'off'],
      ['# Busy: "ping fd00::1" is still running', 'busy'],
      ['# Line too long (max 383 bytes)', 'too-long'],
      ['router', null],
      ['# Output dropped (120 bytes)', null],
    ])('for %j', (text, state) => {
      expect(noticeState(text)).toBe(state);
    });
  });

  describe('backoff', () => {
    it('is 1, 2, then 5 seconds', () => {
      expect([1, 2, 3, 4, 10].map(backoff)).toEqual([1000, 2000, 5000, 5000, 5000]);
    });
  });

  describe('historyStep', () => {
    it('up stops at the oldest', () => {
      const h = ['a', 'b'];
      const one = historyStep(h, -1, 'up');
      const two = historyStep(h, one.pos, 'up');
      const three = historyStep(h, two.pos, 'up');
      expect([one.value, two.value, three.value]).toEqual(['b', 'a', 'a']);
    });

    it('down past the newest returns to an empty input', () => {
      const h = ['a', 'b'];
      expect(historyStep(h, 0, 'down')).toEqual({ pos: 1, value: 'b' });
      expect(historyStep(h, 1, 'down')).toEqual({ pos: -1, value: '' });
      expect(historyStep(h, -1, 'down')).toEqual({ pos: -1, value: '' });
    });

    it('up on an empty history stays empty', () => {
      expect(historyStep([], -1, 'up')).toEqual({ pos: -1, value: '' });
    });
  });

  describe('splitOutput', () => {
    describe('On a frame ending mid-line', () => {
      it('keeps the piece as partial and gives the complete lines', () => {
        expect(splitOutput('', 'router\r\nDo')).toEqual({ lines: ['router'], partial: 'Do' });
      });
    });

    describe('On the next frame', () => {
      it('joins the partial with it', () => {
        expect(splitOutput('Do', 'ne\r\n')).toEqual({ lines: ['Done'], partial: '' });
      });
    });

    describe('On "\\r\\n"', () => {
      it('drops the "\\r"', () => {
        expect(splitOutput('', 'a\r\nb\r\n')).toEqual({ lines: ['a', 'b'], partial: '' });
      });
    });

    describe('On an empty line', () => {
      it('keeps it', () => {
        expect(splitOutput('', 'a\n\nb\n')).toEqual({ lines: ['a', '', 'b'], partial: '' });
      });
    });
  });

  describe('rowKind', () => {
    it.each([
      ['Done', 'done'],
      ['Error 7: InvalidArgs', 'err'],
      ['router', 'line'],
      ['Done already', 'line'],
      ['An Error 7: x', 'line'],
    ])('%j is %s', (line, kind) => {
      expect(rowKind(line)).toBe(kind);
    });
  });

  describe('ownSession', () => {
    it('a session as old as our socket is ours', () => {
      expect(ownSession(21, 20)).toBe(true);
      expect(ownSession(18, 20)).toBe(true);
    });

    it("one more than 2 s younger is someone else's", () => {
      expect(ownSession(3, 20)).toBe(false);
      expect(ownSession(17, 20)).toBe(false);
    });

    it("with no socket ever opened, every session is someone else's", () => {
      expect(ownSession(1000, Number.POSITIVE_INFINITY)).toBe(false);
    });
  });

  describe('constants', () => {
    it('are the old ones', () => {
      expect(MAX_LINES).toBe(2000);
      expect(SETTLE_MS).toBe(1500);
      expect(CHIPS).toEqual([
        'state',
        'netdata show',
        'router table',
        'child table',
        'leaderdata',
        'srp server host',
      ]);
      expect(Object.fromEntries(Object.entries(PILLS).map(([k, v]) => [k, v.text]))).toEqual({
        connected: 'Connected',
        connecting: 'Connecting',
        reconnecting: 'Reconnecting',
        'not-running': 'Thread not running',
        'taken-over': 'Taken over',
        off: 'Off',
        'in-use': 'In use',
        disconnected: 'Disconnected',
      });
    });
  });

  describe('atEnd', () => {
    it('is true at the end and within a line of it', () => {
      expect(atEnd({ scrollTop: 800, clientHeight: 200, scrollHeight: 1000 })).toBe(true);
      expect(atEnd({ scrollTop: 780, clientHeight: 200, scrollHeight: 1000 })).toBe(true);
    });

    it('is false when scrolled up', () => {
      expect(atEnd({ scrollTop: 100, clientHeight: 200, scrollHeight: 1000 })).toBe(false);
    });

    it('is true for a box that does not scroll', () => {
      expect(atEnd({ scrollTop: 0, clientHeight: 0, scrollHeight: 0 })).toBe(true);
    });
  });
});
