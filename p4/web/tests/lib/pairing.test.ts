import { describe, expect, it } from 'vitest';
import {
  nameProblem,
  PURPOSES,
  pairingResult,
  tokenPurpose,
  withToken,
} from '../../src/lib/pairing';

/** Every kind of character a token has: base64url, "-" and "_" included. */
const TOKEN = 'otbr_AZaz09-_AZaz09-_AZaz09-_AZaz09-_AZaz09-_AZa';

describe('pairing', () => {
  describe('withToken', () => {
    describe('on an http or ws address', () => {
      it.each([
        ['http://192.0.2.5', `http://ha:${TOKEN}@192.0.2.5`],
        ['http://name.local', `http://ha:${TOKEN}@name.local`],
        ['ws://[fd00::1]:80/zigbee', `ws://ha:${TOKEN}@[fd00::1]:80/zigbee`],
      ])('puts user:token@ before the host of %s and changes nothing else', (url, expected) => {
        expect(withToken(url, 'ha', TOKEN)).toBe(expected);
      });

      it('a URL parser gives back the same user, token and host', () => {
        const u = new URL(withToken('http://192.0.2.5', 'ha', TOKEN));
        expect([u.username, u.password, u.host]).toEqual(['ha', TOKEN, '192.0.2.5']);
      });
    });
  });

  describe('tokenPurpose', () => {
    it.each([
      ['thread', 'thread', 'Home Assistant'],
      ['zha', 'zigbee', 'ZHA'],
      ['monitoring', 'read', 'Monitoring'],
      ['script', 'admin', 'Script'],
    ] as const)('%s gives the scope %s and the name %s', (id, scope, name) => {
      expect(tokenPurpose(id)).toEqual({ scope, name });
    });
  });

  describe('PURPOSES', () => {
    it('lists the four purposes in the order of the dialog', () => {
      expect(PURPOSES.map((p) => [p.id, p.label])).toEqual([
        ['thread', 'Home Assistant, Thread'],
        ['zha', 'Home Assistant, Zigbee (ZHA)'],
        ['monitoring', 'Monitoring'],
        ['script', 'Script with full control'],
      ]);
    });
  });

  describe('nameProblem', () => {
    describe('on 1 to 32 bytes', () => {
      it.each(['x', 'a'.repeat(32), 'ä'.repeat(16)])('%j is fine', (name) => {
        expect(nameProblem(name)).toBe('');
      });
    });
    describe('on nothing but spaces', () => {
      it('asks for a name', () => {
        expect(nameProblem('  ')).toBe('Enter a name.');
      });
    });
    describe('on more than 32 bytes', () => {
      it.each(['a'.repeat(33), 'ä'.repeat(17)])('%j is too long', (name) => {
        expect(nameProblem(name)).toContain('Too long');
      });
    });
    describe('on a control character', () => {
      it('is refused', () => {
        expect(nameProblem('a\tb')).toContain('control characters');
      });
    });
  });

  describe('pairingResult', () => {
    describe('on Home Assistant, Thread', () => {
      it('gives the URL with the user ha and the steps', () => {
        const r = pairingResult('thread', TOKEN, 'http://192.0.2.5');
        expect(r).toMatchObject({
          title: 'Connect Home Assistant',
          label: 'URL',
          value: `http://ha:${TOKEN}@192.0.2.5`,
        });
        expect(r.steps).toContain('OpenThread Border Router');
        expect(r.steps).toContain('Reconfigure');
      });
    });
    describe('on ZHA', () => {
      it('gives the path with the user zha and the steps', () => {
        const r = pairingResult('zha', TOKEN, 'ws://192.0.2.5/zigbee');
        expect(r).toMatchObject({
          title: 'Connect Home Assistant',
          label: 'Path',
          value: `ws://zha:${TOKEN}@192.0.2.5/zigbee`,
        });
        expect(r.steps).toContain('Ziggurat');
      });
    });
    describe.each(['monitoring', 'script'] as const)('on %s', (purpose) => {
      it('gives the bare token and the header to send it in', () => {
        const r = pairingResult(purpose, TOKEN, null);
        expect(r).toMatchObject({ title: 'Token created', label: 'Token', value: TOKEN });
        expect(r.steps).toContain('Authorization: Bearer');
      });
    });
  });
});
