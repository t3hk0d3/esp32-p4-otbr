import { describe, expect, it } from 'vitest';
import type { Role, TrelStatus } from '../../../src/api/types';
import {
  addNetwork,
  carriesText,
  changes,
  configuredText,
  type Draft,
  dnsServersText,
  draftFromConfig,
  ipText,
  ipv4Fact,
  ipv4Valid,
  ipv6Choice,
  ipv6Fact,
  ipv6Hint,
  ipv6Text,
  liveInterface,
  maskToPrefix,
  maskValid,
  matrixLabel,
  networksHead,
  networkTitle,
  notInUseText,
  parseCidr,
  prefixToMask,
  reachText,
  rekeyByTag,
  removeNetwork,
  requestBody,
  reviewWarnings,
  sameConfig,
  setBackbone,
  taggedVlans,
  timeServersOn,
  toggleRole,
  trelOnly,
  trelPeerView,
  trelView,
  type VlanDraft,
  validate,
  vlanText,
} from '../../../src/pages/ethernet/logic';
import {
  BB_ROLES,
  draft,
  ISSUE83_CFG,
  MGMT_ROLES,
  NET_BACKBONE_UNTAGGED,
  NET_ISSUE83,
  NET_SPLIT_TRIAL,
  NETWORK,
  NETWORK_CFG,
  net,
  OFF6_CFG,
  SPLIT_ROLES_CFG,
  STATIC6_CFG,
  splitDraft,
  TREL,
  TREL_TWO_NETWORKS,
} from './fixtures';

const ALL: Role[] = ['admin', 'thread-mgmt', 'thread-backbone', 'rcp-proxy', 'usb-ip', 'zigbee'];
/** The first network of the draft carries Admin no more: the second one does. */
function setAdmin(d: Draft): Draft {
  return toggleRole(toggleRole(d, d.vlans[0]?.key ?? 0, 'admin'), d.vlans[1]?.key ?? 0, 'admin');
}

const NNBSP = ' ';
/** The TREL card of a status that has one. */
function shown(...args: Parameters<typeof trelView>) {
  const v = trelView(...args);
  if (!v.available) throw new Error('no card');
  return v;
}

describe('ethernet.logic', () => {
  describe('ipv4Valid and maskValid', () => {
    it('accept dotted quads without leading zeros, and contiguous masks', () => {
      expect(['10.0.0.1', '255.255.255.255'].map(ipv4Valid)).toEqual([true, true]);
      expect(['01.0.0.1', '1e1.0.0.1', '1.2.3', '256.0.0.0'].map(ipv4Valid)).toEqual([
        false,
        false,
        false,
        false,
      ]);
      expect(['255.255.255.0', '255.0.255.0', '0.0.0.0'].map(maskValid)).toEqual([
        true,
        false,
        false,
      ]);
    });
  });

  describe('prefixToMask and maskToPrefix', () => {
    it.each([
      [24, '255.255.255.0'],
      [1, '128.0.0.0'],
      [32, '255.255.255.255'],
      [30, '255.255.255.252'],
    ])('%i is %s both ways', (prefix, mask) => {
      expect(prefixToMask(prefix)).toBe(mask);
      expect(maskToPrefix(mask)).toBe(prefix);
    });
    it.each([0, 33, -1, 1.5])('prefix %s has no mask', (p) => {
      expect(prefixToMask(p)).toBeNull();
    });
    it.each(['255.0.255.0', '0.0.0.0', '255.255.255', 'x'])('mask %s has no prefix', (m) => {
      expect(maskToPrefix(m)).toBeNull();
    });
  });

  describe('parseCidr', () => {
    it('splits into address and mask', () => {
      expect(parseCidr(' 10.0.0.2/24 ')).toEqual({ addr: '10.0.0.2', mask: '255.255.255.0' });
    });
    it.each(['10.0.0.2', '10.0.0.2/', '10.0.0.2/0', '10.0.0.2/33', '10.0.0/24', 'a/24', ''])(
      'refuses %j',
      (t) => {
        expect(parseCidr(t)).toBeNull();
      },
    );
  });

  describe('draftFromConfig', () => {
    describe('a VLAN without ipv6', () => {
      it("is automatic, ipv6addr ''", () => {
        const d = draftFromConfig(SPLIT_ROLES_CFG);
        expect(d.vlans.map((n) => [n.ipv6, n.ipv6addr])).toEqual([
          ['slaac', ''],
          ['slaac', ''],
        ]);
      });
    });
    describe('a VLAN with static and an address', () => {
      it('is static with the address', () => {
        expect(draftFromConfig(STATIC6_CFG).vlans[0]).toMatchObject({
          ipv6: 'static',
          ipv6addr: 'fd00:20::5',
        });
      });
    });
    describe('a VLAN with off', () => {
      it("is off, ipv6addr ''", () => {
        expect(draftFromConfig(OFF6_CFG).vlans[0]).toMatchObject({ ipv6: 'off', ipv6addr: '' });
      });
    });
    describe('new shape with two VLANs', () => {
      const d = draftFromConfig(SPLIT_ROLES_CFG);
      it('has two network drafts in list order, with their roles', () => {
        expect(d.vlans).toHaveLength(2);
        expect(d.vlans.map((v) => v.roles)).toEqual([MGMT_ROLES, BB_ROLES]);
      });
      it('reads tags, DHCP and static strings', () => {
        expect(d.vlans[0]).toMatchObject({
          tagged: true,
          vlan: '10',
          dhcp: true,
          cidr: '',
          gw: '',
          dns: '',
        });
        expect(d.vlans[1]).toMatchObject({
          tagged: true,
          vlan: '20',
          dhcp: false,
          cidr: '192.168.20.2/24',
          gw: '192.168.20.1',
          dns: '',
        });
      });
      it('gives every network its own key', () => {
        expect(new Set(d.vlans.map((v) => v.key)).size).toBe(2);
      });
    });
    describe('no config, or one without vlans', () => {
      it.each([null, undefined, {} as never])(
        '%j is one untagged DHCP network with every role',
        (c) => {
          expect(draftFromConfig(c)).toEqual(draft());
        },
      );
    });
    describe('unset values and TREL', () => {
      it('0.0.0.0 is unset; a missing trel means on; trel false is off', () => {
        const d = draftFromConfig({
          vlans: [
            {
              vlan: 0,
              roles: ALL,
              ipv4: {
                dhcp: false,
                addr: '10.0.0.2',
                mask: '255.255.255.0',
                gw: '0.0.0.0',
                dns: '0.0.0.0',
              },
            },
          ],
        });
        expect([d.vlans[0]?.gw, d.vlans[0]?.dns, d.trel]).toEqual(['', '', true]);
        expect(draftFromConfig({ ...NETWORK_CFG, trel: false }).trel).toBe(false);
      });
    });
  });

  describe('validate', () => {
    describe('every network automatic, or the other network static with an accepted address', () => {
      it.each([
        ['automatic', splitDraft()],
        ['static', splitDraft([{ ipv6: 'static', ipv6addr: ' FD00:20::5/64 ' }])],
        ['off', splitDraft([{ ipv6: 'off' }])],
        ['the static fixture', draftFromConfig(STATIC6_CFG)],
        ['the off fixture', draftFromConfig(OFF6_CFG)],
      ])('%s: no IPv6 error', (_n, d) => {
        expect(validate(d).count).toBe(0);
      });
    });
    describe('static with a bad address', () => {
      it.each([
        ['', 'IPv6 address: enter an address, for example fd00:20::5.'],
        ['fd00::5/48', 'IPv6 address: only /64 is supported; leave the prefix length out.'],
        ['fd00::5%eth0', 'IPv6 address: enter one address in plain form, for example fd00:20::5.'],
        [
          'fe80::5',
          'IPv6 address: use a global or unique-local address of the board, for example 2001:db8:20::5 or fd00:20::5.',
        ],
      ])("%j is that network's error", (ipv6addr, text) => {
        const v = validate(splitDraft([{ ipv6: 'static', ipv6addr }]));
        expect(v.vlans).toEqual([[text], []]);
        expect(v.count).toBe(1);
      });
    });
    describe('static or off on the network with thread-backbone', () => {
      it.each([
        { ipv6: 'static' as const, ipv6addr: 'fd00:20::5' },
        { ipv6: 'static' as const, ipv6addr: 'junk' },
        { ipv6: 'off' as const },
      ])("%j is that network's error, and the only one", (over) => {
        const v = validate(splitDraft([{}, over]));
        expect(v.vlans).toEqual([
          [],
          [
            'IPv6: the Thread backbone needs automatic IPv6. Set IPv6 to Automatic here, or move the Thread backbone.',
          ],
        ]);
      });
    });
    describe('automatic or off with a stale bad text in ipv6addr', () => {
      it.each(['slaac', 'off'] as const)('%s: no error', (ipv6) => {
        expect(validate(splitDraft([{ ipv6, ipv6addr: 'junk' }])).count).toBe(0);
      });
    });
    describe('a valid draft', () => {
      it.each([
        ['one network', draft()],
        ["today's split", splitDraft()],
        ['issue 83', draftFromConfig(ISSUE83_CFG)],
      ])('%s has no errors', (_n, d) => {
        const v = validate(d);
        expect(v.count).toBe(0);
        expect(v.global).toEqual([]);
        expect(v.vlans.every((e) => e.length === 0)).toBe(true);
      });
      it('has one error list per network', () => {
        expect(validate(splitDraft()).vlans).toHaveLength(2);
      });
    });
    describe('tagging', () => {
      it.each(['', '0', '4095', '1.5', 'x'])(
        'tagged VLAN %j is an error of that network',
        (vlan) => {
          const v = validate(draft([{ tagged: true, vlan }]));
          expect(v.count).toBe(1);
          expect(v.vlans[0]).toEqual(['Enter a VLAN ID from 1 to 4094.']);
        },
      );
      it.each(['1', '4094', '010'])('VLAN %s is accepted', (vlan) => {
        expect(validate(draft([{ tagged: true, vlan }])).count).toBe(0);
      });
      it('two untagged networks: the second one has the error', () => {
        const v = validate(splitDraft([{ tagged: false }, { tagged: false }]));
        expect(v.vlans[0]).toEqual([]);
        expect(v.vlans[1]).toEqual(['Only one network can be untagged.']);
      });
      it.each([
        ['20', '20'],
        ['010', '10'],
      ])('VLAN IDs %s and %s are the same: the second network has the error', (a, b) => {
        const v = validate(splitDraft([{ vlan: a }, { vlan: b }]));
        expect(v.vlans[0]).toEqual([]);
        expect(v.vlans[1]).toEqual(['Another network already uses this VLAN ID.']);
      });
      it('one untagged and one tagged is fine', () => {
        expect(validate(splitDraft([{ tagged: false }])).count).toBe(0);
      });
    });
    describe('static IPv4', () => {
      const e = (o: object) =>
        validate(draft([{ dhcp: false, cidr: '192.168.1.10/24', ...o }])).vlans[0];
      it.each(['', '10.0.0.2', '10.0.0.256/24', '10.0.0.2/40'])(
        'address %j needs a CIDR',
        (cidr) => {
          expect(e({ cidr })).toEqual([
            'Enter the address with its prefix length, for example 192.168.1.10/24.',
          ]);
        },
      );
      it.each([
        ['192.168.1.10/31', 'Use a prefix length of 30 or shorter.'],
        ['192.168.1.10/32', 'Use a prefix length of 30 or shorter.'],
        [
          '192.168.1.0/24',
          'This is the network or broadcast address of the subnet: pick another host address.',
        ],
        [
          '192.168.1.255/24',
          'This is the network or broadcast address of the subnet: pick another host address.',
        ],
        ['127.0.0.5/8', 'Use a normal unicast address (not 0.0.0.0, 127.x or multicast).'],
        ['224.0.0.5/24', 'Use a normal unicast address (not 0.0.0.0, 127.x or multicast).'],
        ['0.0.0.0/8', 'Use a normal unicast address (not 0.0.0.0, 127.x or multicast).'],
        [
          '192.168.01.5/24',
          'Enter the address with its prefix length, for example 192.168.1.10/24.',
        ],
      ])('address %s the board refuses is an error', (cidr, text) => {
        expect(e({ cidr })).toEqual([text]);
      });
      it.each(['192.168.2.1', '192.168.1.10', '192.168.1.0', '192.168.1.255', '127.0.0.1'])(
        'gateway %s the board refuses is an error',
        (gw) => {
          expect(e({ gw })).toEqual([
            'The gateway must be another host address in the same subnet.',
          ]);
        },
      );
      it('a gateway in the subnet is accepted; 0.0.0.0 gateway or DNS is unset', () => {
        expect(e({ gw: '192.168.1.1' })).toEqual([]);
        expect(e({ gw: '0.0.0.0' })).toEqual([]);
        expect(e({ dns: '0.0.0.0' })).toEqual([]);
      });
      it('bad gateway or DNS text is an error', () => {
        expect(e({ gw: '192.168.1.999' })).toEqual(['The gateway is not an IPv4 address.']);
        expect(e({ dns: '10.0.0.999' })).toEqual(['The DNS server is not an IPv4 address.']);
        expect(e({ dns: '224.0.0.1' })).toEqual(['The DNS server is not a usable address.']);
      });
      it('two static addresses in one subnet: the second network has the error', () => {
        const v = validate(
          splitDraft([
            { dhcp: false, cidr: '10.0.0.2/24' },
            { dhcp: false, cidr: '10.0.0.3/24' },
          ]),
        );
        expect(v.vlans[0]).toEqual([]);
        expect(v.vlans[1]).toEqual(['The other network is already in this subnet.']);
      });
      it('static addresses in different subnets, or one DHCP, are fine', () => {
        expect(
          validate(
            splitDraft([
              { dhcp: false, cidr: '10.0.0.2/24' },
              { dhcp: false, cidr: '10.0.1.3/24' },
            ]),
          ).count,
        ).toBe(0);
        expect(validate(splitDraft([{ dhcp: false, cidr: '10.0.0.2/24' }])).count).toBe(0);
      });
    });
    describe('roles', () => {
      it('no network with Admin: a global error', () => {
        const d = splitDraft([{ roles: ['rcp-proxy'] }, { roles: BB_ROLES }]);
        const v = validate(d);
        expect(v.global).toEqual(['No network carries Admin.']);
        expect(v.count).toBe(1);
      });
      it('no network with the Thread backbone: a global error', () => {
        const v = validate(splitDraft([{}, { roles: ['thread-mgmt'] }]));
        expect(v.global).toEqual(['No network carries the Thread backbone.']);
      });
      it('the Thread backbone on both networks: a global error', () => {
        const v = validate(splitDraft([{ roles: ALL }, { roles: BB_ROLES }]));
        expect(v.global).toEqual(['Only one network can carry the Thread backbone.']);
        expect(v.count).toBe(1);
      });
      it("a network without roles: that network's error", () => {
        const v = validate(splitDraft([{}, { roles: [] }]));
        expect(v.vlans[0]).toEqual([]);
        expect(v.vlans[1]).toEqual(['This network carries nothing. Give it a role or remove it.']);
      });
      it('one network that does not carry every role: a global error', () => {
        const v = validate(draft([{ roles: ['admin', 'thread-backbone'] }]));
        expect(v.global).toEqual(['With one network, it carries every role.']);
      });
      it('count adds every error', () => {
        const v = validate(splitDraft([{ roles: [], vlan: 'x' }, { roles: [] }]));
        expect(v.count).toBe(v.vlans.flat().length + v.global.length);
        expect(v.count).toBe(5);
      });
    });
  });

  describe('draftFromConfig (entry without roles)', () => {
    it('reads the network with no roles', () => {
      const d = draftFromConfig({ vlans: [{ vlan: 0, ipv4: { dhcp: true } } as never] });
      expect(d.vlans[0]?.roles).toEqual([]);
    });
  });

  describe('input drafts', () => {
    it('toggleRole, setBackbone and removeNetwork leave their input unchanged', () => {
      const d = splitDraft();
      const copy = structuredClone(d);
      toggleRole(d, 1, 'zigbee');
      setBackbone(d, 1);
      removeNetwork(d, 2);
      expect(d).toEqual(copy);
    });
  });

  describe('addNetwork', () => {
    describe('the new network', () => {
      it("is automatic, ipv6addr ''", () => {
        const first = draft([{ ipv6: 'static', ipv6addr: 'fd00:20::5' }]);
        expect(addNetwork(first).vlans[1]).toMatchObject({ ipv6: 'slaac', ipv6addr: '' });
      });
    });
    describe('one network', () => {
      const d = draft([{ roles: ALL }]);
      const out = addNetwork(d);
      it('adds a second one: tagged, DHCP, no roles', () => {
        expect(out.vlans).toHaveLength(2);
        expect(out.vlans[1]).toMatchObject({ tagged: true, vlan: '', dhcp: true, roles: [] });
      });
      it('keeps the first network with its roles', () => {
        expect(out.vlans[0]).toEqual(d.vlans[0]);
      });
      it('gives the new network a key of its own', () => {
        expect(out.vlans[1]?.key).not.toBe(out.vlans[0]?.key);
      });
      it('keeps TREL', () => {
        expect(addNetwork(draft([{}], false)).trel).toBe(false);
      });
    });
    describe('two networks', () => {
      it('changes nothing', () => {
        const d = splitDraft();
        expect(addNetwork(d)).toEqual(d);
      });
    });
  });

  describe('removeNetwork', () => {
    describe('the network left is Static or Off', () => {
      it.each(['static', 'off'] as const)(
        '%s becomes automatic; ipv6addr keeps its text',
        (ipv6) => {
          const d = splitDraft([{ ipv6, ipv6addr: 'fd00:20::5' }]);
          const out = removeNetwork(d, 2);
          expect(out.vlans[0]).toMatchObject({ ipv6: 'slaac', ipv6addr: 'fd00:20::5' });
          expect(validate(out).count).toBe(0);
        },
      );
    });
    describe('two networks', () => {
      const d = splitDraft();
      const [a, b] = d.vlans;
      it('leaves the other one, carrying every role', () => {
        const out = removeNetwork(d, b?.key ?? 0);
        expect(out.vlans).toHaveLength(1);
        expect(out.vlans[0]).toEqual({ ...a, roles: ALL });
      });
      it('works for the first network too', () => {
        const out = removeNetwork(d, a?.key ?? 0);
        expect(out.vlans).toEqual([{ ...b, roles: ALL }]);
      });
    });
    describe('one network, or an unknown key', () => {
      it('changes nothing', () => {
        expect(removeNetwork(draft(), 1)).toEqual(draft());
        expect(removeNetwork(splitDraft(), 99)).toEqual(splitDraft());
      });
    });
  });

  describe('setBackbone', () => {
    describe('onto a Static or Off network', () => {
      const cases = [
        { ipv6: 'static' as const, ipv6addr: 'fd00:20::5' },
        { ipv6: 'off' as const, ipv6addr: '' },
      ];
      it.each(cases)('$ipv6: the mode stays', ({ ipv6, ipv6addr }) => {
        const out = setBackbone(splitDraft([{ ipv6, ipv6addr }]), 1);
        expect(out.vlans[0]).toMatchObject({ ipv6, ipv6addr });
      });
      it.each(cases)('$ipv6: validate names the rule', ({ ipv6, ipv6addr }) => {
        const out = setBackbone(splitDraft([{ ipv6, ipv6addr }]), 1);
        expect(validate(out).vlans[0]).toEqual([
          'IPv6: the Thread backbone needs automatic IPv6. Set IPv6 to Automatic here, or move the Thread backbone.',
        ]);
      });
    });
    describe('the radio moved to the other network', () => {
      const out = setBackbone(splitDraft(), 1);
      it('exactly one network has the Thread backbone', () => {
        expect(out.vlans.filter((v) => v.roles.includes('thread-backbone'))).toHaveLength(1);
        expect(out.vlans[0]?.roles).toContain('thread-backbone');
        expect(out.vlans[1]?.roles).not.toContain('thread-backbone');
      });
      it('leaves the other roles alone, in matrix order', () => {
        expect(out.vlans[0]?.roles).toEqual([
          'admin',
          'thread-backbone',
          'rcp-proxy',
          'usb-ip',
          'zigbee',
        ]);
        expect(out.vlans[1]?.roles).toEqual(['thread-mgmt', 'rcp-proxy']);
      });
    });
    describe('an unknown key', () => {
      it('changes nothing', () => {
        expect(setBackbone(splitDraft(), 99)).toEqual(splitDraft());
      });
    });
  });

  describe('toggleRole', () => {
    describe('a checkbox role', () => {
      it('adds the role to the network, in matrix order', () => {
        const out = toggleRole(splitDraft(), 2, 'zigbee');
        expect(out.vlans[1]?.roles).toEqual([
          'thread-mgmt',
          'thread-backbone',
          'rcp-proxy',
          'zigbee',
        ]);
        expect(out.vlans[0]?.roles).toEqual(MGMT_ROLES);
      });
      it('removes it again', () => {
        const out = toggleRole(splitDraft(), 1, 'zigbee');
        expect(out.vlans[0]?.roles).toEqual(['admin', 'rcp-proxy', 'usb-ip']);
      });
      it('is allowed on both networks', () => {
        const out = toggleRole(splitDraft(), 2, 'usb-ip');
        expect(out.vlans.every((v) => v.roles.includes('usb-ip'))).toBe(true);
      });
    });
    describe('the Thread backbone', () => {
      it('moves it to that network, like setBackbone', () => {
        expect(toggleRole(splitDraft(), 1, 'thread-backbone')).toEqual(
          setBackbone(splitDraft(), 1),
        );
      });
      it('on the network that has it, changes nothing', () => {
        expect(toggleRole(splitDraft(), 2, 'thread-backbone')).toEqual(splitDraft());
      });
    });
    describe('one network', () => {
      it('changes nothing: it carries everything', () => {
        expect(toggleRole(draft(), 1, 'zigbee')).toEqual(draft());
      });
    });
  });

  describe('changes', () => {
    describe("a network's mode or static address changed", () => {
      it.each([
        [{}, { ipv6: 'off' as const }, 'Automatic (SLAAC + RDNSS)', 'Off'],
        [
          { ipv6: 'static' as const, ipv6addr: 'fd00:20::5' },
          { ipv6: 'static' as const, ipv6addr: 'fd00:20::6' },
          'Static fd00:20::5',
          'Static fd00:20::6',
        ],
      ])('%j to %j is one row', (was, now, from, to) => {
        expect(changes(splitDraft([was]), splitDraft([now]))).toEqual([
          { what: 'VLAN 10 IPv6', from, to },
        ]);
      });
      it('the same address written in another form is no row', () => {
        const cur = splitDraft([{ ipv6: 'static', ipv6addr: 'fd00:20::5' }]);
        const d = splitDraft([{ ipv6: 'static', ipv6addr: ' FD00:20::0005/64 ' }]);
        expect(changes(cur, d)).toEqual([]);
      });
    });
    describe('only ipv6addr changed while the mode is not static', () => {
      it.each(['slaac', 'off'] as const)('%s: no row', (ipv6) => {
        const cur = splitDraft([{ ipv6 }]);
        expect(changes(cur, splitDraft([{ ipv6, ipv6addr: 'fd00:20::9' }]))).toEqual([]);
      });
    });
    describe('a network added', () => {
      const added = (over: Partial<VlanDraft>) =>
        changes(draft(), splitDraft([{ tagged: false }, over])).filter((r) =>
          r.what.endsWith('IPv6'),
        );
      it('automatic: no IPv6 row', () => {
        expect(added({})).toEqual([]);
      });
      it('not automatic: has its IPv6 row, from "Not in use"', () => {
        expect(added({ key: 9, ipv6: 'off' })).toEqual([
          { what: 'VLAN 20 IPv6', from: 'Not in use', to: 'Off' },
        ]);
      });
    });
    it('none against the same draft; a leading zero is no change', () => {
      expect(changes(draft(), draft())).toEqual([]);
      expect(changes(splitDraft(), splitDraft([{ vlan: '010' }]))).toEqual([]);
    });
    describe('a VLAN added', () => {
      const to = addNetwork(draft());
      const filled: Draft = {
        ...to,
        vlans: [
          {
            ...(to.vlans[0] as VlanDraft),
            roles: ['admin', 'thread-mgmt', 'rcp-proxy', 'usb-ip', 'zigbee'],
          },
          {
            ...(to.vlans[1] as VlanDraft),
            vlan: '20',
            dhcp: false,
            cidr: '10.0.20.5/24',
            roles: ['thread-backbone'],
          },
        ],
      };
      const rows = changes(draft(), filled);
      it('has the Networks row', () => {
        expect(rows).toContainEqual({
          what: 'Networks',
          from: 'Untagged',
          to: 'Untagged, VLAN 20',
        });
      });
      it('has the new network\'s IPv4 row, from "Not in use"', () => {
        expect(rows).toContainEqual({
          what: 'VLAN 20 IPv4',
          from: 'Not in use',
          to: 'Static 10.0.20.5/24',
        });
      });
      it('has a row for the Thread backbone, from the old to the new network', () => {
        expect(rows).toContainEqual({ what: 'Thread backbone', from: 'Untagged', to: 'VLAN 20' });
      });
      it('has no row for a role that stayed', () => {
        expect(rows.map((r) => r.what)).not.toContain('Admin');
        expect(rows.map((r) => r.what)).not.toContain('Thread management');
      });
    });
    describe('roles moved', () => {
      it('one row per role whose networks changed, in matrix order', () => {
        const rows = changes(splitDraft(), toggleRole(setBackbone(splitDraft(), 1), 2, 'usb-ip'));
        expect(rows).toEqual([
          { what: 'Thread backbone', from: 'VLAN 20', to: 'VLAN 10' },
          { what: 'USB/IP', from: 'VLAN 10', to: 'VLAN 10, VLAN 20' },
        ]);
      });
      it('a role on no network is "off"', () => {
        const rows = changes(splitDraft(), toggleRole(splitDraft(), 1, 'zigbee'));
        expect(rows).toEqual([{ what: 'Zigbee', from: 'VLAN 10', to: 'off' }]);
      });
      it('a role that was off is "off" in from', () => {
        const cur = toggleRole(splitDraft(), 1, 'zigbee');
        expect(changes(cur, splitDraft())).toEqual([
          { what: 'Zigbee', from: 'off', to: 'VLAN 10' },
        ]);
      });
    });
    describe('a second network removed', () => {
      it('has the Networks row and a row per role that moved', () => {
        const d = splitDraft();
        const rows = changes(d, removeNetwork(d, d.vlans[1]?.key ?? 0));
        expect(rows[0]).toEqual({ what: 'Networks', from: 'VLAN 10, VLAN 20', to: 'VLAN 10' });
        expect(rows).toContainEqual({ what: 'Thread backbone', from: 'VLAN 20', to: 'VLAN 10' });
        expect(rows).toContainEqual({ what: 'Thread management', from: 'VLAN 20', to: 'VLAN 10' });
        expect(rows.map((r) => r.what)).not.toContain('Admin');
      });
    });
    describe('one field changed', () => {
      it('is one row; TREL is a row', () => {
        expect(changes(draft(), draft([{ dhcp: false, cidr: '10.0.0.2/24' }]))).toEqual([
          { what: 'Untagged IPv4', from: 'Automatic (DHCP)', to: 'Static 10.0.0.2/24' },
        ]);
        expect(changes(draft(), draft([{}], false))).toEqual([
          { what: 'TREL (Thread over Ethernet)', from: 'On', to: 'Off' },
        ]);
      });
      it('a changed tag is the Networks row only', () => {
        expect(changes(splitDraft(), splitDraft([{}, { vlan: '30' }]))).toEqual([
          { what: 'Networks', from: 'VLAN 10, VLAN 20', to: 'VLAN 10, VLAN 30' },
        ]);
      });
    });
  });

  describe('trelOnly', () => {
    it('is true only when TREL is the one change', () => {
      expect(trelOnly(draft(), draft([{}], false))).toBe(true);
      expect(trelOnly(draft(), draft([{ tagged: true, vlan: '5' }], false))).toBe(false);
      expect(trelOnly(draft(), draft())).toBe(false);
    });
  });

  describe('requestBody', () => {
    describe('the IPv6 mode of a network', () => {
      const first = (over: Partial<VlanDraft>) => requestBody(splitDraft([over])).vlans[0];
      it('automatic: no ipv6 key, whatever the address field holds', () => {
        expect(first({ ipv6addr: 'junk' })).not.toHaveProperty('ipv6');
      });
      it('static: the address in the RFC 5952 form', () => {
        expect(first({ ipv6: 'static', ipv6addr: ' FD00:20::0005/64 ' })?.ipv6).toEqual({
          mode: 'static',
          addr: 'fd00:20::5',
        });
      });
      it.each([
        ['static', { mode: 'static', addr: 'fd00:20::5' }],
        ['off', { mode: 'off' }],
      ] as const)('%s on a network with a static IPv4 address: sent too', (ipv6, body) => {
        const over = { ipv6, ipv6addr: 'fd00:20::5', dhcp: false, cidr: '10.0.0.2/24' };
        expect(first(over)?.ipv6).toEqual(body);
      });
      it('off: the mode only', () => {
        expect(first({ ipv6: 'off', ipv6addr: 'fd00:20::5' })?.ipv6).toEqual({ mode: 'off' });
      });
    });
    describe('static with an address that does not parse', () => {
      it.each(['', 'junk', 'fd00::5/48'])('%j throws', (ipv6addr) => {
        expect(() => requestBody(splitDraft([{ ipv6: 'static', ipv6addr }]))).toThrow(
          /VLAN 10: .*IPv6 address/,
        );
      });
    });
    describe('any valid draft', () => {
      it('has the new shape, with a mask and without empty gateway, trel kept', () => {
        expect(
          requestBody(splitDraft([{}, { dhcp: false, cidr: '10.0.0.2/24', dns: '10.0.0.1' }])),
        ).toEqual({
          vlans: [
            { vlan: 10, ipv4: { dhcp: true }, roles: MGMT_ROLES },
            {
              vlan: 20,
              ipv4: { dhcp: false, addr: '10.0.0.2', mask: '255.255.255.0', dns: '10.0.0.1' },
              roles: BB_ROLES,
            },
          ],
          trel: true,
        });
      });
      it('one untagged DHCP network; trel false carried', () => {
        expect(requestBody(draft([{}], false))).toEqual({
          vlans: [{ vlan: 0, ipv4: { dhcp: true }, roles: ALL }],
          trel: false,
        });
      });
      it('roles are in matrix order whatever the draft order', () => {
        const body = requestBody(
          draft([
            { roles: ['zigbee', 'admin', 'thread-backbone', 'thread-mgmt', 'usb-ip', 'rcp-proxy'] },
          ]),
        );
        expect(body.vlans[0]?.roles).toEqual(ALL);
      });
      it('a leading zero in the VLAN ID is dropped', () => {
        expect(requestBody(splitDraft([{ vlan: '010' }])).vlans[0]?.vlan).toBe(10);
      });
      it('0.0.0.0 gateway and DNS are left out', () => {
        const v = requestBody(
          draft([{ dhcp: false, cidr: '10.0.0.2/24', gw: '0.0.0.0', dns: '0.0.0.0' }]),
        ).vlans[0];
        expect(v?.ipv4).toEqual({ dhcp: false, addr: '10.0.0.2', mask: '255.255.255.0' });
      });
    });
    describe('a draft that is not valid', () => {
      it('throws an Error with a text the user can act on', () => {
        expect(() => requestBody(draft([{ tagged: true, vlan: 'x' }]))).toThrow(/VLAN/);
        expect(() => requestBody(draft([{ dhcp: false, cidr: '' }]))).toThrow(/address/);
      });
    });
  });

  describe('reachText', () => {
    describe('after apply', () => {
      it('a static network with Admin: its address', () => {
        expect(reachText(splitDraft([{ dhcp: false, cidr: '192.168.10.5/24' }]))).toBe(
          'http://192.168.10.5',
        );
      });
      it('one DHCP network', () => {
        expect(reachText(draft())).toBe('the address your DHCP server gives the board');
      });
      it('a DHCP network with Admin among two names its tag', () => {
        expect(reachText(splitDraft())).toBe(
          'the address the DHCP server on VLAN 10 gives the board',
        );
        expect(reachText(splitDraft([{ tagged: false }]))).toBe(
          'the address the DHCP server of the untagged network gives the board',
        );
      });
      it('names the network with Admin, not the other one', () => {
        const d = splitDraft([{}, { dhcp: false, cidr: '192.168.20.2/24' }]);
        expect(reachText(d)).toBe('the address the DHCP server on VLAN 10 gives the board');
        const swapped = setAdmin(d);
        expect(reachText(swapped)).toBe('http://192.168.20.2');
      });
      it('with Admin on both, a static address is preferred', () => {
        const d = splitDraft([
          { roles: ALL.filter((r) => r !== 'thread-backbone') },
          { dhcp: false, cidr: '192.168.20.2/24', roles: ['admin', 'thread-backbone'] },
        ]);
        expect(reachText(d)).toBe('http://192.168.20.2');
      });
    });
  });

  describe('taggedVlans', () => {
    it('lists the tagged VLAN IDs of the draft', () => {
      expect(taggedVlans(splitDraft())).toEqual(['10', '20']);
      expect(taggedVlans(draft())).toEqual([]);
      expect(taggedVlans(splitDraft([{ tagged: false }]))).toEqual(['20']);
    });
  });

  describe('reviewWarnings', () => {
    describe('a network goes to Off', () => {
      const off =
        'VLAN 10 will have no IPv6: the page, Home Assistant and other clients reach the board by IPv4 only there.';
      it.each(['slaac', 'static'] as const)('from %s: the warning', (ipv6) => {
        const cur = splitDraft([{ ipv6, ipv6addr: 'fd00:20::5' }]);
        expect(reviewWarnings(cur, splitDraft([{ ipv6: 'off' }]), false, null)).toEqual([off]);
      });
      it('a new network that is Off has it too', () => {
        const d = splitDraft([{ tagged: false }, { key: 9, ipv6: 'off' }]);
        const w = reviewWarnings(draft(), d, false, null).filter((t) => t.includes('IPv6'));
        expect(w).toEqual([off.replace('VLAN 10', 'VLAN 20')]);
      });
      it('a network that stays Off: none', () => {
        const d = splitDraft([{ ipv6: 'off' }]);
        expect(reviewWarnings(d, d, false, null)).toEqual([]);
      });
    });
    describe('a running automatic network goes to Static', () => {
      it('names the address the board answers at', () => {
        const d = splitDraft([{ ipv6: 'static', ipv6addr: 'FD00:20::0005/64' }]);
        expect(reviewWarnings(splitDraft(), d, false, null)).toEqual([
          'VLAN 10 loses its automatic IPv6 addresses: the board answers at fd00:20::5 and at its IPv4 address there.',
        ]);
      });
    });
    describe('a static address goes away', () => {
      const fixed = { ipv6: 'static', ipv6addr: 'fd00:20::5' } as const;
      const gone = 'VLAN 10: the board no longer answers at fd00:20::5.';
      it('to another static address: names the old one', () => {
        const d = splitDraft([{ ...fixed, ipv6addr: 'fd00:20::6' }]);
        expect(reviewWarnings(splitDraft([fixed]), d, false, null)).toEqual([gone]);
      });
      it('to Automatic: names the old one', () => {
        expect(reviewWarnings(splitDraft([fixed]), splitDraft(), false, null)).toEqual([gone]);
      });
      it('the same address typed another way: none', () => {
        const d = splitDraft([{ ...fixed, ipv6addr: 'FD00:20:0::5/64' }]);
        expect(reviewWarnings(splitDraft([fixed]), d, false, null)).toEqual([]);
      });
    });
    describe('Off on a running network', () => {
      const d = splitDraft([{ ipv6: 'off' }]);
      const live = (ipv4: string | null) => ({
        ...NETWORK,
        interfaces: [{ name: 'mgmt', vlan: 10, link: true, ipv4, ipv6: ['fe80::1'] }],
      });
      it('without an IPv4 address now: cannot be reached there', () => {
        expect(reviewWarnings(splitDraft(), d, false, live(null))).toEqual([
          'VLAN 10 has no IPv4 address now: with IPv6 off the board cannot be reached there until it gets one.',
        ]);
      });
      it('with one: by IPv4 only', () => {
        expect(reviewWarnings(splitDraft(), d, false, live('10.0.0.2'))[0]).toContain('IPv4 only');
      });
    });
    describe("a static address in the /64 of the other network's live address", () => {
      const net = {
        ...NETWORK,
        interfaces: [
          { name: 'mgmt', vlan: 10, link: true, ipv4: '10.0.0.2', ipv6: ['fe80::1', 'fd00:10::1'] },
          {
            name: 'thread_bb',
            vlan: 20,
            link: true,
            ipv4: null,
            ipv6: ['fe80::1', 'FDAA:0001:0:0:0:0:0:1'],
          },
        ],
      };
      const warnings = (ipv6addr: string) =>
        reviewWarnings(splitDraft(), splitDraft([{ ipv6: 'static', ipv6addr }]), false, net);
      it('names that network', () => {
        expect(warnings('fdaa:1::7')).toContain(
          'fdaa:1::7 is in the same /64 as an address the board has on VLAN 20. Use a /64 that no other network uses: the board does not check this.',
        );
      });
      it('names the running network when its VLAN ID changes too', () => {
        const d = splitDraft([{ ipv6: 'static', ipv6addr: 'fdaa:1::7' }, { vlan: '30' }]);
        const w = reviewWarnings(splitDraft(), d, false, net).filter((t) => t.includes('/64'));
        expect(w).toHaveLength(1);
        expect(w[0]).toContain('has on VLAN 20.');
      });
      it('names a running network that was removed and added again', () => {
        const d = splitDraft([{ ipv6: 'static', ipv6addr: 'fdaa:1::7' }, { key: 9 }]);
        const w = reviewWarnings(splitDraft(), d, false, net).filter((t) => t.includes('/64'));
        expect(w).toHaveLength(1);
        expect(w[0]).toContain('has on VLAN 20.');
      });
      it('its own live address when it was removed and added again: no such warning', () => {
        const d = splitDraft([{ key: 9, ipv6: 'static', ipv6addr: 'fd00:10::7' }]);
        const w = reviewWarnings(splitDraft(), d, false, net).filter((t) => t.includes('/64'));
        expect(w).toEqual([]);
      });
      it("in no /64 or the network's own: no such warning", () => {
        for (const addr of ['fdaa:2::7', 'fd00:10::7'])
          expect(warnings(addr).filter((w) => w.includes('/64'))).toEqual([]);
      });
    });
    describe('a running network that was removed and added again', () => {
      it('as Static: loses its automatic addresses', () => {
        const d = splitDraft([{ key: 9, ipv6: 'static', ipv6addr: 'fd00:20::5' }]);
        expect(reviewWarnings(splitDraft(), d, false, null)).toContain(
          'VLAN 10 loses its automatic IPv6 addresses: the board answers at fd00:20::5 and at its IPv4 address there.',
        );
      });
      it('still Off: no IPv6 warning', () => {
        const d = splitDraft([{ key: 9, ipv6: 'off' }]);
        const w = reviewWarnings(splitDraft([{ ipv6: 'off' }]), d, false, null);
        expect(w.filter((t) => t.includes('IPv6'))).toEqual([]);
      });
    });
    describe('a new network that is Static', () => {
      it('has no IPv6 warning', () => {
        const added = splitDraft([
          { tagged: false },
          { key: 9, ipv6: 'static', ipv6addr: 'fd00:20::5' },
        ]);
        expect(
          reviewWarnings(draft(), added, false, null).filter((t) => t.includes('IPv6')),
        ).toEqual([]);
      });
    });
    describe('the Thread backbone on another network than now', () => {
      it('has the backbone warning naming the network', () => {
        const cur = splitDraft();
        const w = reviewWarnings(cur, setBackbone(cur, 1), false, null);
        expect(w).toHaveLength(1);
        expect(w[0]).toContain(
          'Thread devices and the Matter server must reach VLAN 10 after this.',
        );
      });
      it('tells where Home Assistant goes when Thread management moved', () => {
        const cur = splitDraft();
        const to = toggleRole(toggleRole(setBackbone(cur, 1), 1, 'thread-mgmt'), 2, 'thread-mgmt');
        expect(reviewWarnings(cur, to, false, null)[0]).toContain('Point Home Assistant at');
      });
      it('says Home Assistant keeps its address when Thread management stays', () => {
        const cur = splitDraft();
        expect(reviewWarnings(cur, setBackbone(cur, 1), false, null)[0]).toContain('keeps using');
      });
      it('no warning when the backbone stays', () => {
        expect(reviewWarnings(splitDraft(), splitDraft(), false, null)).toEqual([]);
      });
    });
    describe('the last network with Zigbee loses it', () => {
      const cur = splitDraft();
      const to = toggleRole(cur, 1, 'zigbee');
      it('while Zigbee runs: a Zigbee warning', () => {
        const w = reviewWarnings(cur, to, true, null);
        expect(w).toHaveLength(1);
        expect(w[0]).toMatch(/Zigbee/);
      });
      it('while Zigbee does not run: none', () => {
        expect(reviewWarnings(cur, to, false, null)).toEqual([]);
      });
      it('while another network still has it: none', () => {
        expect(
          reviewWarnings(
            toggleRole(cur, 2, 'zigbee'),
            toggleRole(toggleRole(cur, 2, 'zigbee'), 1, 'zigbee'),
            true,
            null,
          ),
        ).toEqual([]);
      });
    });
    describe('the last network with USB/IP or the RCP proxy loses it', () => {
      it('USB/IP: an "if you use" warning', () => {
        const cur = splitDraft();
        const w = reviewWarnings(cur, toggleRole(cur, 1, 'usb-ip'), false, null);
        expect(w).toHaveLength(1);
        expect(w[0]).toMatch(/^If you use USB\/IP/);
      });
      it('the RCP proxy: an "if you use" warning', () => {
        const cur = splitDraft();
        const none = toggleRole(toggleRole(cur, 1, 'rcp-proxy'), 2, 'rcp-proxy');
        const w = reviewWarnings(cur, none, false, null);
        expect(w).toHaveLength(1);
        expect(w[0]).toMatch(/^If you use the RCP proxy/);
      });
      it('the proxy still on one network: none', () => {
        const cur = splitDraft();
        expect(reviewWarnings(cur, toggleRole(cur, 1, 'rcp-proxy'), false, null)).toEqual([]);
      });
    });
    describe('the last network with Thread management loses it', () => {
      const cur = splitDraft();
      const to = toggleRole(cur, 2, 'thread-mgmt');
      it('an "if you use Home Assistant" warning', () => {
        const w = reviewWarnings(cur, to, false, null);
        expect(w).toEqual([
          'If you use Home Assistant, no network will carry Thread management: Home Assistant loses its connection and Thread changes are refused on every network.',
        ]);
      });
      it('another network still has it: none', () => {
        const both = toggleRole(cur, 1, 'thread-mgmt');
        expect(reviewWarnings(both, toggleRole(both, 2, 'thread-mgmt'), false, null)).toEqual([]);
      });
    });
    describe("the backbone network's tag changed", () => {
      it('has the backbone warning naming the new tag', () => {
        const cur = splitDraft();
        const w = reviewWarnings(cur, splitDraft([{}, { vlan: '30' }]), false, null);
        expect(w).toHaveLength(1);
        expect(w[0]).toContain('must reach VLAN 30 after this.');
      });
      it('says Home Assistant moves when Thread management went along', () => {
        const w = reviewWarnings(splitDraft(), splitDraft([{}, { vlan: '30' }]), false, null);
        expect(w[0]).toContain('Point Home Assistant at');
      });
    });
    describe('the backbone network removed and added again with the same tag', () => {
      it('no warning', () => {
        const cur = splitDraft();
        expect(reviewWarnings(cur, splitDraft([{}, { key: 101 }]), false, null)).toEqual([]);
      });
    });
    describe('removing the second network', () => {
      it('moves the backbone and keeps every role: only the backbone warning', () => {
        const cur = splitDraft();
        const w = reviewWarnings(cur, removeNetwork(cur, cur.vlans[1]?.key ?? 0), true, null);
        expect(w).toHaveLength(1);
        expect(w[0]).toContain('must reach VLAN 10');
      });
    });
  });

  describe('vlanText and ipText', () => {
    it('reads the draft', () => {
      expect(vlanText(net({ tagged: true, vlan: '010' }))).toBe('VLAN 10');
      expect(vlanText(net({ tagged: true, vlan: ' x ' }))).toBe('VLAN x');
      expect(vlanText(net({ tagged: true, vlan: '' }))).toBe('VLAN ?');
      expect(vlanText(net())).toBe('Untagged');
      expect(
        ipText(net({ dhcp: false, cidr: '10.0.0.2/24', gw: '10.0.0.1', dns: '10.0.0.1' })),
      ).toBe('Static 10.0.0.2/24, gateway 10.0.0.1, DNS 10.0.0.1');
      expect(ipText(net())).toBe('Automatic (DHCP)');
    });
  });

  describe('sameConfig', () => {
    describe('the same static address written in two forms', () => {
      it('is true', () => {
        const a = splitDraft([{ ipv6: 'static', ipv6addr: 'fd00:20::5' }]);
        const b = splitDraft([{ ipv6: 'static', ipv6addr: ' FD00:20::0005/64 ' }]);
        expect(sameConfig(a, b)).toBe(true);
      });
    });
    describe('modes that differ, or a draft requestBody throws on', () => {
      it('is false', () => {
        expect(sameConfig(splitDraft(), splitDraft([{ ipv6: 'off' }]))).toBe(false);
        const bad = splitDraft([{ ipv6: 'static', ipv6addr: 'junk' }]);
        expect(sameConfig(bad, bad)).toBe(false);
      });
    });
    describe('off on both, ipv6addr differs', () => {
      it('is true', () => {
        const a = splitDraft([{ ipv6: 'off' }]);
        expect(sameConfig(a, splitDraft([{ ipv6: 'off', ipv6addr: 'fd00:20::5' }]))).toBe(true);
      });
    });
    describe('the same settings under other keys', () => {
      it('is true', () => {
        const d = splitDraft();
        const rekeyed = { ...d, vlans: d.vlans.map((n) => ({ ...n, key: n.key + 100 })) };
        expect(sameConfig(d, rekeyed)).toBe(true);
      });
    });
    describe('the same networks in the other order', () => {
      it('is true', () => {
        const d = splitDraft();
        expect(sameConfig(d, { ...d, vlans: [...d.vlans].reverse() })).toBe(true);
      });
    });
    describe('a role, an address or TREL different', () => {
      it('is false', () => {
        const d = splitDraft();
        expect(sameConfig(d, toggleRole(d, 1, 'zigbee'))).toBe(false);
        expect(sameConfig(d, splitDraft([{ dhcp: false, cidr: '10.0.0.2/24' }]))).toBe(false);
        expect(sameConfig(d, { ...d, trel: false })).toBe(false);
      });
    });
    describe('a draft the board would refuse', () => {
      it('is false', () => {
        const bad = splitDraft([{ vlan: '' }]);
        expect(sameConfig(bad, bad)).toBe(false);
      });
    });
  });

  describe('rekeyByTag', () => {
    describe('a network whose tag runs', () => {
      it("takes the running network's key", () => {
        const cur = draft([{}, { tagged: true, vlan: '20' }]);
        const d = draft([
          { tagged: true, vlan: '20', key: 1 },
          { key: 2, dhcp: false, cidr: '10.0.0.2/24' },
        ]);
        expect(rekeyByTag(d, cur).vlans.map((n) => n.key)).toEqual([2, 1]);
      });
      it('"010" is VLAN 10', () => {
        const cur = splitDraft();
        const d = splitDraft([{ vlan: '010', key: 7 }]);
        expect(rekeyByTag(d, cur).vlans[0]?.key).toBe(1);
      });
    });
    describe('a network whose tag does not run', () => {
      it('gets a key no running network has when a running one uses its key', () => {
        const cur = draft();
        const d = draft([{ tagged: true, vlan: '20' }, {}]);
        const out = rekeyByTag(d, cur);
        expect(out.vlans[1]?.key).toBe(1);
        expect(out.vlans[0]?.key).toBeGreaterThan(100);
      });
      it('keeps a key no running network uses', () => {
        const cur = draft();
        const d = draft([{}, { tagged: true, vlan: '', key: 150 }]);
        expect(rekeyByTag(d, cur).vlans[1]?.key).toBe(150);
      });
      it('two such networks get different keys', () => {
        const cur = draft([{}, { tagged: true, vlan: '5' }]);
        const d = draft([
          { tagged: true, vlan: '30' },
          { tagged: true, vlan: '40' },
        ]);
        const [a, b] = rekeyByTag(d, cur).vlans.map((n) => n.key);
        expect(a).not.toBe(b);
        expect([1, 2]).not.toContain(a);
        expect([1, 2]).not.toContain(b);
      });
    });
    describe('two networks with the same running tag', () => {
      it('only the first takes the running key', () => {
        const cur = draft();
        const out = rekeyByTag(draft([{ key: 5 }, { key: 6 }]), cur);
        expect(out.vlans[0]?.key).toBe(1);
        expect(out.vlans[1]?.key).not.toBe(1);
      });
    });
    describe('any draft', () => {
      it('keeps the order, the settings and TREL', () => {
        const cur = draft([{}, { tagged: true, vlan: '20' }]);
        const d = draft(
          [{ tagged: true, vlan: '20', dhcp: false, cidr: '10.0.0.2/24' }, {}],
          false,
        );
        const out = rekeyByTag(d, cur);
        expect(out.vlans.map(({ key: _k, ...n }) => n)).toEqual(
          d.vlans.map(({ key: _k, ...n }) => n),
        );
        expect(out.trel).toBe(false);
      });
    });
  });

  describe('networkTitle', () => {
    describe('a tagged network without an ID yet', () => {
      it('is "New network" when it does not run, else "VLAN ?"', () => {
        const n = net({ key: 7, tagged: true, vlan: ' ' });
        expect(networkTitle(n, draft())).toBe('New network');
        expect(networkTitle({ ...n, key: 1 }, draft())).toBe('VLAN ?');
        expect(networkTitle(n, null)).toBe('New network');
      });
    });
    describe('any other network', () => {
      it('is its tag', () => {
        expect(networkTitle(net(), null)).toBe('Untagged');
        expect(networkTitle(net({ tagged: true, vlan: '020' }), null)).toBe('VLAN 20');
        expect(networkTitle(net({ tagged: true, vlan: 'x' }), null)).toBe('VLAN x');
      });
    });
  });

  describe('carriesText', () => {
    describe('one network', () => {
      it('carries everything', () => {
        expect(carriesText(draft(), 1)).toBe(
          'Carries everything. Add a second network to separate services.',
        );
      });
    });
    describe('two networks', () => {
      it('names the roles of the network in matrix order', () => {
        const d = splitDraft();
        expect(carriesText(d, 1)).toBe('Carries Admin, RCP proxy, USB/IP, Zigbee.');
        expect(carriesText(d, 2)).toBe('Carries Thread management, Thread backbone, RCP proxy.');
      });
      it('a network without roles carries nothing', () => {
        expect(
          carriesText(addNetwork(draft()), (addNetwork(draft()).vlans[1] as VlanDraft).key),
        ).toBe('Carries nothing.');
      });
    });
  });

  describe('networksHead', () => {
    describe('one network', () => {
      it('counts it and offers Add network', () => {
        expect(networksHead(draft())).toEqual({ count: '1 of 2', canAdd: true, reason: '' });
      });
    });
    describe('two networks', () => {
      it('counts them; Add network is refused with the reason', () => {
        expect(networksHead(splitDraft())).toEqual({
          count: '2 of 2',
          canAdd: false,
          reason: 'The board supports two networks.',
        });
      });
    });
  });

  describe('matrixLabel', () => {
    it('names the role and the network', () => {
      expect(matrixLabel('thread-backbone', 'VLAN 20')).toBe('Thread backbone on VLAN 20');
    });
  });

  describe('liveInterface', () => {
    describe('a running network', () => {
      it('is the interface with its tag', () => {
        const [m, bb] = splitDraft().vlans;
        expect(liveInterface(NET_SPLIT_TRIAL, bb)?.name).toBe('thread_bb');
        expect(liveInterface(NET_SPLIT_TRIAL, m)?.name).toBe('mgmt');
        expect(liveInterface(NETWORK, net())?.name).toBe('eth');
      });
    });
    describe('no running network, or no interface with its tag', () => {
      it('is null', () => {
        expect(liveInterface(NETWORK, undefined)).toBeNull();
        expect(liveInterface(NETWORK, net({ tagged: true, vlan: '7' }))).toBeNull();
        expect(liveInterface(null, net())).toBeNull();
      });
    });
  });

  describe('timeServersOn', () => {
    const row = { iface: 'single', text: '10.0.10.1, 10.0.10.2' };
    describe('the lease of the interface', () => {
      it('is its servers ("single" is the eth interface)', () => {
        expect(timeServersOn(NETWORK.interfaces?.[0] ?? null, row)).toBe('10.0.10.1, 10.0.10.2');
        const bb = NET_SPLIT_TRIAL.interfaces?.[1] ?? null;
        expect(timeServersOn(bb, { ...row, iface: 'thread_bb' })).toBe('10.0.10.1, 10.0.10.2');
      });
    });
    describe('the lease of another interface, or none', () => {
      it('is null', () => {
        const bb = NET_SPLIT_TRIAL.interfaces?.[1] ?? null;
        expect(timeServersOn(bb, { ...row, iface: 'mgmt' })).toBeNull();
        expect(timeServersOn(bb, null)).toBeNull();
        expect(timeServersOn(null, row)).toBeNull();
      });
    });
  });

  describe('ipv4Fact', () => {
    it('the live address and its source', () => {
      expect(ipv4Fact(NETWORK.interfaces?.[0] ?? null, net())).toBe('192.168.1.117 from DHCP');
      expect(ipv4Fact(null, net({ dhcp: false, cidr: '10.0.0.2/24' }))).toBe('none yet static');
    });
  });

  describe('configuredText', () => {
    it('DHCP: nothing', () => {
      expect(configuredText(net())).toBe('');
    });
    it('static: the gateway and DNS server, or that there are none', () => {
      const s = net({ dhcp: false, cidr: '10.0.0.2/24' });
      expect(configuredText({ ...s, gw: '10.0.0.1', dns: '10.0.0.53' })).toBe(
        'gateway 10.0.0.1, DNS 10.0.0.53',
      );
      expect(configuredText(s)).toBe('no gateway or DNS server');
    });
  });

  describe('notInUseText', () => {
    describe('a new network that is Static or Off', () => {
      it('ends with its static IPv6 address', () => {
        const n = net({ tagged: true, vlan: '20', ipv6: 'static', ipv6addr: 'FD00:20::5/64' });
        expect(notInUseText(n)).toBe(
          'Not in use yet. After you apply: VLAN 20, IPv4 Automatic (DHCP), IPv6 static fd00:20::5.',
        );
      });
      it('ends with IPv6 off', () => {
        expect(notInUseText(net({ tagged: true, vlan: '20', ipv6: 'off' }))).toBe(
          'Not in use yet. After you apply: VLAN 20, IPv4 Automatic (DHCP), IPv6 off.',
        );
      });
    });
    it('says what the network will be after apply', () => {
      expect(notInUseText(net({ tagged: true, vlan: '20' }))).toBe(
        'Not in use yet. After you apply: VLAN 20, IPv4 Automatic (DHCP).',
      );
    });
  });

  describe('ipv6Text', () => {
    describe('each mode', () => {
      it.each([
        [{}, 'Automatic (SLAAC + RDNSS)'],
        [{ ipv6: 'static' as const, ipv6addr: 'fd00:20::5' }, 'Static fd00:20::5'],
        [{ ipv6: 'off' as const }, 'Off'],
      ])('%j reads %s', (over, text) => {
        expect(ipv6Text(net(over))).toBe(text);
      });
    });
  });

  describe('ipv6Choice', () => {
    const options = (disabled: boolean) => [
      { value: 'slaac', text: 'Automatic (SLAAC + RDNSS)', disabled: false },
      { value: 'static', text: 'Static', disabled },
      { value: 'off', text: 'Off', disabled },
    ];
    const reason =
      "The Thread backbone's network must use automatic IPv6: the border router needs router advertisements there.";
    describe('a draft with one network', () => {
      it('has no control', () => {
        expect(ipv6Choice(draft(), 1)).toBeNull();
      });
    });
    describe('the network with thread-backbone, two networks', () => {
      it('has Static and Off disabled, with the reason', () => {
        expect(ipv6Choice(splitDraft(), 2)).toEqual({
          value: 'slaac',
          options: options(true),
          reason,
        });
      });
    });
    describe('the same, its mode already Static or Off', () => {
      it.each(['static', 'off'] as const)('%s is the value and Automatic is enabled', (ipv6) => {
        expect(ipv6Choice(splitDraft([{}, { ipv6 }]), 2)).toEqual({
          value: ipv6,
          options: options(true),
          reason,
        });
      });
    });
    describe('the other network', () => {
      it('has all three enabled and no reason', () => {
        expect(ipv6Choice(splitDraft(), 1)).toEqual({
          value: 'slaac',
          options: options(false),
          reason: '',
        });
      });
    });
  });

  describe('ipv6Hint', () => {
    describe('a draft with one network', () => {
      it('says where Static and Off are possible', () => {
        expect(ipv6Hint(draft(), 1)).toBe(
          'With one network IPv6 is automatic. With two, the one without the Thread backbone can use Static or Off.',
        );
      });
    });
    describe('slaac on the network with thread-backbone', () => {
      it('says the advertised DNS server is a fallback', () => {
        expect(ipv6Hint(splitDraft(), 2)).toBe(
          "Addresses come from your router's advertisements, and so does a DNS server that is used when the IPv4 one does not answer.",
        );
      });
    });
    describe('slaac on the other network', () => {
      it('says an advertised DNS server is not used', () => {
        expect(ipv6Hint(splitDraft(), 1)).toBe(
          "Addresses come from your router's advertisements. A DNS server advertised here is not used.",
        );
      });
    });
    describe('static', () => {
      it('says what a static network does', () => {
        expect(ipv6Hint(splitDraft([{ ipv6: 'static' }]), 1)).toBe(
          'The prefix length is always /64. Use a /64 that no other network uses. Devices outside it reach the board only if your router sends router advertisements on this network.',
        );
      });
    });
    describe('off', () => {
      it('says the board is reached by IPv4 only', () => {
        expect(ipv6Hint(splitDraft([{ ipv6: 'off' }]), 1)).toBe(
          'No IPv6 on this network: the board is reached by IPv4 only here.',
        );
      });
    });
  });

  describe('ipv6Fact', () => {
    const eth = NETWORK.interfaces?.[0] ?? null;
    const at = (ipv6addr: string) => net({ ipv6: 'static', ipv6addr });
    describe('slaac, with the live addresses', () => {
      it('gives them one by one, as the board prints them', () => {
        expect(ipv6Fact(eth, net()).addresses).toEqual(['fe80::1', 'fdaa:1::1']);
      });
      it('is "automatic", without a note', () => {
        expect(ipv6Fact(eth, net())).toMatchObject({ mode: 'automatic', note: '' });
      });
    });
    describe('static, with the live addresses', () => {
      it('gives them one by one', () => {
        expect(ipv6Fact(eth, at('fdaa:1::1')).addresses).toEqual(['fe80::1', 'fdaa:1::1']);
      });
      it('is "static", without a note', () => {
        expect(ipv6Fact(eth, at('fdaa:1::1'))).toMatchObject({ mode: 'static', note: '' });
      });
    });
    describe('slaac or static, without a live address', () => {
      it('says "none yet" in their place', () => {
        expect(ipv6Fact(null, net())).toEqual({
          addresses: ['none yet'],
          mode: 'automatic',
          note: '',
        });
        expect(ipv6Fact(null, at(''))).toEqual({
          addresses: ['none yet'],
          mode: 'static',
          note: '',
        });
      });
    });
    describe('off', () => {
      it('is "off" alone', () => {
        expect(ipv6Fact(eth, net({ ipv6: 'off' }))).toEqual({
          addresses: [],
          mode: 'off',
          note: '',
        });
      });
    });
    describe('static, the configured address not among the live ones', () => {
      it('notes the address not in use', () => {
        expect(ipv6Fact(eth, at('fd00:20::5')).note).toBe('(fd00:20::5 not in use)');
        expect(ipv6Fact(null, at('fd00:20::5')).note).toBe('(fd00:20::5 not in use)');
      });
      it('has no note while the link is down', () => {
        const down = { name: 'mgmt', vlan: 0, link: false, ipv6: [] };
        expect(ipv6Fact(down, at('fd00:20::5')).note).toBe('');
      });
      it('compares parsed addresses, not texts', () => {
        const live = { name: 'mgmt', vlan: 0, ipv6: ['FD00:20:0:0:0:0:0:5'] };
        expect(ipv6Fact(live, at('fd00:20::5')).note).toBe('');
      });
    });
  });

  describe('dnsServersText', () => {
    describe('an IPv4 server and an advertised one', () => {
      it('lists them in slot order, naming the advertised one', () => {
        expect(
          dnsServersText({ ...NETWORK, dns_servers: ['192.168.1.1', null, 'fd00:49::1'] }),
        ).toBe("192.168.1.1, then fd00:49::1 (from the router's advertisements)");
      });
      it('two IPv4 servers are not named as advertised', () => {
        expect(dnsServersText({ ...NETWORK, dns_servers: ['10.0.0.1', '10.0.0.2', null] })).toBe(
          '10.0.0.1, then 10.0.0.2',
        );
      });
    });
    describe('all null', () => {
      it('is "none"', () => {
        expect(dnsServersText({ ...NETWORK, dns_servers: [null, null, null] })).toBe('none');
      });
    });
    describe('no dns_servers in the answer', () => {
      it('is null (no row)', () => {
        expect(dnsServersText(NETWORK)).toBeNull();
        expect(dnsServersText(null)).toBeNull();
      });
    });
  });

  describe('trelView', () => {
    it('no TREL object means no card', () => {
      expect(trelView(null, NETWORK).available).toBe(false);
      expect(trelView(undefined, NETWORK).available).toBe(false);
    });
    it.each([
      [{ enabled: false, active: false, peers: 0 }, 'Off', 'plain'],
      [{ enabled: true, active: null, peers: null }, 'Unknown', 'warn'],
      [{ enabled: true, active: false, peers: 0 }, 'Waiting for Thread', 'warn'],
      [{ enabled: true, active: true, peers: 1 }, 'Active', 'ok'],
    ])('%j names the state', (t, chip, tone) => {
      const v = shown({ ...TREL, ...t } as TrelStatus, NETWORK);
      expect([v.chip, v.tone]).toEqual([chip, tone]);
    });
    it('off while still running says so; active without peers explains how to check', () => {
      expect(shown({ ...TREL, enabled: false, active: true }, NETWORK).hint).toContain(
        'still runs',
      );
      expect(shown({ ...TREL, peers: 0 }, NETWORK).hint).toContain('avahi-browse -rt _trel._udp');
    });
    describe('where', () => {
      it('one network, or the network not read: the Ethernet port', () => {
        expect(shown(TREL, NETWORK).where).toBe('On Ethernet port');
        expect(shown(TREL, null).where).toBe('On Ethernet port');
      });
      it('two networks: the one with the Thread backbone, by its tag', () => {
        expect(shown(TREL, NET_SPLIT_TRIAL).where).toBe('On VLAN 20');
        expect(shown(TREL, NET_ISSUE83).where).toBe('On VLAN 20');
        expect(shown(TREL, NET_BACKBONE_UNTAGGED).where).toBe('On the untagged network');
      });
    });
    it('unread counters are dashes, large ones grouped', () => {
      const v = shown({ ...TREL, peers: null, tx_packets: 1234567 }, NETWORK);
      expect([v.peers, v.tx]).toEqual(['-', `1${NNBSP}234${NNBSP}567`]);
    });
    it('peers of other networks are counted beside the peers', () => {
      expect(shown(TREL_TWO_NETWORKS, NETWORK)).toMatchObject({
        peers: '1',
        peersOther: '+ 1 peer of another network',
      });
      expect(shown({ ...TREL, peers_other: 2 }, NETWORK).peersOther).toBe(
        '+ 2 peers of other networks',
      );
      expect(shown({ ...TREL, peers_other: 0 }, NETWORK).peersOther).toBe('');
    });
  });

  describe('trelPeerView', () => {
    it('marks this network, another network and an unknown one', () => {
      const [a] = TREL.peer_list;
      expect(trelPeerView(a as never)).toMatchObject({
        panId: 'adf0d025c4b51f00',
        network: 'this',
        tone: 'ok',
      });
      expect(trelPeerView({ ...(a as object), same_network: false } as never)).toMatchObject({
        network: 'other',
        tone: 'bad',
      });
      expect(
        trelPeerView({ ...(a as object), same_network: undefined, ext_pan_id: '' } as never),
      ).toMatchObject({
        panId: '-',
        network: '-',
        tone: 'plain',
      });
    });
  });
});
