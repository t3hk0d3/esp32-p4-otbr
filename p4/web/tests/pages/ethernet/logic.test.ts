import { describe, expect, it } from 'vitest';
import type { TrelStatus } from '../../../src/api/types';
import {
  changes,
  draftFromConfig,
  ipText,
  ipv4Valid,
  maskToPrefix,
  maskValid,
  networkConfig,
  parseCidr,
  preferenceParts,
  prefixToMask,
  reachText,
  requestBody,
  taggedVlans,
  trelOnly,
  trelPeerView,
  trelView,
  validate,
  vlanText,
} from '../../../src/pages/ethernet/logic';
import { draft, SPLIT_CFG, TREL, TREL_TWO_NETWORKS } from './fixtures';

const NNBSP = ' ';
/** The TREL card of a status that has one. */
function shown(...args: Parameters<typeof trelView>) {
  const v = trelView(...args);
  if (!v.available) throw new Error('no card');
  return v;
}

const one = (d: ReturnType<typeof draft>) => validate(d);
const allErrors = (d: ReturnType<typeof draft>) => {
  const v = validate(d);
  return [...v.ifaces.single, ...v.ifaces.mgmt, ...v.ifaces.thread_bb, ...v.global];
};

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
    it('reads a split config', () => {
      const d = draftFromConfig(SPLIT_CFG);
      expect(d.mode).toBe('split');
      expect(d.mgmt).toEqual({ tagged: true, vlan: '10', dhcp: true, cidr: '', gw: '', dns: '' });
      expect(d.thread_bb).toEqual({
        tagged: true,
        vlan: '20',
        dhcp: false,
        cidr: '192.168.20.2/24',
        gw: '192.168.20.1',
        dns: '',
      });
      expect(d.single).toEqual({ tagged: false, vlan: '', dhcp: true, cidr: '', gw: '', dns: '' });
    });
    it('no config is single untagged DHCP', () => {
      expect(draftFromConfig(null)).toEqual(
        draft('single', { mgmt: { vlan: '' }, thread_bb: { vlan: '' } }),
      );
    });
    it('0.0.0.0 is unset; a missing trel means on; trel false is off', () => {
      const d = draftFromConfig({
        mode: 'single',
        single: {
          vlan: 0,
          ipv4: {
            dhcp: false,
            addr: '10.0.0.2',
            mask: '255.255.255.0',
            gw: '0.0.0.0',
            dns: '0.0.0.0',
          },
        },
      });
      expect([d.single.gw, d.single.dns, d.trel]).toEqual(['', '', true]);
      expect(
        draftFromConfig({ mode: 'single', single: { vlan: 0, ipv4: { dhcp: true } }, trel: false })
          .trel,
      ).toBe(false);
    });
  });

  describe('validate', () => {
    it('a valid draft has no errors', () => {
      expect(validate(draft('split'))).toEqual({
        ifaces: { single: [], mgmt: [], thread_bb: [] },
        global: [],
        count: 0,
      });
    });
    it.each(['', '0', '4095', '1.5', 'x'])('tagged VLAN %j is an interface error', (vlan) => {
      const v = one(draft('single', { single: { tagged: true, vlan } }));
      expect(v.count).toBe(1);
      expect(v.ifaces.single[0]).toBe('Enter a VLAN ID from 1 to 4094.');
    });
    it.each(['1', '4094', '010'])('VLAN %s is accepted', (vlan) => {
      expect(one(draft('single', { single: { tagged: true, vlan } })).count).toBe(0);
    });
    it.each(['', '10.0.0.2', '10.0.0.256/24', '10.0.0.2/40'])('static %j needs a CIDR', (cidr) => {
      expect(allErrors(draft('single', { single: { dhcp: false, cidr } }))).toEqual([
        'Enter the address with its prefix length, for example 192.168.1.10/24.',
      ]);
    });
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
      ['192.168.01.5/24', 'Enter the address with its prefix length, for example 192.168.1.10/24.'],
    ])('address %s the board refuses is an error', (cidr, text) => {
      expect(allErrors(draft('single', { single: { dhcp: false, cidr } }))).toEqual([text]);
    });
    it.each(['192.168.2.1', '192.168.1.10', '192.168.1.0', '192.168.1.255', '127.0.0.1'])(
      'gateway %s the board refuses is an error',
      (gw) => {
        expect(
          allErrors(draft('single', { single: { dhcp: false, cidr: '192.168.1.10/24', gw } })),
        ).toEqual(['The gateway must be another host address in the same subnet.']);
      },
    );
    it('a gateway in the subnet is accepted; 0.0.0.0 gateway or DNS is unset', () => {
      const ok = (o: object) =>
        allErrors(draft('single', { single: { dhcp: false, cidr: '192.168.1.10/24', ...o } }));
      expect(ok({ gw: '192.168.1.1' })).toEqual([]);
      expect(ok({ gw: '0.0.0.0' })).toEqual([]);
      expect(ok({ dns: '0.0.0.0' })).toEqual([]);
    });
    it('bad gateway or DNS text is an error', () => {
      const e = (o: object) =>
        allErrors(draft('single', { single: { dhcp: false, cidr: '10.0.0.2/24', ...o } }));
      expect(e({ gw: '10.0.0.999' })).toEqual(['The gateway is not an IPv4 address.']);
      expect(e({ dns: '10.0.0.999' })).toEqual(['The DNS server is not an IPv4 address.']);
      expect(e({ dns: '224.0.0.1' })).toEqual(['The DNS server is not a usable address.']);
    });
    it('errors of the other mode are ignored', () => {
      expect(one(draft('single', { mgmt: { vlan: 'x' } })).count).toBe(0);
    });
    it('split global rules', () => {
      expect(
        one(draft('split', { mgmt: { tagged: false }, thread_bb: { tagged: false } })).global,
      ).toEqual(['Only one of the two interfaces can be untagged.']);
      expect(one(draft('split', { mgmt: { vlan: '20' } })).global).toEqual([
        'Management and Thread backbone need different VLAN IDs.',
      ]);
      expect(
        one(draft('split', { mgmt: { vlan: '010' }, thread_bb: { vlan: '10' } })).global,
      ).toEqual(['Management and Thread backbone need different VLAN IDs.']);
      expect(one(draft('split', { mgmt: { tagged: false } })).count).toBe(0);
      expect(
        one(
          draft('split', {
            mgmt: { dhcp: false, cidr: '10.0.0.2/24' },
            thread_bb: { dhcp: false, cidr: '10.0.0.3/24' },
          }),
        ).global,
      ).toEqual(['Management and Thread backbone cannot be in the same subnet.']);
    });
  });

  describe('changes', () => {
    it('none against the same draft; a leading zero is no change', () => {
      expect(changes(draft('single'), draft('single'))).toEqual([]);
      expect(changes(draft('split'), draft('split', { mgmt: { vlan: '010' } }))).toEqual([]);
    });
    it('switching to split lists setup, VLAN and IPv4 rows', () => {
      const to = draft('split', {
        thread_bb: { dhcp: false, cidr: '192.168.20.2/24', gw: '192.168.20.1' },
      });
      expect(changes(draft('single'), to)).toEqual([
        { what: 'Setup', from: 'Single port', to: 'Split management and Thread' },
        { what: 'Management VLAN', from: 'Not in use', to: 'VLAN 10' },
        { what: 'Management IPv4', from: 'Not in use', to: 'Automatic (DHCP)' },
        { what: 'Thread backbone VLAN', from: 'Not in use', to: 'VLAN 20' },
        {
          what: 'Thread backbone IPv4',
          from: 'Not in use',
          to: 'Static 192.168.20.2/24, gateway 192.168.20.1',
        },
      ]);
    });
    it('one field change is one row; TREL is a row', () => {
      expect(
        changes(draft('single'), draft('single', { single: { dhcp: false, cidr: '10.0.0.2/24' } })),
      ).toEqual([
        { what: 'Ethernet port IPv4', from: 'Automatic (DHCP)', to: 'Static 10.0.0.2/24' },
      ]);
      expect(changes(draft('single'), draft('single', {}, false))).toEqual([
        { what: 'TREL (Thread over Ethernet)', from: 'On', to: 'Off' },
      ]);
    });
  });

  describe('trelOnly', () => {
    it('is true only when TREL is the one change', () => {
      expect(trelOnly(draft('single'), draft('single', {}, false))).toBe(true);
      expect(
        trelOnly(draft('single'), draft('single', { single: { tagged: true, vlan: '5' } }, false)),
      ).toBe(false);
      expect(trelOnly(draft('single'), draft('single'))).toBe(false);
    });
  });

  describe('requestBody and networkConfig', () => {
    it('has the API shape with a mask, without empty gateway', () => {
      expect(
        requestBody(
          draft('split', { thread_bb: { dhcp: false, cidr: '10.0.0.2/24', dns: '10.0.0.1' } }),
        ),
      ).toEqual({
        mode: 'split',
        mgmt: { vlan: 10, ipv4: { dhcp: true } },
        thread_bb: {
          vlan: 20,
          ipv4: { dhcp: false, addr: '10.0.0.2', mask: '255.255.255.0', dns: '10.0.0.1' },
        },
        trel: true,
      });
    });
    it('single untagged DHCP; trel carried', () => {
      expect(requestBody(draft('single', {}, false))).toEqual({
        mode: 'single',
        single: { vlan: 0, ipv4: { dhcp: true } },
        trel: false,
      });
    });
    it('refuses equal VLANs, bad addresses, bad masks and an unknown mode', () => {
      const iface = (o: object) => ({
        vlan: '10',
        dhcp: false,
        addr: '10.0.0.1',
        mask: '255.255.255.0',
        gw: '',
        dns: '',
        ...o,
      });
      expect(() => networkConfig({ mode: 'split', mgmt: iface({}), thread_bb: iface({}) })).toThrow(
        /different VLAN/,
      );
      for (const addr of ['10.0.0', '10.0.0.256', 'a.b.c.d', '10.0.0.1.5', '10..0.1', '1e1.0.0.1'])
        expect(() => networkConfig({ mode: 'single', single: iface({ addr }) })).toThrow(/address/);
      for (const mask of ['255.0.255.0', '0.0.0.0', '255.255.255', '255.255.255.1', '256.0.0.0'])
        expect(() => networkConfig({ mode: 'single', single: iface({ mask }) })).toThrow(/netmask/);
      expect(() => networkConfig({ mode: 'x' })).toThrow('Choose a setup.');
    });
  });

  describe('reachText and taggedVlans', () => {
    it('names where to open the page', () => {
      expect(reachText(draft('split', { mgmt: { dhcp: false, cidr: '192.168.10.5/24' } }))).toBe(
        'http://192.168.10.5',
      );
      expect(reachText(draft('single'))).toBe('the address your DHCP server gives the board');
      expect(reachText(draft('split'))).toBe(
        'the address the DHCP server on VLAN 10 gives the board',
      );
      expect(reachText(draft('split', { mgmt: { tagged: false } }))).toBe(
        'the address the DHCP server of the untagged network gives the board',
      );
    });
    it('lists the tagged VLANs of the draft mode', () => {
      expect(taggedVlans(draft('split'))).toEqual(['10', '20']);
      expect(taggedVlans(draft('single'))).toEqual([]);
    });
  });

  describe('vlanText and ipText', () => {
    it('reads the draft', () => {
      expect(vlanText({ tagged: true, vlan: '010', dhcp: true, cidr: '', gw: '', dns: '' })).toBe(
        'VLAN 10',
      );
      expect(vlanText({ tagged: true, vlan: ' x ', dhcp: true, cidr: '', gw: '', dns: '' })).toBe(
        'VLAN x',
      );
      expect(vlanText({ tagged: false, vlan: '', dhcp: true, cidr: '', gw: '', dns: '' })).toBe(
        'Untagged',
      );
      expect(
        ipText({
          tagged: false,
          vlan: '',
          dhcp: false,
          cidr: '10.0.0.2/24',
          gw: '10.0.0.1',
          dns: '10.0.0.1',
        }),
      ).toBe('Static 10.0.0.2/24, gateway 10.0.0.1, DNS 10.0.0.1');
    });
  });

  describe('trelView', () => {
    it('no TREL object means no card', () => {
      expect(trelView(null, 'single').available).toBe(false);
      expect(trelView(undefined, 'single').available).toBe(false);
    });
    it.each([
      [{ enabled: false, active: false, peers: 0 }, 'Off', 'plain'],
      [{ enabled: true, active: null, peers: null }, 'Unknown', 'warn'],
      [{ enabled: true, active: false, peers: 0 }, 'Waiting for Thread', 'warn'],
      [{ enabled: true, active: true, peers: 1 }, 'Active', 'ok'],
    ])('%j names the state', (t, chip, tone) => {
      const v = shown({ ...TREL, ...t } as TrelStatus, 'single');
      expect([v.chip, v.tone]).toEqual([chip, tone]);
    });
    it('off while still running says so; active without peers explains how to check', () => {
      expect(shown({ ...TREL, enabled: false, active: true }, 'single').hint).toContain(
        'still runs',
      );
      expect(shown({ ...TREL, peers: 0 }, 'single').hint).toContain('avahi-browse -rt _trel._udp');
    });
    it('where names the interface of the running mode', () => {
      expect(shown(TREL, 'split').where).toBe('On Thread backbone');
      expect(shown(TREL, 'single').where).toBe('On Ethernet port');
    });
    it('unread counters are dashes, large ones grouped', () => {
      const v = shown({ ...TREL, peers: null, tx_packets: 1234567 }, 'single');
      expect([v.peers, v.tx]).toEqual(['-', `1${NNBSP}234${NNBSP}567`]);
    });
    it('peers of other networks are counted beside the peers', () => {
      expect(shown(TREL_TWO_NETWORKS, 'single')).toMatchObject({
        peers: '1',
        peersOther: '+ 1 peer of another network',
      });
      expect(shown({ ...TREL, peers_other: 2 }, 'single').peersOther).toBe(
        '+ 2 peers of other networks',
      );
      expect(shown({ ...TREL, peers_other: 0 }, 'single').peersOther).toBe('');
    });
  });

  describe('trelPeerView and preferenceParts', () => {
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
    it('reads both radios and marks a low TREL', () => {
      expect(preferenceParts({ ieee802154: 230, trel: 55 })).toEqual([
        { text: '15.4 90%', low: false },
        { text: ' · ', low: false },
        { text: 'TREL ', low: false },
        { text: '22%', low: true },
      ]);
      expect(preferenceParts(null)).toEqual([]);
      expect(
        preferenceParts({ ieee802154: null, trel: 255 })
          .map((p) => p.text)
          .join(''),
      ).toBe('TREL 100%');
    });
  });
});
