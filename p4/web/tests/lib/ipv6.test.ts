import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  cleanIpv6Input,
  formatIpv6,
  isIpv6Address,
  parseIpv6,
  prefixProblem,
  staticIpv6Problem,
} from '../../src/lib/ipv6';

/** The vectors the firmware's parser and writer are tested with; a long text is written as `text` times `repeat`. */
const VECTORS: {
  parse: { text: string; repeat?: number; ok: boolean; groups?: number[]; canonical?: string }[];
  write: { groups: number[]; canonical: string }[];
  static: { text: string; ok: boolean }[];
} = JSON.parse(
  readFileSync(resolve(process.cwd(), '../components/netcfg/test_host/ip6_vectors.json'), 'utf8'),
);
const PARSE = VECTORS.parse.map((v) => ({
  ...v,
  label: v.repeat ? `${v.text} x ${v.repeat}` : v.text,
  text: v.text.repeat(v.repeat ?? 1),
}));

const PLAIN = 'IPv6 address: enter one address in plain form, for example fd00:20::5.';
const PREFIX_LENGTH = 'IPv6 address: only /64 is supported; leave the prefix length out.';
const KIND =
  'IPv6 address: use a global or unique-local address of the board, for example 2001:db8:20::5 or fd00:20::5.';

const PREFIX_ONLY =
  "IPv6 address: this is a network prefix; add the board's own part, for example fd00:20::5.";

describe('ipv6', () => {
  describe('parseIpv6', () => {
    describe('every text of the vector file', () => {
      it.each(PARSE)('$label: eight groups or null, as the file says', ({ text, ok, groups }) => {
        expect(parseIpv6(text)).toEqual(ok ? groups : null);
      });
    });
  });

  describe('formatIpv6', () => {
    describe('every writer case of the vector file', () => {
      it.each(VECTORS.write)('$canonical', ({ groups, canonical }) => {
        expect(formatIpv6(groups)).toBe(canonical);
      });
    });
    describe('an array that has not eight groups', () => {
      it.each([0, 7, 9])('%i groups: throws', (n) => {
        expect(() => formatIpv6(new Array<number>(n).fill(1))).toThrow();
      });
    });
  });

  describe('cleanIpv6Input', () => {
    describe('what people type around an address', () => {
      it.each([
        [' fd00:20::5 ', 'fd00:20::5'],
        ['fd00:20::5/64', 'fd00:20::5'],
        ['fd00:20::5 /64', 'fd00:20::5'],
        ['fd00:20::5/48', 'fd00:20::5/48'],
      ])('%j is %j', (text, out) => {
        expect(cleanIpv6Input(text)).toBe(out);
      });
    });
  });

  describe('staticIpv6Problem', () => {
    describe('an empty text', () => {
      it('asks for an address', () => {
        expect(staticIpv6Problem('')).toBe(
          'IPv6 address: enter an address, for example fd00:20::5.',
        );
      });
    });
    describe('a text that ends in a prefix length other than /64', () => {
      it.each(['fd00:20::5/48', 'fd00:20::5/128', 'x/0'])('%s: only /64', (text) => {
        expect(staticIpv6Problem(text)).toBe(PREFIX_LENGTH);
      });
    });
    describe('any other text that does not parse', () => {
      it.each([
        'fd00::5%eth0',
        '[fd00::5]',
        'fd00::1.2.3.4',
        'fd00::1::2',
        '1:2:3:4:5:6:7',
        'fd00:12345::1',
        'fd00:20::5/64/64',
      ])('%s: one address in plain form', (text) => {
        expect(staticIpv6Problem(text)).toBe(PLAIN);
      });
    });
    describe('an address outside 2000::/3 and fc00::/7', () => {
      it.each(['::', '::1', 'fe80::1', '4000::1'])('%s: the kinds that are accepted', (text) => {
        expect(staticIpv6Problem(text)).toBe(KIND);
      });
    });
    describe('a global or unique-local address with a zero interface ID', () => {
      it.each(['fd00:20::', '2001:db8:20:1::'])('%s: it is a prefix', (text) => {
        expect(staticIpv6Problem(text)).toBe(PREFIX_ONLY);
      });
    });
    describe('every kind of address in the vector file', () => {
      it.each(VECTORS.static)('$text: a problem or none, as the file says', ({ text, ok }) => {
        expect(staticIpv6Problem(text) === null).toBe(ok);
      });
    });
    describe('an accepted address in upper case with leading zeros', () => {
      it('no problem', () => {
        expect(staticIpv6Problem('FD00:0020::0005')).toBeNull();
      });
    });
  });

  describe('isIpv6Address', () => {
    it.each([
      '2001:db8:0:0:0:0:0:1',
      '2001:db8::1',
      'fd11:22::1',
      'fe80::1',
      '::',
      '::1',
      'fd00::',
      '::ffff:192.168.1.20',
      '64:ff9b::192.0.2.33',
      'FD00:ABCD::1',
      '  fd00::1  ',
    ])('accepts %s', (text) => {
      expect(isIpv6Address(text)).toBe(true);
    });

    it.each([
      '',
      '   ',
      'fe80::1%eth0',
      'fd00::1/64',
      '2001::db8::1',
      '12345::1',
      '192.168.1.20',
      'hello',
      '1:2:3:4:5:6:7',
      '1:2:3:4:5:6:7:8:9',
      '1:2:3:4:5:6:7::8',
      ':1:2:3:4:5:6:7',
      'fd00:::1',
      '::ffff:192.168.1.256',
      'g::1',
    ])('refuses %j', (text) => {
      expect(isIpv6Address(text)).toBe(false);
    });
  });

  describe('prefixProblem', () => {
    it.each([
      'fd12::',
      'fd12:3456::',
      'fd12:3456:789a::',
      'fd12:3456:789a:1::',
      ' FD12:3456:789A:: ',
    ])('accepts %s', (text) => {
      expect(prefixProblem(text)).toBeNull();
    });

    it.each([
      '',
      'fd12:3456:789a',
      'fd12:3456:789a:1:2::',
      'fd12:3456:789a::/64',
      'fd12:3456:789a::1',
      '::',
      'aaaa:bbbb:cccc:dddd:eeee:ffff:aaaa:bbbb:ccccc',
    ])('refuses %j with the rule text', (text) => {
      expect(prefixProblem(text)).toBe(
        'On-mesh prefix: up to four groups of a /64 prefix ending in "::", e.g. fd12:3456:789a::.',
      );
    });
  });
});
