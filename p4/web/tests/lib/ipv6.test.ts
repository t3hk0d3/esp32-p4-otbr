import { describe, expect, it } from 'vitest';
import { isIpv6Address, prefixProblem } from '../../src/lib/ipv6';

describe('ipv6', () => {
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
