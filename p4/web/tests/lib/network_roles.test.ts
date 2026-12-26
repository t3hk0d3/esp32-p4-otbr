import { describe, expect, it } from 'vitest';
import type { DeviceNetwork, NetworkInterface } from '../../src/api/types';
import {
  addressForRole,
  networkForRole,
  pageVlan,
  ROLES,
  rolesOf,
  threadMgmtCarrier,
  vlanLabel,
  withRole,
} from '../../src/lib/network_roles';
import { ROLE_WORDS } from '../../src/lib/words';

const ALL = ['admin', 'thread-mgmt', 'thread-backbone', 'rcp-proxy', 'usb-ip', 'zigbee'];
const MGMT = ['admin', 'rcp-proxy', 'usb-ip', 'zigbee'];
const BB = ['thread-mgmt', 'thread-backbone', 'rcp-proxy'];

/** Two networks as issue 83 sets them: admin and Zigbee on VLAN 10, the rest on VLAN 20. */
const TWO: DeviceNetwork = {
  mode: 'split',
  interfaces: [
    {
      name: 'mgmt',
      vlan: 10,
      ipv4: '10.0.10.5',
      ipv6: ['fe80::a', 'fd00:10::5'],
      roles: ['admin', 'zigbee'],
    },
    {
      name: 'thread_bb',
      vlan: 20,
      ipv4: '10.0.20.7',
      ipv6: ['fe80::b'],
      roles: ['thread-mgmt', 'thread-backbone', 'rcp-proxy', 'usb-ip'],
    },
  ],
};
const ONE: DeviceNetwork = {
  mode: 'single',
  interfaces: [
    { name: 'eth', vlan: 0, ipv4: '192.168.1.7', ipv6: ['fe80::1'], roles: ALL as never },
  ],
};

describe('network_roles', () => {
  describe('ROLES and ROLE_WORDS', () => {
    it('lists the six roles in matrix order, each with a name and a hint', () => {
      expect([...ROLES]).toEqual(ALL);
      for (const r of ROLES) {
        expect(ROLE_WORDS[r].name).toMatch(/\S/);
        expect(ROLE_WORDS[r].hint).toMatch(/\S/);
      }
      expect(ROLE_WORDS.admin).toEqual({ name: 'Admin', hint: 'web UI, device API' });
      expect(ROLE_WORDS['thread-mgmt'].name).toBe('Thread management');
      expect(ROLE_WORDS['thread-backbone'].hint).toBe('routing, TREL, discovery');
      expect(ROLE_WORDS.zigbee.hint).toBe('ZHA connection');
    });
  });

  describe('rolesOf', () => {
    describe('interface with roles', () => {
      it('returns its roles', () => {
        expect(rolesOf({ name: 'mgmt', vlan: 10, roles: ['admin'] })).toEqual(['admin']);
      });
    });
    describe('interface without roles named eth / mgmt / thread_bb', () => {
      it('returns all six', () => {
        expect(rolesOf({ name: 'eth', vlan: 0 })).toEqual(ALL);
      });
      it('returns the split mgmt roles', () => {
        expect(rolesOf({ name: 'mgmt', vlan: 10 })).toEqual(MGMT);
      });
      it('returns the split thread_bb roles', () => {
        expect(rolesOf({ name: 'thread_bb', vlan: 20 })).toEqual(BB);
      });
    });
    describe('interface without roles and with another name', () => {
      it('returns none', () => {
        expect(rolesOf({ name: 'x', vlan: 1 })).toEqual([]);
      });
    });
  });

  describe('vlanLabel', () => {
    describe('0 / 20', () => {
      it('is "Untagged" / "VLAN 20"', () => {
        expect(vlanLabel(0)).toBe('Untagged');
        expect(vlanLabel(20)).toBe('VLAN 20');
      });
    });
  });

  describe('withRole', () => {
    describe('on a network read', () => {
      it('lists the interfaces carrying the role, in list order', () => {
        expect(withRole(TWO, 'rcp-proxy').map((i) => i.name)).toEqual(['thread_bb']);
        expect(withRole(TWO, 'admin').map((i) => i.name)).toEqual(['mgmt']);
      });
      it('reads an interface without roles by its name', () => {
        const old: DeviceNetwork = {
          interfaces: [
            { name: 'mgmt', vlan: 10 },
            { name: 'thread_bb', vlan: 20 },
          ],
        };
        expect(withRole(old, 'rcp-proxy').map((i) => i.name)).toEqual(['mgmt', 'thread_bb']);
        expect(withRole(old, 'admin').map((i) => i.name)).toEqual(['mgmt']);
      });
    });
    describe('on no network or no interfaces', () => {
      it('returns an empty list', () => {
        expect(withRole(null, 'admin')).toEqual([]);
        expect(withRole({}, 'admin')).toEqual([]);
      });
    });
  });

  describe('pageVlan', () => {
    const name = (i: NetworkInterface | null) => i?.name ?? null;
    describe('page host an IPv4 or IPv6 literal of an interface', () => {
      it.each([
        ['10.0.10.5', 'mgmt'],
        ['10.0.20.7:8080', 'thread_bb'],
        ['[fd00:10::5]', 'mgmt'],
        ['[fd00:10::5]:80', 'mgmt'],
        ['[fe80::b%25en1]:80', 'thread_bb'],
        ['[fe80::b%en1]', 'thread_bb'],
      ])('%s is that interface', (host, want) => {
        expect(name(pageVlan(TWO, host))).toBe(want);
      });
    });
    describe('page host an IPv6 literal written another way than the interface lists it', () => {
      it('matches by the canonical form', () => {
        const net: DeviceNetwork = {
          interfaces: [
            { name: 'eth', vlan: 0, ipv6: ['fd00:10:0:0:0:0:0:5'], roles: ALL as never },
          ],
        };
        expect(name(pageVlan(net, '[FD00:10::5]:80'))).toBe('eth');
        expect(name(pageVlan(TWO, '[FD00:0010:0000::0005]'))).toBe('mgmt');
        expect(name(pageVlan(ONE, '[FE80::1%25en1]:80'))).toBe('eth');
        expect(name(pageVlan(ONE, '[fe80::1%25en1]:80'))).toBe('eth');
      });
    });
    describe('exactly one interface, the page host on none of its addresses', () => {
      it('is that interface: a NAT, port-forward or tunnel address reaches the board through it', () => {
        expect(name(pageVlan(ONE, '[2001:db8::1]:80'))).toBe('eth');
        expect(name(pageVlan(ONE, '203.0.113.9'))).toBe('eth');
        expect(name(pageVlan(ONE, '127.0.0.1:8767'))).toBe('eth');
        expect(name(pageVlan(ONE, 'board.example.net'))).toBe('eth');
      });
      it('is that interface also when it does not carry Admin', () => {
        const none: DeviceNetwork = { interfaces: [{ name: 'eth', vlan: 0, roles: ['zigbee'] }] };
        expect(name(pageVlan(none, 'otbr.local'))).toBe('eth');
      });
    });
    describe('page host a name, one interface with admin', () => {
      it('is that interface', () => {
        expect(name(pageVlan(TWO, 'otbr.local'))).toBe('mgmt');
        expect(name(pageVlan(ONE, 'otbr.local:8080'))).toBe('eth');
      });
    });
    describe('page host a name, two with admin, or an unknown address', () => {
      it('is null', () => {
        const both: DeviceNetwork = {
          interfaces: TWO.interfaces?.map((i) => ({ ...i, roles: ['admin'] as never })),
        };
        expect(pageVlan(both, 'otbr.local')).toBeNull();
        expect(pageVlan(TWO, '172.16.0.9')).toBeNull();
        expect(pageVlan(TWO, '[fe80::99%25en1]:80')).toBeNull();
        expect(pageVlan(null, 'otbr.local')).toBeNull();
      });
    });
    describe('page host a name, two interfaces, none with admin', () => {
      it('is null', () => {
        const none: DeviceNetwork = {
          interfaces: TWO.interfaces?.map((i) => ({ ...i, roles: ['zigbee'] as never })),
        };
        expect(pageVlan(none, 'otbr.local')).toBeNull();
      });
    });
  });

  describe('networkForRole', () => {
    it("the page's network carries it: that one", () => {
      expect(networkForRole(TWO, 'zigbee', '10.0.10.5:8080')?.ipv4).toBe('10.0.10.5');
    });
    it('another network does: that one', () => {
      expect(networkForRole(TWO, 'rcp-proxy', '10.0.10.5')?.ipv4).toBe('10.0.20.7');
    });
    it('nothing read yet: null', () => {
      expect(networkForRole(null, 'zigbee', '10.0.10.5')).toBeNull();
    });
  });

  describe('addressForRole', () => {
    describe('the page VLAN has the role', () => {
      it('is the page host as given', () => {
        expect(addressForRole(TWO, 'zigbee', '10.0.10.5:8080')).toBe('10.0.10.5:8080');
        expect(addressForRole(TWO, 'zigbee', 'otbr.local')).toBe('otbr.local');
        expect(addressForRole(TWO, 'zigbee', '[fe80::a%25en1]:80')).toBe('[fe80::a%25en1]:80');
        expect(addressForRole(ONE, 'zigbee', '192.168.1.7:8080')).toBe('192.168.1.7:8080');
      });
    });
    describe('another VLAN has the role and an IPv4 address', () => {
      it('is that address, with the page host port', () => {
        expect(addressForRole(TWO, 'rcp-proxy', '10.0.10.5')).toBe('10.0.20.7');
        expect(addressForRole(TWO, 'usb-ip', '10.0.10.5:8080')).toBe('10.0.20.7:8080');
        expect(addressForRole(TWO, 'usb-ip', '[fe80::a%25en1]:80')).toBe('10.0.20.7:80');
        expect(addressForRole(TWO, 'usb-ip', 'otbr.local:81')).toBe('10.0.20.7:81');
      });
    });
    describe('the page host is a name and two networks carry Admin and the role', () => {
      it('falls back to the first carrier with an IPv4 address, with the page port', () => {
        const both: DeviceNetwork = {
          interfaces: TWO.interfaces?.map((i) => ({ ...i, roles: ['admin', 'zigbee'] as never })),
        };
        expect(addressForRole(both, 'zigbee', 'otbr.local:81')).toBe('10.0.10.5:81');
      });
    });
    describe('the page host is a literal on no interface, two interfaces', () => {
      it('falls back to a carrier address instead of the page host', () => {
        expect(addressForRole(TWO, 'zigbee', '203.0.113.9:80')).toBe('10.0.10.5:80');
      });
    });
    describe('exactly one interface, the page host an unknown literal or a name', () => {
      it('is the page host as given', () => {
        expect(addressForRole(ONE, 'zigbee', '203.0.113.9:8080')).toBe('203.0.113.9:8080');
        expect(addressForRole(ONE, 'zigbee', '127.0.0.1:8767')).toBe('127.0.0.1:8767');
        expect(addressForRole(ONE, 'zigbee', 'otbr.local')).toBe('otbr.local');
        expect(addressForRole(ONE, 'zigbee', '[2001:db8::1]:80')).toBe('[2001:db8::1]:80');
      });
    });
    describe('no VLAN has the role, or none with an IPv4 address', () => {
      it('is null', () => {
        const noZigbee: DeviceNetwork = {
          interfaces: TWO.interfaces?.map((i) => ({ ...i, roles: ['admin'] as never })),
        };
        expect(addressForRole(noZigbee, 'zigbee', '10.0.10.5')).toBeNull();
        const noAddr: DeviceNetwork = {
          interfaces: [
            { name: 'mgmt', vlan: 10, ipv4: '10.0.10.5', roles: ['admin'] },
            { name: 'thread_bb', vlan: 20, ipv4: null, roles: ['zigbee'] },
          ],
        };
        expect(addressForRole(noAddr, 'zigbee', '10.0.10.5')).toBeNull();
        expect(addressForRole(null, 'zigbee', '10.0.10.5')).toBeNull();
      });
    });
  });

  describe('threadMgmtCarrier', () => {
    const net = (a: string[], b: string[]): DeviceNetwork => ({
      mode: 'split',
      interfaces: [
        { name: 'mgmt', vlan: 10, roles: a as never },
        { name: 'thread_bb', vlan: 20, roles: b as never },
      ],
    });
    describe('one network', () => {
      it('is the single wording', () => {
        expect(threadMgmtCarrier(ONE).wording).toBe('single');
        expect(threadMgmtCarrier(null).wording).toBe('single');
      });
    });
    describe('two networks, Thread management with the backbone and without Admin', () => {
      it('is the backbone wording on that network', () => {
        const c = threadMgmtCarrier(net(['admin'], ['thread-mgmt', 'thread-backbone']));
        expect([c.iface?.name, c.wording]).toEqual(['thread_bb', 'backbone']);
      });
    });
    describe('two networks, Thread management with the backbone and Admin', () => {
      it('is the other wording', () => {
        const c = threadMgmtCarrier(
          net(['rcp-proxy'], ['admin', 'thread-mgmt', 'thread-backbone']),
        );
        expect([c.iface?.name, c.wording]).toEqual(['thread_bb', 'other']);
      });
    });
    describe('two networks, Thread management apart from the backbone', () => {
      it('is the other wording', () => {
        const c = threadMgmtCarrier(net(['admin', 'thread-mgmt'], ['thread-backbone']));
        expect([c.iface?.name, c.wording]).toEqual(['mgmt', 'other']);
      });
    });
    describe('two networks, none with Thread management', () => {
      it('has no network and the none wording', () => {
        const c = threadMgmtCarrier(net(['admin'], ['thread-backbone']));
        expect([c.iface, c.wording]).toEqual([null, 'none']);
      });
    });
    describe('split mode before the interfaces are listed', () => {
      it('has no network and the backbone wording', () => {
        const c = threadMgmtCarrier({ mode: 'split', interfaces: [] });
        expect([c.iface, c.wording]).toEqual([null, 'backbone']);
      });
    });
  });
});
