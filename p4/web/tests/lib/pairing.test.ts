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
      it.each(['a\tb', 'a\u007f', 'a\u009b2J'])('%j is refused', (name) => {
        expect(nameProblem(name)).toContain('control characters');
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
      it('says what to do before Home Assistant 2026.11, which has no Reconfigure', () => {
        const { steps } = pairingResult('thread', TOKEN, 'http://192.0.2.5');
        expect(steps).toContain('2026.11');
        expect(steps).toContain('delete the entry and add it again');
      });
    });
    describe('on ZHA', () => {
      const guides = () => pairingResult('zha', TOKEN, 'ws://192.0.2.5/zigbee').guides ?? [];

      it('gives the path with the user zha', () => {
        const r = pairingResult('zha', TOKEN, 'ws://192.0.2.5/zigbee');
        expect(r).toMatchObject({
          title: 'Connect Home Assistant',
          label: 'Path',
          value: `ws://zha:${TOKEN}@192.0.2.5/zigbee`,
        });
      });

      it('a new ZHA: serial port by hand first, then the adapter type Ziggurat, then the port settings', () => {
        const [fresh] = guides();
        const steps = fresh?.steps.join('\n') ?? '';
        const at = [
          'Add integration',
          'Enter manually',
          'Adapter type',
          'Ziggurat',
          'port settings',
        ].map((words) => steps.indexOf(words));
        expect(at).not.toContain(-1);
        expect(at).toEqual([...at].sort((a, b) => Number(a) - Number(b)));
        expect(fresh?.warning).toBeUndefined();
      });

      it("a ZHA that uses this board: Configure, then the current adapter's settings", () => {
        const steps = guides()[1]?.steps.join('\n') ?? '';
        expect(steps).toContain('Configure');
        expect(steps).toContain("Change the current adapter's settings");
        expect(steps.indexOf('Configure')).toBeLessThan(steps.indexOf('Change the current'));
        expect(steps).not.toMatch(/Reconfigure|Add integration/);
      });

      it('a ZHA that uses this board: keeps the network, and restores no backup over it', () => {
        const steps = guides()[1]?.steps.join('\n') ?? '';
        const at = [
          "Change the current adapter's settings",
          'Migrate manually',
          'Keep adapter network settings',
        ].map((label) => steps.indexOf(label));
        expect(at).not.toContain(-1);
        expect(at).toEqual([...at].sort((a, b) => a - b));
        expect(JSON.stringify(guides())).not.toMatch(/Migrate automatically|resets nothing/);
      });

      it('a ZHA that uses this board: warns of the option that erases the network', () => {
        const caution = guides()[1]?.caution ?? '';
        expect(caution).toContain(
          'Do not choose "Erase network settings and create a new network"',
        );
      });

      it('a ZHA that uses this board: warns not to add it again, which resets this board', () => {
        const warning = guides()[1]?.warning ?? '';
        expect(warning).toContain('Do not add ZHA again');
        expect(warning).toContain('resets');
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
