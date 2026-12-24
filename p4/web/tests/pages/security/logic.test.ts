import { describe, expect, it } from 'vitest';
import type { DeviceZigbee } from '../../../src/api/types';
import {
  changeErrorText,
  clockNotSet,
  createdText,
  deletedText,
  deleteText,
  keptTokens,
  keptTokensText,
  lastUseText,
  passwordProblem,
  scopeView,
  sessionsText,
} from '../../../src/pages/security/logic';
import { NOW, token } from './fixtures';

const failure = (status: number, error: string, more = {}) =>
  ({ ok: false, status, error, detail: null, ...more }) as const;

describe('security.logic', () => {
  describe('passwordProblem', () => {
    describe('on 8 to 64 bytes', () => {
      it.each(['12345678', 'a'.repeat(64), 'ä'.repeat(4), 'ä'.repeat(32)])('%j is fine', (p) => {
        expect(passwordProblem(p)).toBe('');
      });
    });
    describe('on fewer than 8 bytes', () => {
      it.each(['', '1234567', 'äää'])('%j is too short', (p) => {
        expect(passwordProblem(p)).toBe('Too short: use at least 8 characters.');
      });
    });
    describe('on the start of an API token', () => {
      it('says that a password cannot start like that', () => {
        expect(passwordProblem('otbr_my password')).toContain('cannot start with otbr_');
        expect(passwordProblem('my otbr_password')).toBe('');
      });
    });
    describe('on more than 64 bytes', () => {
      it.each(['a'.repeat(65), 'ä'.repeat(33)])('%j is too long, and says how it counts', (p) => {
        expect(passwordProblem(p)).toBe(
          'Too long: use at most 64 characters. A letter such as ä counts as 2, an emoji as 4 or more.',
        );
      });
    });
  });

  describe('lastUseText', () => {
    describe('on connected', () => {
      it('says "connected now", whatever the last use', () => {
        expect(lastUseText(token({ connected: true, last_used: NOW - 10 }), NOW)).toBe(
          'connected now',
        );
      });
    });
    describe('on a last use', () => {
      it.each([
        [10, 'used 10 s ago'],
        [60, 'used 1 min ago'],
        [0, 'used just now'],
      ])('%i s ago: "%s"', (ago, text) => {
        expect(lastUseText(token({ last_used: NOW - ago }), NOW)).toBe(text);
      });
      it('a board clock ahead of the browser gives "used just now"', () => {
        expect(lastUseText(token({ last_used: NOW + 30 }), NOW)).toBe('used just now');
      });
    });
    describe('on no last use', () => {
      it('says "not used since restart"', () => {
        expect(lastUseText(token(), NOW)).toBe('not used since restart');
      });
      it('says "last use not known" while the board\'s clock is not set', () => {
        expect(lastUseText(token(), NOW, true)).toBe('last use not known');
        expect(lastUseText(token({ connected: true }), NOW, true)).toBe('connected now');
      });
    });
  });

  describe('clockNotSet', () => {
    const zigbee = (started: number | null) => ({ started }) as DeviceZigbee;
    it.each([
      ['a connected token without a last use', [token(), token({ connected: true })], null, true],
      ['a last use on any token', [token({ last_used: NOW }), token()], zigbee(0), false],
      ['a Zigbee start without a date', [token()], zigbee(0), true],
      ['a Zigbee start with a date', [token()], zigbee(NOW), false],
      ['Zigbee not started', [token()], zigbee(null), false],
      ['nothing that tells', [token()], null, false],
    ])('on %s', (_name, tokens, z, expected) => {
      expect(clockNotSet(tokens, z)).toBe(expected);
    });
  });

  describe('createdText', () => {
    it.each([
      ['today', NOW - 3600, 'Created today'],
      ['another day', token().created, 'Created 23 Dec 2026'],
      ['no clock at that time', null, 'Creation date not known'],
    ])('on %s', (_name, created, text) => {
      expect(createdText(created, NOW)).toBe(text);
    });
  });

  describe('scopeView', () => {
    it.each([
      ['thread', 'Thread', 'plain'],
      ['zigbee', 'Zigbee', 'plain'],
      ['read', 'Read only', 'plain'],
      ['admin', 'Full control', 'warn'],
    ] as const)('%s is "%s", %s', (scope, text, tone) => {
      expect(scopeView(scope)).toEqual({ text, tone });
    });
  });

  describe('keptTokens', () => {
    it('puts full control first and leaves the rest as it is', () => {
      const tokens = [
        token(),
        token({ name: 'ZHA', scope: 'zigbee' }),
        token({ name: 'Backup', scope: 'admin' }),
        token({ name: 'Grafana', scope: 'read' }),
      ];
      expect(keptTokens(tokens).map((t) => t.name)).toEqual([
        'Backup',
        'Home Assistant',
        'ZHA',
        'Grafana',
      ]);
      expect(tokens[0]?.name).toBe('Home Assistant');
    });
  });

  describe('keptTokensText', () => {
    it('on one token says that anyone could have created it', () => {
      const { before, after } = keptTokensText(1);
      expect(before).toBe('1 token keeps working after you turn on the login:');
      expect(after).toContain('Anyone on your network could have created it:');
    });
    it('on several says the same of them', () => {
      const { before, after } = keptTokensText(4);
      expect(before).toBe('4 tokens keep working after you turn on the login:');
      expect(after).toContain('could have created them:');
    });
  });

  describe('sessionsText', () => {
    it.each([
      [0, 'No browser logged in.'],
      [1, '1 browser logged in.'],
      [2, '2 browsers logged in.'],
    ])('%i', (n, text) => {
      expect(sessionsText(n)).toBe(text);
    });
  });

  describe('deleteText', () => {
    describe('on the login on', () => {
      it.each([
        ['thread', "Home Assistant's Thread integration loses its connection"],
        ['zigbee', 'ZHA loses its connection'],
        ['read', 'Monitoring that uses it gets no more data'],
        ['admin', 'Scripts that use it are refused'],
      ] as const)('%s says what stops working', (scope, text) => {
        expect(deleteText(token({ scope }), true)).toContain(text);
      });
    });
    describe('on the login off', () => {
      it('says that an open connection is interrupted once, and what stops once the login is on', () => {
        const text = deleteText(token(), false);
        expect(text).toContain(
          'While the login is off, an open connection that uses it is interrupted once',
        );
        expect(text).toContain('Once the login is on:');
        expect(text).toContain('loses its connection until it gets a new token');
        expect(text).not.toContain('nothing stops working');
      });
    });
  });

  describe('deletedText', () => {
    it("gives the board's detail and claims nothing of its own about the storage", () => {
      expect(deletedText('ZHA', 'the storage is full')).toBe(
        'ZHA is deleted. The board says: the storage is full.',
      );
    });
    it('without a detail says where to look after a restart', () => {
      expect(deletedText('ZHA', null)).toBe(
        'ZHA is deleted, but the board had a problem with its storage. Check this list after the next restart.',
      );
    });
  });

  describe('changeErrorText', () => {
    it.each([
      [failure(403, 'wrong_password'), 'This is not the current password.'],
      [failure(409, 'already_on'), 'The login is on already.'],
      [failure(409, 'auth_off'), 'The login is off, so there is no password to change.'],
      [
        failure(500, 'storage_failed'),
        'The board could not store the change. Try again, or restart the board.',
      ],
      [
        failure(429, 'too_many_attempts', { retryAfterS: 4 }),
        'Too many wrong passwords. Try again in 4 s.',
      ],
    ])('on %o', (r, text) => {
      expect(changeErrorText(r)).toBe(text);
    });
  });
});
