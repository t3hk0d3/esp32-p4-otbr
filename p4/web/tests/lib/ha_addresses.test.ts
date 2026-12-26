import { describe, expect, it } from 'vitest';
import type { DeviceNetwork } from '../../src/api/types';
import { haView, zhaAddress, zhaPath } from '../../src/lib/ha_addresses';
import { data, ISSUE83, type NAMES, NOTHING, st } from '../pages/overview/fixtures';

/** Today's split roles: management on VLAN 10, the Thread backbone (static) on VLAN 20. */
const SPLIT: DeviceNetwork = {
  mode: 'split',
  active: {
    vlans: [
      { vlan: 10, ipv4: { dhcp: true }, roles: ['admin', 'rcp-proxy', 'usb-ip', 'zigbee'] },
      { vlan: 20, ipv4: { dhcp: false }, roles: ['thread-mgmt', 'thread-backbone', 'rcp-proxy'] },
    ],
  },
  interfaces: [
    { name: 'mgmt', vlan: 10, link: true, ipv4: '10.0.0.5' },
    { name: 'thread_bb', vlan: 20, link: true, ipv4: '10.0.20.7' },
  ],
};

describe('ha_addresses', () => {
  describe('haView', () => {
    describe('on single mode with the names read', () => {
      const v = haView(data());

      it('uses the Ethernet port address as the URL', () => {
        expect(v.url).toBe('http://192.168.1.117');
      });

      it('shows the name Home Assistant gives the board', () => {
        expect(v.shownAs).toBe('esp-otbr-d2cafc');
      });

      it('says mDNS finds the board and asks for a DHCP reservation', () => {
        expect(v.note).toContain('mDNS');
        expect(v.note).toContain('reservation');
      });
    });

    describe('on split mode', () => {
      const v = haView(data({ network: SPLIT, names: null }));

      it('uses the Thread backbone address, not the management one', () => {
        expect(v.url).toBe('http://10.0.20.7');
      });

      it('says Home Assistant must reach the Thread backbone, without a reservation note (static)', () => {
        expect(v.note).toContain('Thread backbone');
        expect(v.note).not.toContain('reservation');
      });
    });

    describe('on issue 83 roles (Thread management on a DHCP network that is not the backbone)', () => {
      const v = haView(data({ network: ISSUE83 }));

      it('uses the address of the network with Thread management', () => {
        expect(v.url).toBe('http://10.0.10.5');
      });

      it('names that network for Home Assistant and asks for a reservation (DHCP)', () => {
        expect(v.note).toContain('Thread management');
        expect(v.note).toContain('reservation');
      });
    });

    describe('on a carrier with Admin, Thread management and the backbone in two networks', () => {
      const net = {
        ...ISSUE83,
        interfaces: [
          { name: 'mgmt', vlan: 10, ipv4: '10.0.10.5', roles: ['rcp-proxy'] },
          {
            name: 'thread_bb',
            vlan: 20,
            ipv4: '10.0.20.7',
            roles: ['admin', 'thread-mgmt', 'thread-backbone'],
          },
        ],
        active: {
          vlans: [
            { vlan: 10, ipv4: { dhcp: true }, roles: ['rcp-proxy'] },
            { vlan: 20, ipv4: { dhcp: false }, roles: ['admin', 'thread-mgmt', 'thread-backbone'] },
          ],
        },
      } as never;
      const v = haView(data({ network: net }));

      it('uses its address and the same generic note as the Network page wording', () => {
        expect(v.url).toBe('http://10.0.20.7');
        expect(v.note).toContain('the network with Thread management');
        expect(v.note).not.toContain('Thread backbone address');
      });
    });

    describe('on two networks, none with Thread management', () => {
      const net = {
        ...ISSUE83,
        interfaces: [
          { name: 'mgmt', vlan: 10, ipv4: '10.0.10.5', roles: ['admin', 'rcp-proxy'] },
          { name: 'thread_bb', vlan: 20, ipv4: '10.0.20.7', roles: ['thread-backbone'] },
        ],
      } as never;
      const v = haView(data({ network: net }));

      it('says no network carries Thread management and where to give the role', () => {
        expect(v.note).toContain(
          'No network carries Thread management: Home Assistant and Thread changes are refused on every address. Give a network that role on the Ethernet page.',
        );
      });
      it('does not send Home Assistant to the backbone', () => {
        expect(v.note).not.toContain('Thread backbone address');
      });
    });

    describe('on the names missing', () => {
      const v = haView(data({ names: null }));

      it('still gives the URL from the network answer', () => {
        expect(v.url).toBe('http://192.168.1.117');
      });

      it('has no Home Assistant name', () => {
        expect(v.shownAs).toBeNull();
      });
    });

    describe('on the network missing', () => {
      it('gives the mDNS name as the URL rather than a status address that may be the wrong interface', () => {
        expect(haView(data({ network: null })).url).toBe('http://esp-otbr-d2cafc.local');
      });

      it('gives no URL without the names either', () => {
        expect(haView(data({ network: null, names: null })).url).toBeNull();
      });
    });

    describe('on the border router not running', () => {
      it('says Home Assistant can use the board once it runs', () => {
        const v = haView(data({ status: st({ mode: 'RADIO_FAULT', thread: null }) }));
        expect(v.note).toContain('once the border router runs');
      });
    });

    describe('on answers without the fields it reads', () => {
      it('gives what the rest says', () => {
        const names = {} as typeof NAMES;
        expect(haView(data({ names })).url).toBe('http://192.168.1.117');
      });
    });

    describe('on nothing read yet', () => {
      it('gives no URL and no name', () => {
        const v = haView(NOTHING);
        expect([v.url, v.shownAs]).toEqual([null, null]);
      });
    });
  });

  describe('zhaPath', () => {
    it('is ws://<host>/zigbee, with the port and brackets the browser has', () => {
      expect(zhaPath('board.lan')).toBe('ws://board.lan/zigbee');
      expect(zhaPath('[fd00::1]:8080')).toBe('ws://[fd00::1]:8080/zigbee');
    });
  });

  describe('zhaAddress', () => {
    const NOTE = 'No network carries Zigbee. Give one the Zigbee role on the Ethernet page.';
    const net = (roles: [string[], string[]]): DeviceNetwork => ({
      interfaces: [
        { name: 'mgmt', vlan: 10, ipv4: '10.0.10.5', roles: roles[0] as never },
        { name: 'thread_bb', vlan: 20, ipv4: '10.0.20.7', roles: roles[1] as never },
      ],
    });

    describe('one VLAN with Zigbee, opened on it', () => {
      it('is the path on the page host', () => {
        const one = { interfaces: [{ name: 'eth', vlan: 0, ipv4: '192.168.1.7' }] };
        expect(zhaAddress(one, '192.168.1.7:8080')).toEqual({
          path: 'ws://192.168.1.7:8080/zigbee',
          note: null,
        });
      });
    });
    describe('two VLANs, Zigbee on the other one', () => {
      it('is the path on that address with the page port', () => {
        expect(zhaAddress(net([['admin'], ['zigbee']]), '10.0.10.5:8080')).toEqual({
          path: 'ws://10.0.20.7:8080/zigbee',
          note: null,
        });
      });
    });
    describe('no VLAN with Zigbee', () => {
      it('has no path and says which page to use', () => {
        expect(zhaAddress(net([['admin'], ['rcp-proxy']]), '10.0.10.5')).toEqual({
          path: null,
          note: NOTE,
        });
      });
    });
    describe('Zigbee on a VLAN without an IPv4 address', () => {
      it('has no path and no note', () => {
        const n = net([['admin'], ['zigbee']]);
        n.interfaces = (n.interfaces ?? []).map((i) => ({
          ...i,
          ipv4: i.name === 'thread_bb' ? null : i.ipv4,
        }));
        expect(zhaAddress(n, '10.0.10.5')).toEqual({ path: null, note: null });
      });
    });
    describe('no network answer yet', () => {
      it('is the path on the page host', () => {
        expect(zhaAddress(null, 'board.lan').path).toBe('ws://board.lan/zigbee');
        expect(zhaAddress({}, 'board.lan').path).toBe('ws://board.lan/zigbee');
      });
    });
  });
});
