import { describe, expect, it } from 'vitest';
import {
  COMPONENTS_MAX,
  channelStatus,
  classify,
  componentLevels,
  DEFAULT_PORT,
  FILTER_MS,
  FLUSH_MS,
  levelName,
  levelsUpTo,
  MAX_LINES,
  MAX_VIEWERS,
  matches,
  putError,
  RESOLVE_POLL_MS,
  RESOLVE_POLLS,
  summaryChannels,
  summaryComponents,
  TAG_MAX,
  tagValid,
  targetParse,
  targetValid,
  withComponent,
  withoutComponent,
} from '../../../src/pages/logs/logic';
import { settings } from './fixtures';

const lines = () =>
  ['I (1) zigbee: up', 'W (2) radio_mux: slow', '# dropped 3 lines'].map((f) => classify(f));

describe('logs.logic', () => {
  describe('constants', () => {
    it('match the old page and the board', () => {
      expect([MAX_LINES, FLUSH_MS, FILTER_MS, TAG_MAX, DEFAULT_PORT]).toEqual([
        5000, 50, 150, 23, 514,
      ]);
      expect([RESOLVE_POLL_MS, RESOLVE_POLLS, MAX_VIEWERS, COMPONENTS_MAX]).toEqual([
        2000, 10, 2, 32,
      ]);
    });
  });

  describe('levelName', () => {
    it('names a level and keeps an unknown one', () => {
      expect(levelName('warning')).toBe('Warning');
      expect(levelName('loud')).toBe('loud');
    });
  });

  describe('levelsUpTo', () => {
    it.each([
      ['info', ['off', 'error', 'warning', 'info']],
      ['verbose', ['off', 'error', 'warning', 'info', 'debug', 'verbose']],
      [null, ['off', 'error', 'warning', 'info', 'debug', 'verbose']],
    ])("stops at the board's max level %s", (max, out) => {
      expect(levelsUpTo(max)).toEqual(out);
    });
  });

  describe('componentLevels', () => {
    it.each([
      ['*', 'verbose', ['off', 'error', 'warning', 'info', 'debug']],
      ['*', 'info', ['off', 'error', 'warning', 'info']],
      ['ziggurat', 'verbose', ['off', 'error', 'warning', 'info', 'debug', 'verbose']],
    ])('%s at max %s', (tag, max, out) => {
      expect(componentLevels(tag, max)).toEqual(out);
    });
  });

  describe('targetParse and targetValid', () => {
    it('reads host and port, 514 by default', () => {
      expect(targetParse('logs.lan')).toEqual({ host: 'logs.lan', port: 514 });
      expect(targetParse('[fd00::1]:1514')).toEqual({ host: 'fd00::1', port: 1514 });
    });
    it.each(['192.168.1.10', '192.168.1.10:1514', '[fd00::1]', '[fd00::1]:1514', 'logs.lan:514'])(
      'accepts %s',
      (t) => {
        expect(targetValid(t)).toBe(true);
      },
    );
    it.each([
      '',
      ':514',
      'host:0',
      'host:65536',
      'host:x',
      '[fd00::1',
      'fd00::1:514',
      '[fd00::1]x',
      'a b',
    ])('refuses %j', (t) => {
      expect(targetValid(t)).toBe(false);
    });
  });

  describe('summaryChannels', () => {
    it('names the levels and the syslog target', () => {
      expect(summaryChannels(settings().channels)).toBe(
        'UART Info · USB-JTAG Off · Syslog Warning → 192.168.1.10:514',
      );
    });
    it('keeps a given port and brackets IPv6', () => {
      const c = settings().channels;
      expect(summaryChannels({ ...c, syslog: { ...c.syslog, target: 'logs.lan:1514' } })).toMatch(
        /→ logs\.lan:1514$/,
      );
      expect(summaryChannels({ ...c, syslog: { ...c.syslog, target: '[fd00::1]' } })).toMatch(
        /→ \[fd00::1\]:514$/,
      );
    });
    it('has no arrow when syslog is off or has no target', () => {
      const c = settings().channels;
      expect(summaryChannels({ ...c, syslog: { ...c.syslog, level: 'off' } })).toBe(
        'UART Info · USB-JTAG Off · Syslog Off',
      );
      expect(summaryChannels({ ...c, syslog: { ...c.syslog, target: '' } })).toBe(
        'UART Info · USB-JTAG Off · Syslog Warning',
      );
    });
  });

  describe('summaryComponents', () => {
    it('lists the default, then the overrides', () => {
      expect(summaryComponents({ '*': 'info', ziggurat: 'debug' })).toBe(
        'everything else Info · ziggurat Debug',
      );
      expect(summaryComponents({ '*': 'warning' })).toBe('everything else Warning');
    });
  });

  describe('withComponent and withoutComponent', () => {
    it('add, replace and remove overrides as copies, keeping the default', () => {
      const c = { '*': 'info', a: 'debug' };
      expect(withComponent(c, 'a', 'error')).toEqual({ '*': 'info', a: 'error' });
      expect(withComponent(c, 'b', 'verbose')).toEqual({ '*': 'info', a: 'debug', b: 'verbose' });
      expect(withoutComponent(c, 'a')).toEqual({ '*': 'info' });
      expect(c).toEqual({ '*': 'info', a: 'debug' });
    });
  });

  describe('tagValid', () => {
    it.each([
      ['ziggurat', true],
      ['a'.repeat(23), true],
      ['a'.repeat(24), false],
      ['', false],
      ['*', false],
      ['has space', false],
      ['esp.emac', true],
      ['say"hi', false],
      ["it's", false],
      ['back\\slash', false],
      ['café', false],
      ['tab\there', false],
    ])('%j is %s', (tag, ok) => {
      expect(tagValid(tag)).toBe(ok);
    });
  });

  describe('classify', () => {
    it.each([
      ['E', 'error'],
      ['W', 'warning'],
      ['I', 'info'],
      ['D', 'debug'],
      ['V', 'verbose'],
    ])('gives a %s line its level and tag', (letter, level) => {
      const l = classify(`${letter} (813120) zigbee: request timeout`);
      expect(l).toMatchObject({ notice: false, level, tag: 'zigbee', body: 'request timeout' });
      expect(l.text).toBe(`${letter} (813120) zigbee: request timeout`);
      expect(l.head).toBe(`${letter} (813120) `);
    });
    it('gives a "# " frame the notice kind', () => {
      expect(classify('# dropped 12 lines')).toMatchObject({
        notice: true,
        text: '# dropped 12 lines',
      });
    });
    it('keeps the colons of the body', () => {
      expect(classify('I (5) OPENTHREAD: [I] Mle: Send Advertisement').tag).toBe('OPENTHREAD');
    });
    it('makes anything else a plain line', () => {
      expect(classify('something else')).toMatchObject({
        notice: false,
        level: null,
        text: 'something else',
      });
    });
  });

  describe('matches', () => {
    it('is a case-insensitive substring match on lowered needles', () => {
      expect(
        lines()
          .filter((l) => matches(l, 'zig'))
          .map((l) => l.text),
      ).toEqual(['I (1) zigbee: up', '# dropped 3 lines']);
    });
    it('keeps every line for an empty needle and notices for any', () => {
      expect(lines().filter((l) => matches(l, ''))).toHaveLength(3);
      expect(
        lines()
          .filter((l) => matches(l, 'zzz'))
          .map((l) => l.notice),
      ).toEqual([true]);
    });
  });

  describe('channelStatus', () => {
    it.each([
      ['off', 'off', 'plain'],
      ['resolving', 'resolving', 'warn'],
      ['sending', 'sending', 'ok'],
      ['unresolved', 'unresolved', 'warn'],
      ['no_socket', 'no socket', 'warn'],
      ['strange', 'off', 'plain'],
    ])('syslog %s', (state, text, tone) => {
      const r = settings();
      r.channels.syslog.state = state;
      expect(channelStatus('syslog', r)).toEqual({ text, tone });
    });
    it('UART is active unless off; JTAG says whether a host reads it', () => {
      const r = settings();
      expect(channelStatus('uart', r)).toEqual({ text: 'active', tone: 'ok' });
      expect(channelStatus('jtag', r)).toEqual({ text: 'no host', tone: 'plain' });
      r.channels.jtag.host = true;
      expect(channelStatus('jtag', r)).toEqual({ text: 'host', tone: 'ok' });
    });
    it('adds the dropped lines', () => {
      const r = settings();
      r.channels.jtag.host = true;
      r.counters.jtag.dropped = 12;
      expect(channelStatus('jtag', r)).toEqual({ text: 'host · 12 dropped', tone: 'ok' });
    });
  });

  describe('putError', () => {
    const fail = (status: number, error: string, detail: string | null) => ({
      ok: false as const,
      status,
      error,
      detail,
    });
    it('explains a refused syslog target', () => {
      expect(putError(fail(400, 'invalid_request', 'channels.syslog.target'))).toBe(
        'Syslog needs a valid host[:port] before it can be turned on.',
      );
    });
    it('names any other refused field', () => {
      expect(putError(fail(400, 'invalid_request', 'channels.uart.level'))).toBe(
        'Request failed (HTTP 400): channels.uart.level',
      );
    });
  });
});
