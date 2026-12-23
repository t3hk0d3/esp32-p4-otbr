import { describe, expect, it } from 'vitest';
import type { DeviceNames } from '../../../src/api/types';
import {
  advertHint,
  conflict,
  dirty,
  effectiveHostname,
  fromApi,
  hostnameHint,
  merge,
  normaliseHostname,
  PARTS,
  redirectTarget,
  toBody,
  utf8Bytes,
  validate,
} from '../../../src/pages/ethernet/names_logic';
import { NAMES } from './time_fixtures';

const FORM = { hostname: 'kitchen', follows: true, ha_name: '', http_advert: false, dhcp_name: '' };

describe('names_logic', () => {
  describe('hostnameHint', () => {
    it('names the default hostname for one network', () => {
      expect(hostnameHint(NAMES)).toBe(
        'Letters, digits and hyphens, up to 63. Leave empty for the default esp-otbr-a1b2c3.',
      );
    });
    describe('two networks, the Thread backbone without Admin', () => {
      it('says where the name resolves and to open the page by its IP address elsewhere', () => {
        expect(hostnameHint({ ...NAMES, mode: 'split', http_advert_available: false })).toBe(
          'Letters, digits and hyphens, up to 63. Leave empty for the default esp-otbr-a1b2c3. With two networks this name resolves on a network with Thread backbone or Thread management; on any other network open this page by its IP address.',
        );
      });
    });
    describe('two networks, the Thread backbone with Admin', () => {
      it('says where the name resolves and that it opens this page there', () => {
        expect(hostnameHint({ ...NAMES, mode: 'split', http_advert_available: true })).toBe(
          'Letters, digits and hyphens, up to 63. Leave empty for the default esp-otbr-a1b2c3. With two networks this name resolves on a network with Thread backbone or Thread management; on any other network open this page by its IP address. The Thread backbone network carries Admin, so the name opens this page there.',
        );
      });
    });
  });

  describe('advertHint', () => {
    it('says what the advert does when it is available', () => {
      expect(advertHint({ http_advert_available: true })).toBe(
        'Lets network browsers and discovery apps find this page.',
      );
    });
    it('says why not when the backbone network lacks Admin', () => {
      expect(advertHint({ http_advert_available: false })).toBe(
        'Not available: the web UI is advertised only when the network with the Thread backbone also carries Admin.',
      );
    });
  });

  describe('fromApi', () => {
    it('takes the five form fields', () => {
      expect(fromApi(NAMES)).toEqual(FORM);
    });
  });

  describe('normaliseHostname', () => {
    it.each([
      ['kitchen.local', 'kitchen'],
      ['Kitchen.LOCAL', 'Kitchen'],
      [' kitchen.local. ', 'kitchen'],
      ['local', 'local'],
    ])('%j is %j', (a, b) => {
      expect(normaliseHostname(a)).toBe(b);
    });
  });

  describe('utf8Bytes', () => {
    it('counts bytes, not characters', () => {
      expect([utf8Bytes('Ж'), utf8Bytes('😀'), utf8Bytes('ab')]).toEqual([2, 4, 2]);
    });
  });

  describe('validate', () => {
    it('a valid form has no errors', () => {
      for (const f of [
        FORM,
        { ...FORM, hostname: '' },
        { ...FORM, hostname: 'Kitchen.local' },
        { ...FORM, dhcp_name: 'Router-1' },
      ])
        expect(validate(f).errors).toEqual({});
    });
    it.each(['-a', 'a-', 'a.b', 'a_b', 'a b', 'a'.repeat(64)])(
      'hostname %j is refused',
      (hostname) => {
        expect(Object.keys(validate({ ...FORM, hostname }).errors)).toEqual(['hostname']);
      },
    );
    it('names each rule', () => {
      expect(validate({ ...FORM, hostname: 'a'.repeat(64) }).errors.hostname).toBe(
        'Longer than 63 characters.',
      );
      expect(validate({ ...FORM, hostname: 'a_b' }).errors.hostname).toBe(
        'Only letters, digits and hyphens are allowed.',
      );
      expect(validate({ ...FORM, hostname: '-a' }).errors.hostname).toBe(
        'Must not start or end with a hyphen.',
      );
    });
    it('the DHCP name: same rules, 32 characters', () => {
      expect(Object.keys(validate({ ...FORM, dhcp_name: 'bad.name' }).errors)).toEqual([
        'dhcp_name',
      ]);
      expect(validate({ ...FORM, dhcp_name: 'a'.repeat(32) }).errors).toEqual({});
      expect(validate({ ...FORM, dhcp_name: 'a'.repeat(33) }).errors.dhcp_name).toBe(
        'Longer than 32 characters.',
      );
    });
    it('the HA name is checked only when it does not follow', () => {
      expect(validate({ ...FORM, follows: true, ha_name: ' x' }).errors).toEqual({});
      expect(validate({ ...FORM, follows: false, ha_name: '' }).errors.ha_name).toBe(
        'Enter a name, or tick Same as hostname.',
      );
      expect(validate({ ...FORM, follows: false, ha_name: ' Kitchen' }).errors.ha_name).toBe(
        'Must not start or end with a space.',
      );
      expect(validate({ ...FORM, follows: false, ha_name: 'Kit\tchen' }).errors.ha_name).toBe(
        'Must not contain control characters.',
      );
    });
    it('the HA name limit is 63 UTF-8 bytes', () => {
      expect(validate({ ...FORM, follows: false, ha_name: `${'Ж'.repeat(31)}x` }).errors).toEqual(
        {},
      );
      expect(validate({ ...FORM, follows: false, ha_name: 'Ж'.repeat(32) }).errors.ha_name).toBe(
        'Longer than 63 bytes (letters outside English take 2 to 4 bytes each).',
      );
    });
  });

  describe('dirty, merge and PARTS', () => {
    it('dirty compares every field, or one part', () => {
      expect(dirty(FORM, FORM)).toBe(false);
      for (const [k, v] of Object.entries({
        hostname: 'x',
        follows: false,
        ha_name: 'x',
        http_advert: true,
        dhcp_name: 'x',
      }))
        expect(dirty(FORM, { ...FORM, [k]: v })).toBe(true);
      expect([
        dirty(FORM, { ...FORM, dhcp_name: 'x' }, 'mdns'),
        dirty(FORM, { ...FORM, dhcp_name: 'x' }, 'host'),
      ]).toEqual([false, true]);
      expect([
        dirty(FORM, { ...FORM, hostname: 'x' }, 'mdns'),
        dirty(FORM, { ...FORM, hostname: 'x' }, 'host'),
      ]).toEqual([true, false]);
      expect(PARTS).toEqual({
        mdns: ['hostname', 'follows', 'ha_name', 'http_advert'],
        host: ['dhcp_name'],
      });
    });
    it('merge takes one part from the form', () => {
      const edited = { ...FORM, hostname: 'garage', dhcp_name: 'router' };
      expect(merge(FORM, edited, 'host')).toEqual({ ...FORM, dhcp_name: 'router' });
      expect(merge(FORM, edited, 'mdns')).toEqual({ ...FORM, hostname: 'garage' });
    });
  });

  describe('toBody', () => {
    it('has the five fields, .local stripped, case kept, DHCP name trimmed', () => {
      expect(
        toBody({
          hostname: ' Kitchen.local ',
          follows: false,
          ha_name: 'Kitchen OTBR',
          http_advert: true,
          dhcp_name: ' router ',
        }),
      ).toEqual({
        hostname: 'Kitchen',
        ha_name_follows_hostname: false,
        ha_name: 'Kitchen OTBR',
        http_advert: true,
        dhcp_name: 'router',
      });
    });
  });

  describe('conflict, effectiveHostname and redirectTarget', () => {
    it('a conflict is a live name that differs', () => {
      expect(conflict(NAMES)).toBe(false);
      expect(conflict({ ...NAMES, hostname_live: 'kitchen-2' })).toBe(true);
      expect(conflict({ ...NAMES, hostname: '', hostname_live: 'esp-otbr-a1b2c3' })).toBe(false);
      expect(effectiveHostname({ ...NAMES, hostname: '' })).toBe('esp-otbr-a1b2c3');
    });
    it('redirects only a page opened by the old live name', () => {
      const loc = {
        protocol: 'http:',
        hostname: 'Kitchen.local',
        port: '8080',
        pathname: '/ui/ethernet',
        search: '?x',
      };
      const renamed = (live: string) => ({ ...NAMES, hostname_live: live }) as DeviceNames;
      expect(redirectTarget(loc, NAMES, renamed('garage'))).toBe(
        'http://garage.local:8080/ui/ethernet?x',
      );
      expect(redirectTarget({ ...loc, port: '', search: '' }, NAMES, renamed('garage-2'))).toBe(
        'http://garage-2.local/ui/ethernet',
      );
      expect(
        redirectTarget({ ...loc, hostname: '192.168.1.117' }, NAMES, renamed('garage')),
      ).toBeNull();
      expect(redirectTarget(loc, NAMES, NAMES)).toBeNull();
    });
  });
});
