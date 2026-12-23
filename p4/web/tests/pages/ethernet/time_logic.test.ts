import { describe, expect, it } from 'vitest';
import {
  chip,
  dhcpHint,
  dirty,
  fromApi,
  ifaceRow,
  lastSynced,
  serverError,
  sourceLine,
  toBody,
  validate,
} from '../../../src/pages/ethernet/time_logic';
import { TIME } from './time_fixtures';

describe('time_logic', () => {
  describe('chip', () => {
    it.each([
      [TIME, 'Synced', 'ok'],
      [{ ...TIME, enabled: false }, 'Off', 'plain'],
      [{ ...TIME, state: 'waiting', now: null }, 'Clock not set', 'warn'],
      [{ ...TIME, state: 'unreachable' }, 'Server not answering', 'warn'],
      [{ ...TIME, state: 'waiting' }, 'Waiting for server', 'plain'],
    ])('%j', (st, text, tone) => {
      expect(chip(st)).toEqual({ text, tone });
    });
  });

  describe('lastSynced', () => {
    it.each([
      [240, '4 minutes ago'],
      [30, 'Just now'],
      [60, '1 minute ago'],
      [3600, '1 hour ago'],
      [2 * 86400, '2 days ago'],
    ])('%i s is %j', (s, text) => {
      expect(lastSynced({ ...TIME, synced_age_s: s })).toBe(text);
    });
    it('without an answer', () => {
      expect(lastSynced({ ...TIME, synced_age_s: null })).toBe('Before the last restart');
      expect(lastSynced({ ...TIME, synced_age_s: null, now: null })).toBe('Never since power-up');
    });
  });

  describe('sourceLine', () => {
    it.each([
      [{ dhcp_iface: 'mgmt' }, 'from your router (DHCP on Management)'],
      [{ dhcp_iface: 'thread_bb' }, 'from your router (DHCP on Thread backbone)'],
      [{ dhcp_iface: 'single' }, 'from your router (DHCP)'],
      [{ dhcp_iface: null }, 'from your router (DHCP)'],
      [{ source: 'default' }, 'default; your router names none'],
      [{ source: 'custom' }, 'set here'],
      [{ source: null }, ''],
    ])('%j', (over, text) => {
      expect(sourceLine({ ...TIME, ...over } as typeof TIME)).toBe(text);
    });
  });

  describe('sourceLine with the network read', () => {
    const net = {
      interfaces: [
        { name: 'mgmt', vlan: 10 },
        { name: 'thread_bb', vlan: 0 },
      ],
    };
    const line = (dhcp_iface: string | null, n: typeof net | null) =>
      sourceLine({ ...TIME, dhcp_iface }, n);
    it('labels a VLAN by its tag', () => {
      expect(line('mgmt', net)).toBe('from your router (DHCP on VLAN 10)');
    });
    it('calls the untagged one "the untagged network"', () => {
      expect(line('thread_bb', net)).toBe('from your router (DHCP on the untagged network)');
    });
    it('falls back to the old words when the interface is not in the answer', () => {
      expect(line('mgmt', null)).toBe('from your router (DHCP on Management)');
      expect(line('thread_bb', { interfaces: [] })).toBe(
        'from your router (DHCP on Thread backbone)',
      );
    });
    it('says only DHCP for the single interface', () => {
      expect(line('single', net)).toBe('from your router (DHCP)');
    });
  });

  describe('dhcpHint and ifaceRow', () => {
    it('name what the router offers and where', () => {
      expect(dhcpHint(TIME)).toBe(
        'Your router offers 10.0.10.1 and 10.0.10.2. Automatic would use them.',
      );
      expect(dhcpHint({ ...TIME, dhcp_servers: ['10.0.10.1'] })).toBe(
        'Your router offers 10.0.10.1. Automatic would use it.',
      );
      expect(dhcpHint({ ...TIME, dhcp_servers: [] })).toBe('');
      expect(ifaceRow(TIME)).toEqual({ iface: 'mgmt', text: '10.0.10.1, 10.0.10.2' });
      expect(ifaceRow({ ...TIME, dhcp_iface: null })).toBeNull();
      expect(ifaceRow({ ...TIME, dhcp_servers: [] })).toBeNull();
    });
  });

  describe('serverError and validate', () => {
    it('require a valid custom server', () => {
      const f = (server: string, mode = 'custom') => validate({ enabled: true, mode, server });
      expect(f('').server).toBe('Enter a server, or choose Automatic.');
      expect(f('a b').server).toBe(
        'A hostname or an IP address: letters, digits, hyphens and dots.',
      );
      expect(f('-x.lan').server).toBe('No part of the name may start or end with a hyphen.');
      expect(f('a'.repeat(64)).server).toBe('Longer than 63 characters.');
      for (const ok of ['ntp.home.lan', '192.168.1.1', '2001:db8::1']) expect(f(ok)).toEqual({});
      expect(f('a b', 'auto')).toEqual({});
      expect(serverError('pool.ntp.org')).toBeNull();
    });
  });

  describe('dirty, fromApi and toBody', () => {
    it('compare and build the body; an invalid server under Automatic is not sent', () => {
      expect(fromApi(TIME)).toEqual({ enabled: true, mode: 'auto', server: '' });
      expect(
        dirty(
          { enabled: true, mode: 'auto', server: 'x' },
          { enabled: true, mode: 'auto', server: ' x ' },
        ),
      ).toBe(false);
      expect(
        dirty(
          { enabled: true, mode: 'auto', server: '' },
          { enabled: true, mode: 'custom', server: '' },
        ),
      ).toBe(true);
      expect(toBody({ enabled: true, mode: 'auto', server: 'a b' })).toEqual({
        enabled: true,
        mode: 'auto',
        server: '',
      });
      expect(toBody({ enabled: false, mode: 'auto', server: ' ntp.lan ' })).toEqual({
        enabled: false,
        mode: 'auto',
        server: 'ntp.lan',
      });
    });
  });
});
