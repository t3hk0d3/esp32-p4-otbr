import { describe, expect, it } from 'vitest';
import type { DeviceStatus } from '../../../src/api/types';
import {
  addressRows,
  confirmQuestion,
  currentNetwork,
  formActionText,
  formBody,
  haFacts,
  identifierRows,
  joinActionText,
  joinBody,
  joined,
  joinedLine,
  maskPskc,
  networkRows,
  randomNetwork,
  replaceQuestion,
  scanRows,
  scanSummary,
  validateForm,
  validateJoinKey,
} from '../../../src/pages/network/logic';
import { ISSUE83 } from './fixtures';

const STATUS: DeviceStatus = {
  mode: 'BR_RUNNING',
  app: { version: '0.7.0', slot: 0 },
  zigbee_channel: null,
  otbr_channel: 'builtin-c6',
  thread: {
    role: 'leader',
    network_name: 'MyHome',
    channel: 15,
    pan_id: '0x1a2b',
    ext_pan_id: '5965b57e30c0def4',
  },
};
const onThread = (thread: DeviceStatus['thread']): DeviceStatus => ({ ...STATUS, thread });
const FORM = {
  networkName: 'MyHome',
  networkKey: '00112233445566778899aabbccddeeff',
  panId: '0x1a2b',
  channel: '15',
  extPanId: '5965b57e30c0def4',
};
const PROPS = {
  'Network:Name': 'MyHome',
  'Thread:Role': 'leader',
  'RCP:Channel': '15',
  'RCP:TxPower': '8 dBm',
  'Network:PANID': '0x1a2b',
  'Network:XPANID': '5965b57e30c0def4',
  'Network:PartitionID': '1234567',
  'OpenThread:Version': 'openthread-esp32/abc',
  'RCP:EUI64': 'd885acfffef9cb4c',
  'Network:BorderAgentID': '0011223344556677',
  'OpenThread:PSKc': 'ffeeddccbbaa99887766554433221100',
  'IPv6:RoutingLocalAddress': 'fd11:22:33:0:0:ff:fe00:7800',
};
const values = (rows: { label: string; value: string }[]) =>
  Object.fromEntries(rows.map((r) => [r.label, r.value]));

describe('network.logic', () => {
  describe('currentNetwork', () => {
    describe('On a running network', () => {
      it('gives its name, channel and PAN ID', () => {
        expect(currentNetwork(STATUS)).toEqual({ name: 'MyHome', channel: 15, panId: '0x1a2b' });
      });
    });

    describe('On a role without a dataset', () => {
      it('gives null', () => {
        expect(
          currentNetwork(
            onThread({
              role: 'disabled',
              network_name: null,
              channel: null,
              pan_id: null,
              ext_pan_id: null,
            }),
          ),
        ).toBeNull();
      });
    });

    describe('On thread null, partial, or no status', () => {
      it('says the network could not be read', () => {
        expect(currentNetwork(onThread(null))).toEqual({ unknown: true });
        expect(
          currentNetwork(
            onThread({
              role: null,
              network_name: null,
              channel: null,
              pan_id: null,
              ext_pan_id: null,
              partial: true,
            }),
          ),
        ).toEqual({ unknown: true });
        expect(currentNetwork(null)).toEqual({ unknown: true });
      });
    });
  });

  describe('replaceQuestion', () => {
    it('asks plainly while the board is on no network', () => {
      expect(replaceQuestion('Form the network MyHome on channel 15', null)).toBe(
        'Form the network MyHome on channel 15?',
      );
    });

    it('names the network that is replaced', () => {
      expect(
        replaceQuestion('Join Other on channel 20', {
          name: 'MyHome',
          channel: 15,
          panId: '0x1a2b',
        }),
      ).toBe(
        'This board is on the network MyHome (channel 15). It is replaced, and every device on it has to be joined again. Join Other on channel 20?',
      );
    });

    it('says so when the network could not be read', () => {
      expect(replaceQuestion('Join Other on channel 20', { unknown: true })).toBe(
        'The network this board is on could not be read; it is replaced, and every device on it has to be joined again. Join Other on channel 20?',
      );
    });
  });

  describe('confirmQuestion', () => {
    const target = { name: 'Other', channel: 20, panId: '0xbeef' };

    it('asks to join while the board is on no network', () => {
      expect(confirmQuestion(target, null)).toBe('Join Other (channel 20, PAN 0xbeef)?');
    });

    it('names both networks', () => {
      expect(confirmQuestion(target, { name: 'MyHome', channel: 15, panId: '0x1a2b' })).toBe(
        'This board is on MyHome (channel 15, PAN 0x1a2b). That network is replaced by Other (channel 20, PAN 0xbeef). Continue?',
      );
    });

    it('says so when the network could not be read', () => {
      expect(confirmQuestion(target, { unknown: true })).toBe(
        'The network this board is on could not be read; it is replaced by Other (channel 20, PAN 0xbeef). Continue?',
      );
    });
  });

  describe('action texts', () => {
    it('name the network and channel', () => {
      expect(joinActionText({ name: 'Other', channel: 20 })).toBe('Join Other on channel 20');
      expect(joinActionText({ name: '', channel: 20 })).toBe('Join the network on channel 20');
      expect(formActionText(FORM)).toBe('Form the network MyHome on channel 15');
    });
  });

  describe('validateForm', () => {
    const problems = (change: Partial<typeof FORM>) => validateForm({ ...FORM, ...change });

    it('accepts a valid form', () => {
      expect(validateForm(FORM)).toEqual([]);
    });

    it.each([
      [{ networkName: '   ' }, 'networkName', 'Network name: 1 to 16 bytes.'],
      [{ networkName: 'a'.repeat(17) }, 'networkName', 'Network name: 1 to 16 bytes.'],
      [{ networkName: 'ééééééééé' }, 'networkName', 'Network name: 1 to 16 bytes.'],
      [{ networkKey: '0011' }, 'networkKey', 'Network key: 32 hex characters.'],
      [
        { networkKey: 'zz112233445566778899aabbccddeeff' },
        'networkKey',
        'Network key: 32 hex characters.',
      ],
      [{ panId: '1a2b' }, 'panId', 'PAN ID: 0x0000 to 0xfffe, with the 0x prefix.'],
      [{ panId: '0xffff' }, 'panId', 'PAN ID: 0x0000 to 0xfffe, with the 0x prefix.'],
      [{ panId: '0x12345' }, 'panId', 'PAN ID: 0x0000 to 0xfffe, with the 0x prefix.'],
      [{ channel: '10' }, 'channel', 'Channel: 11 to 26.'],
      [{ channel: '27' }, 'channel', 'Channel: 11 to 26.'],
      [{ channel: 'x' }, 'channel', 'Channel: 11 to 26.'],
      [{ extPanId: '5965' }, 'extPanId', 'Extended PAN ID: 16 hex characters.'],
    ])('refuses %j', (change, field, text) => {
      expect(problems(change)).toEqual([{ field, text }]);
    });

    it('accepts 16 bytes of multi-byte characters, upper-case hex and a short PAN ID', () => {
      expect(problems({ networkName: 'éééééééé' })).toEqual([]);
      expect(problems({ networkKey: FORM.networkKey.toUpperCase(), panId: '0x1' })).toEqual([]);
    });

    it('lists every problem in field order', () => {
      expect(problems({ networkName: '', channel: '5', extPanId: '' }).map((p) => p.field)).toEqual(
        ['networkName', 'channel', 'extPanId'],
      );
    });

    it('has no passphrase, prefix or default route field', () => {
      expect(Object.keys(FORM)).toEqual([
        'networkName',
        'networkKey',
        'panId',
        'channel',
        'extPanId',
      ]);
      expect(Object.keys(formBody(FORM))).toEqual([
        'networkName',
        'networkKey',
        'panId',
        'channel',
        'extPanId',
      ]);
    });
  });

  describe('formBody', () => {
    it('sends the channel as a number and trims all but the name', () => {
      expect(
        formBody({
          networkName: ' My Home ',
          networkKey: ` ${FORM.networkKey} `,
          panId: ' 0x1a2b ',
          channel: ' 26 ',
          extPanId: ` ${FORM.extPanId} `,
        }),
      ).toEqual({
        networkName: ' My Home ',
        networkKey: FORM.networkKey,
        panId: '0x1a2b',
        channel: 26,
        extPanId: FORM.extPanId,
      });
    });
  });

  describe('randomNetwork', () => {
    const counting = () => {
      let next = 0;
      return (n: number) => Uint8Array.from({ length: n }, () => next++ & 0xff);
    };

    it('gives a valid name, key, PAN ID and extended PAN ID from the bytes it draws', () => {
      const r = randomNetwork(counting());
      expect(r).toEqual({
        panId: '0x0001',
        networkName: 'Thread-0203',
        networkKey: '0405060708090a0b0c0d0e0f10111213',
        extPanId: '1415161718191a1b',
      });
      expect(validateForm({ ...r, channel: '15' })).toEqual([]);
    });

    it('never gives the broadcast PAN ID', () => {
      expect(randomNetwork((n) => new Uint8Array(n).fill(0xff)).panId).toBe('0xfffe');
    });
  });

  describe('validateJoinKey and joinBody', () => {
    it('wants 32 hex characters', () => {
      expect(validateJoinKey('')).toBe('The network key has 32 hex characters.');
      expect(validateJoinKey('0'.repeat(31))).toBe('The network key has 32 hex characters.');
      expect(validateJoinKey('g'.repeat(32))).toBe('The network key has 32 hex characters.');
      expect(validateJoinKey(` ${FORM.networkKey.toUpperCase()} `)).toBeNull();
    });

    it('sends the four keys the board asks for', () => {
      expect(joinBody(3, ` ${FORM.networkKey} `)).toEqual({
        index: 3,
        credentialType: 'networkKeyType',
        networkKey: FORM.networkKey,
        pskd: '',
      });
    });
  });

  describe('scanRows and scanSummary', () => {
    it('shows name, channel, PAN ID, extended PAN ID and signal', () => {
      expect(
        scanRows([
          {
            id: 1,
            nn: 'Other',
            ch: 20,
            pi: '0xbeef',
            ep: 'dead00beef00cafe',
            ri: -61,
            ha: 'x',
            li: 3,
          },
        ]),
      ).toEqual([
        {
          id: 1,
          name: 'Other',
          channel: 20,
          panId: '0xbeef',
          extPanId: 'dead00beef00cafe',
          signal: '-61 dBm',
        },
      ]);
      expect(scanRows(null)).toEqual([]);
    });

    it('counts the networks', () => {
      expect(scanSummary(0)).toBe('Found 0 network(s)');
      expect(scanSummary(3)).toBe('Found 3 network(s)');
    });
  });

  describe('networkRows, identifierRows and joined', () => {
    it('show the properties, with the RLOC16 from the routing locator', () => {
      expect(values(networkRows(PROPS))).toEqual({
        Name: 'MyHome',
        Role: 'leader',
        RLOC16: '0x7800',
        Channel: '15',
        'TX power': '8 dBm',
        'PAN ID': '0x1a2b',
        'Extended PAN ID': '5965b57e30c0def4',
        'Partition ID': '1234567',
      });
      expect(values(identifierRows(PROPS))).toEqual({
        'IEEE EUI-64': 'd885acfffef9cb4c',
        'Border Agent ID': '0011223344556677',
        RLOC: 'fd11:22:33:0:0:ff:fe00:7800',
        OpenThread: 'openthread-esp32/abc',
      });
    });

    it('show dashes for what is missing or empty', () => {
      expect(new Set(Object.values(values(networkRows({ 'Network:Name': '' }))))).toEqual(
        new Set(['-']),
      );
      expect(new Set(Object.values(values(identifierRows(null))))).toEqual(new Set(['-']));
    });

    it('pads a short locator group and refuses what is no group', () => {
      const rloc16 = (a: string) => values(networkRows({ 'IPv6:RoutingLocalAddress': a })).RLOC16;
      expect(rloc16('fd00::ff:fe00:c01')).toBe('0x0c01');
      expect(rloc16('fd00::ff:fe00:0')).toBe('0x0000');
      expect(rloc16('::')).toBe('-');
      expect(rloc16('fd00::12345')).toBe('-');
    });

    it('joined is true for child, router and leader only', () => {
      expect(joined({ 'Thread:Role': 'router' })).toBe(true);
      expect(joined({ 'Thread:Role': 'detached' })).toBe(false);
      expect(joined({ 'Thread:Role': 'disabled' })).toBe(false);
      expect(joined({})).toBe(false);
      expect(joined(null)).toBe(false);
    });
  });

  describe('maskPskc', () => {
    it('shows eight dots whatever the length, the value when shown, and a dash for none', () => {
      expect(maskPskc(PROPS['OpenThread:PSKc'], false)).toBe('••••••••');
      expect(maskPskc('ab', false)).toBe('••••••••');
      expect(maskPskc(PROPS['OpenThread:PSKc'], true)).toBe(PROPS['OpenThread:PSKc']);
      expect(maskPskc('-', false)).toBe('-');
      expect(maskPskc(undefined, true)).toBe('-');
    });
  });

  describe('addressRows', () => {
    it('shows address with prefix length, origin and state', () => {
      expect(
        addressRows([
          { address: 'fd11::1', prefixLength: 64, origin: 'slaac', preferred: true },
          { address: 'fe80::1', prefixLength: 64, origin: 'manual', preferred: false },
        ]),
      ).toEqual([
        { address: 'fd11::1', text: 'fd11::1/64', origin: 'slaac', state: 'preferred' },
        { address: 'fe80::1', text: 'fe80::1/64', origin: 'manual', state: 'deprecated' },
      ]);
      expect(addressRows(null)).toEqual([]);
    });
  });

  describe('joinedLine', () => {
    it('names the network and the role', () => {
      expect(joinedLine('MyHome', STATUS, 'router')).toBe('Joined MyHome as router.');
    });

    it('says so when the board is on another network than the one asked for', () => {
      expect(joinedLine('Other', STATUS, 'leader')).toBe(
        'The board is leader on MyHome, not on Other.',
      );
    });

    it('names only the role while the network name is not known', () => {
      expect(joinedLine('Other', onThread(null), 'child')).toBe('Joined as child.');
      expect(joinedLine(null, STATUS, 'child')).toBe('Joined MyHome as child.');
    });
  });

  describe('haFacts', () => {
    const names = { hostname_live: 'esp-otbr-d2cafc' } as never;

    it('names the mDNS host and the Ethernet port in single mode', () => {
      expect(haFacts({ mode: 'single' } as never, names)).toEqual({
        mdns: 'esp-otbr-d2cafc.local',
        iface: 'Ethernet port',
      });
    });

    it('names the Thread backbone and its VLAN in split mode', () => {
      const split = { mode: 'split', interfaces: [{ name: 'thread_bb', vlan: 20 }] } as never;
      expect(haFacts(split, names).iface).toBe('Thread backbone (VLAN 20)');
      expect(haFacts({ mode: 'split', interfaces: [] } as never, names).iface).toBe(
        'Thread backbone (VLAN ?)',
      );
    });

    it('says None when no network carries Thread management', () => {
      const none = {
        mode: 'split',
        interfaces: [
          { name: 'mgmt', vlan: 10, roles: ['admin'] },
          { name: 'thread_bb', vlan: 20, roles: ['thread-backbone'] },
        ],
      } as never;
      expect(haFacts(none, names).iface).toBe('None');
    });

    it('names the VLAN with Thread management, its tag and its IPv4 source (issue 83)', () => {
      expect(haFacts(ISSUE83, names).iface).toBe(
        'Untagged, with Thread management (IPv4 from DHCP)',
      );
      const tagged = {
        ...ISSUE83,
        active: {
          vlans: [
            { vlan: 10, ipv4: { dhcp: false }, roles: ['admin'] },
            { vlan: 20, ipv4: { dhcp: false }, roles: ['thread-mgmt', 'thread-backbone'] },
          ],
        },
        interfaces: [
          { name: 'mgmt', vlan: 10, roles: ['admin'] },
          { name: 'thread_bb', vlan: 20, roles: ['thread-mgmt', 'thread-backbone'] },
        ],
      } as never;
      expect(haFacts(tagged, names).iface).toBe('Thread backbone (VLAN 20)');
    });

    it('names a carrier with Admin, Thread management and the backbone by its tag, as the Overview does', () => {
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
      expect(haFacts(net, names).iface).toBe('VLAN 20, with Thread management (IPv4 static)');
    });

    it('leaves the source out when the stored config does not say', () => {
      const bare = { ...ISSUE83, active: null } as never;
      expect(haFacts(bare, names).iface).toBe('Untagged, with Thread management');
    });

    it('shows a dash and the Ethernet port while nothing was read', () => {
      expect(haFacts(null, null)).toEqual({ mdns: '-', iface: 'Ethernet port' });
    });
  });
});
