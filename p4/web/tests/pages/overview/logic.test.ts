import { describe, expect, it } from 'vitest';
import type { DeviceNetwork } from '../../../src/api/types';
import {
  boardRow,
  haView,
  liveGroups,
  type OverviewData,
  overviewPanels,
  type PanelView,
  radiosView,
  roleLine,
  rowValue,
  snifferText,
} from '../../../src/pages/overview/logic';
import {
  channels,
  DIAG,
  data,
  ISSUE83,
  type NAMES,
  NETWORK,
  NOTHING,
  ROUTING,
  STATUS,
  st,
  topology,
  UPDATE,
  ZIGBEE,
} from './fixtures';

const HOST = 'board.lan';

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

function panel(d: OverviewData, id: PanelView['id']): PanelView | undefined {
  return overviewPanels(d, HOST).find((p) => p.id === id);
}

function value(p: PanelView | undefined, label: string): string | undefined {
  return p?.rows.find((r) => r.label === label)?.value;
}

/** Every text a panel shows, for "no undefined or NaN" checks. */
function texts(p: PanelView): string[] {
  return [
    p.title,
    ...p.rows.flatMap((r) => [r.label, r.value]),
    p.copy?.value ?? '',
    p.copy?.label ?? '',
    p.off?.text ?? '',
  ];
}

describe('overview', () => {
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

    describe('on nothing read yet', () => {
      it('gives no URL and no name', () => {
        const v = haView(NOTHING);
        expect([v.url, v.shownAs]).toEqual([null, null]);
      });
    });
  });

  describe('radiosView', () => {
    describe('on the C6 and a present USB channel', () => {
      it('gives the two slots with their mode words', () => {
        expect(radiosView(channels('otbr', ['usb-1', 'ziggurat']))).toEqual([
          { slot: 'ESP32-C6 (built-in)', mode: 'Thread' },
          { slot: 'USB radio', mode: 'Zigbee' },
        ]);
      });
    });

    describe('on each mode', () => {
      for (const [mode, word] of [
        ['rcp-proxy', 'RCP proxy'],
        ['off', 'Off'],
        ['otbr', 'Thread'],
      ]) {
        it(`reads ${mode} as "${word}"`, () => {
          expect(radiosView(channels('otbr', ['usb-1', mode as string]))[1]?.mode).toBe(word);
        });
      }
    });

    describe('on the C6 listed as unavailable', () => {
      it('reads "Unavailable", not the API word', () => {
        expect(radiosView(channels('unavailable'))[0]).toEqual({
          slot: 'ESP32-C6 (built-in)',
          mode: 'Unavailable',
        });
      });
    });

    describe('on no USB channel, or only one in mode unavailable', () => {
      it('reads "Not connected" for the USB row', () => {
        expect(radiosView(channels())[1]?.mode).toBe('Not connected');
        expect(radiosView(channels('otbr', ['usb-1', 'unavailable']))[1]?.mode).toBe(
          'Not connected',
        );
      });
    });

    describe('on two USB channels, the first unavailable', () => {
      it('shows the first present one', () => {
        const c = channels('otbr', ['usb-a', 'unavailable'], ['usb-b', 'rcp-proxy']);
        expect(radiosView(c)[1]?.mode).toBe('RCP proxy');
      });
    });

    describe('on an ESP32-C5 board', () => {
      it('names the built-in radio by its channel label', () => {
        const c = channels('otbr');
        c.channels = c.channels.map((x) => ({
          ...x,
          id: 'builtin-c5',
          label: 'ESP32-C5 (built-in)',
        }));
        expect(radiosView(c)[0]).toEqual({ slot: 'ESP32-C5 (built-in)', mode: 'Thread' });
      });
    });

    describe('on a standby dongle listed before the open one', () => {
      it('shows the open one', () => {
        const c = channels('off', ['usb-a', 'off'], ['usb-b', 'otbr']);
        c.channels = c.channels.map((x) => ({ ...x, open: x.id === 'usb-b' }));
        expect(radiosView(c)[1]?.mode).toBe('Thread');
      });
    });

    describe('on channels not read', () => {
      it('gives both rows as "-"', () => {
        expect(radiosView(null)).toEqual([
          { slot: 'ESP32-C6 (built-in)', mode: '-' },
          { slot: 'USB radio', mode: '-' },
        ]);
      });
    });
  });

  describe('snifferText', () => {
    describe('on an active capture', () => {
      it('names the channel, the frames and the drops', () => {
        expect(snifferText({ active: true, channel: 15, frames: 9, drops: 1 })).toEqual({
          state: 'Capturing on channel 15',
          detail: '9 frames, 1 dropped',
        });
      });

      it('says "Capturing" without a channel, never "channel undefined"', () => {
        const v = snifferText({ active: true, frames: 2, drops: 0 });
        expect(v.state).toBe('Capturing');
        expect(`${v.state} ${v.detail}`).not.toMatch(/undefined|NaN|null/);
      });
    });

    describe('on idle after a capture', () => {
      it('counts the last capture', () => {
        expect(snifferText({ active: false, frames: 3912, drops: 0 })).toEqual({
          state: 'Idle',
          detail: 'Last capture: 3912 frames, 0 dropped',
        });
      });
    });

    describe('on idle without a capture since boot', () => {
      it('says so', () => {
        expect(snifferText({ active: false, frames: 0, drops: 0 })).toEqual({
          state: 'Idle',
          detail: 'No capture since boot',
        });
      });
    });

    describe('on a capture ended by a radio fault', () => {
      it('says the radio fault ended it', () => {
        expect(
          snifferText({ active: false, ended_by_fault: true, frames: 3, drops: 0 }).detail,
        ).toContain('radio fault');
      });
    });
  });

  describe('roleLine', () => {
    describe('on a router of a named network with a channel', () => {
      it('names role, network and channel', () => {
        expect(roleLine(STATUS.thread)).toBe('Router of ha-thread-bbc1 on channel 15');
      });
    });

    describe('on a leader with channel 0 (no dataset read)', () => {
      it('leaves the channel out', () => {
        const t = { ...STATUS.thread, role: 'leader', channel: 0 } as typeof STATUS.thread;
        expect(roleLine(t)).toBe('Leader of ha-thread-bbc1');
      });
    });

    describe('on no network name', () => {
      it('gives the role alone', () => {
        const t = { ...STATUS.thread, network_name: null, channel: null } as typeof STATUS.thread;
        expect(roleLine(t)).toBe('Router');
      });
    });

    describe('on disabled, detached, an unknown role, partial or no thread', () => {
      it('gives ""', () => {
        const base = STATUS.thread as NonNullable<typeof STATUS.thread>;
        expect(roleLine({ ...base, role: 'disabled' })).toBe('');
        expect(roleLine({ ...base, role: 'detached' })).toBe('');
        expect(roleLine({ ...base, role: null })).toBe('');
        expect(roleLine({ ...base, partial: true })).toBe('');
        expect(roleLine(null)).toBe('');
      });
    });
  });

  describe('overviewPanels', () => {
    describe('on a healthy board', () => {
      it('gives Home Assistant, Thread, Hardware and Board, in this order', () => {
        expect(overviewPanels(data(), HOST).map((p) => p.id)).toEqual([
          'ha',
          'thread',
          'hardware',
          'board',
        ]);
      });

      it('gives the Home Assistant URL to copy and the name it shows', () => {
        const p = panel(data(), 'ha');
        expect(p?.copy?.value).toBe('http://192.168.1.117');
        expect(value(p, 'Shown as')).toBe('esp-otbr-d2cafc');
      });

      it('gives the radios, the Ethernet IPv4 address and the link', () => {
        const p = panel(data(), 'hardware');
        expect(p?.rows).toEqual([
          { label: 'ESP32-C6 (built-in)', value: 'Thread' },
          { label: 'USB radio', value: 'Zigbee' },
          { label: 'Ethernet IPv4', value: '192.168.1.117' },
          { label: 'Link', value: 'Up' },
        ]);
      });

      it('gives the Board CPU (mean of the 10 s loads) and the chip temperature, with a link', () => {
        const p = panel(data(), 'board');
        expect(p?.rows).toEqual([
          { label: 'CPU', value: '1.3\u202f%' },
          { label: 'Temperature', value: '37.5 °C' },
        ]);
        expect(p?.open).toEqual({ href: '/ui/board', label: 'Open' });
      });
    });

    describe('on Thread running', () => {
      it('includes the Thread panel with PAN ID and mesh size', () => {
        const p = panel(data(), 'thread');
        expect(p?.title).toBe('Thread network');
        expect(p?.rows).toEqual([
          { label: 'PAN ID', value: '0xbbc1' },
          { label: 'Mesh', value: '5 routers, 11 devices' },
        ]);
        expect(p?.open).toEqual({ href: '/ui/thread/network', label: 'Open' });
        expect(p?.off).toBeNull();
      });
    });

    describe('on Thread not running', () => {
      it('shows the Thread off line with a link to /ui/radios instead of values', () => {
        const p = panel(
          data({ status: st({ otbr_channel: null, mode: 'NO_RADIO', thread: null }) }),
          'thread',
        );
        expect(p?.rows).toEqual([]);
        expect(p?.off).toEqual({
          text: 'No radio runs Thread.',
          href: '/ui/radios',
          label: 'Open Radios',
        });
      });

      it('says Thread is not running while its radio is in another mode (fault, capture, start)', () => {
        for (const mode of ['RADIO_FAULT', 'SNIFFER', 'STARTING']) {
          const p = panel(data({ status: st({ mode, thread: null }) }), 'thread');
          expect(p?.rows).toEqual([]);
          expect(p?.off?.text).toBe('Thread is not running.');
          expect(p?.off?.href).toBe('/ui/radios');
        }
      });
    });

    describe('on Zigbee running', () => {
      const d = data({ status: st({ zigbee_channel: 'usb-10c4-ea60-1' }), zigbee: ZIGBEE });

      it('includes the Zigbee panel, last, with the ws:// URL to copy', () => {
        const all = overviewPanels(d, HOST);
        expect(all.map((p) => p.id).at(-1)).toBe('zigbee');
        expect(panel(d, 'zigbee')?.copy).toEqual({
          label: 'URL for ZHA',
          value: 'ws://board.lan/zigbee',
        });
      });

      it('gives the coordinator state and the client', () => {
        const p = panel(d, 'zigbee');
        expect(value(p, 'State')).toBe('Coordinator running');
        expect(value(p, 'Client')).toBe('192.168.1.20');
        expect(p?.open).toEqual({ href: '/ui/zigbee', label: 'Open' });
      });

      it('says "Not connected" without a client', () => {
        const p = panel({ ...d, zigbee: { ...ZIGBEE, client: null } }, 'zigbee');
        expect(value(p, 'Client')).toBe('Not connected');
      });
    });

    describe('on Zigbee running and a network answer', () => {
      const d = (network: DeviceNetwork | null) =>
        data({ status: st({ zigbee_channel: 'usb-10c4-ea60-1' }), zigbee: ZIGBEE, network });
      const zha = (network: DeviceNetwork | null, host: string) =>
        overviewPanels(d(network), host).find((p) => p.id === 'zigbee');

      it('with Zigbee on the network the page was opened on, gives the page host', () => {
        expect(zha(ISSUE83, '10.0.10.5:8080')?.copy?.value).toBe('ws://10.0.10.5:8080/zigbee');
      });

      it('with Zigbee on another network, gives its address with the page port', () => {
        expect(zha(ISSUE83, '10.0.20.7:8080')?.copy?.value).toBe('ws://10.0.10.5:8080/zigbee');
      });

      it('with Zigbee nowhere, gives no address and says which page to use', () => {
        const none: DeviceNetwork = {
          interfaces: [{ name: 'eth', vlan: 0, ipv4: '192.168.1.7', roles: ['admin'] }],
        };
        const p = zha(none, '192.168.1.7');
        expect(p?.copy).toBeNull();
        expect(value(p, 'URL for ZHA')).toBe(
          'No network carries Zigbee. Give one the Zigbee role on the Ethernet page.',
        );
      });

      it('with no network answer yet, keeps the page host', () => {
        expect(zha(null, HOST)?.copy?.value).toBe('ws://board.lan/zigbee');
      });
    });

    describe('on the login', () => {
      const d = data({ status: st({ zigbee_channel: 'usb-10c4-ea60-1' }), zigbee: ZIGBEE });
      const notes = (authOn: boolean, from = d) =>
        overviewPanels(from, HOST, authOn).flatMap((p) => (p.note ? [[p.id, p.note.text]] : []));

      it('on: the plain Home Assistant and ZHA addresses say that a token is needed', () => {
        const text = 'The login is on: this address needs a token.';
        expect(notes(true)).toEqual([
          ['ha', text],
          ['zigbee', text],
        ]);
      });
      it('on, with no address shown: no note', () => {
        expect(
          notes(true, {
            ...d,
            network: { interfaces: [{ name: 'eth', vlan: 0, ipv4: '', roles: ['admin'] }] },
            names: null,
          }),
        ).toEqual([]);
      });
      it('off: no note', () => {
        expect(notes(false)).toEqual([]);
      });
    });

    describe('on Zigbee not running', () => {
      it('no Zigbee panel', () => {
        expect(panel(data(), 'zigbee')).toBeUndefined();
      });
    });

    describe('on diag or channels still null', () => {
      it('the panel shows "-" values, never "undefined" or "NaN"', () => {
        const d = data({ diag: null, channels: null, topology: null, names: null });
        expect(value(panel(d, 'board'), 'CPU')).toBe('-');
        expect(value(panel(d, 'board'), 'Temperature')).toBe('-');
        expect(value(panel(d, 'hardware'), 'USB radio')).toBe('-');
        expect(value(panel(d, 'thread'), 'Mesh')).toBe('-');
        for (const p of overviewPanels(d, HOST))
          for (const t of texts(p)) expect(t).not.toMatch(/undefined|NaN|null/);
      });

      it('shows "-" for everything when nothing was read yet', () => {
        const all = overviewPanels(NOTHING, HOST);
        expect(all.map((p) => p.id)).toEqual(['ha', 'thread', 'hardware', 'board']);
        expect(all.find((p) => p.id === 'ha')?.copy).toBeNull();
        expect(
          value(
            all.find((p) => p.id === 'ha'),
            'URL to enter',
          ),
        ).toBe('-');
        for (const p of all) for (const t of texts(p)) expect(t).not.toMatch(/undefined|NaN|null/);
      });

      it('shows "-" for a diag without numbers and a temperature of null', () => {
        const d = data({ diag: { ...DIAG, cpu: [], chip_temperature_c: null } });
        expect(value(panel(d, 'board'), 'CPU')).toBe('-');
        expect(value(panel(d, 'board'), 'Temperature')).toBe('-');
      });
    });

    describe('on a partial Thread identity', () => {
      it('shows "-" for the PAN ID', () => {
        const thread = {
          role: null,
          network_name: null,
          channel: null,
          pan_id: null,
          ext_pan_id: null,
          partial: true as const,
        };
        expect(value(panel(data({ status: st({ thread }) }), 'thread'), 'PAN ID')).toBe('-');
      });
    });

    describe('on a Thread identity without a dataset (the role read, the other fields null)', () => {
      const thread = {
        role: 'detached' as const,
        network_name: null,
        channel: null,
        pan_id: null,
        ext_pan_id: null,
      };
      it('shows "-" for the PAN ID and no null or undefined text', () => {
        const p = panel(data({ status: st({ thread }) }), 'thread');
        expect(value(p, 'PAN ID')).toBe('-');
        for (const t of texts(p as PanelView)) expect(t).not.toMatch(/null|undefined/);
      });
      it('the Network row has no value and the group note no text', () => {
        const d = data({ status: st({ thread }) });
        expect(rowValue('thread-network', d)).toBeNull();
        expect(liveGroups(d, true)[0]?.note).toBe('');
        expect(roleLine({ ...thread, role: 'leader' })).toBe('Leader');
      });
    });
  });

  describe('rowValue', () => {
    describe('thread-network', () => {
      it('gives "ch <channel>, <pan_id>"', () => {
        expect(rowValue('thread-network', data())).toBe('ch 15, 0xbbc1');
      });

      it('leaves channel 0 out (unknown), never "ch 0"', () => {
        const thread = { ...STATUS.thread, channel: 0 } as typeof STATUS.thread;
        expect(rowValue('thread-network', data({ status: st({ thread }) }))).toBe('0xbbc1');
      });

      it('returns null when neither is known', () => {
        const thread = { ...STATUS.thread, channel: null, pan_id: null } as typeof STATUS.thread;
        expect(rowValue('thread-network', data({ status: st({ thread }) }))).toBeNull();
      });

      it('on its data null -> returns null', () => {
        expect(rowValue('thread-network', data({ status: st({ thread: null }) }))).toBeNull();
        expect(rowValue('thread-network', NOTHING)).toBeNull();
      });
    });

    describe('topology', () => {
      it('gives "<n> routers, <m> devices" from the last result', () => {
        expect(rowValue('topology', data())).toBe('5 routers, 11 devices');
      });

      it('says "1 router, 1 device" for one of each', () => {
        expect(rowValue('topology', data({ topology: topology(1, 1) }))).toBe('1 router, 1 device');
      });

      it('keeps the last result while a new scan runs', () => {
        const t = { ...topology(2, 0), state: 'scanning' };
        expect(rowValue('topology', data({ topology: t }))).toBe('2 routers, 0 devices');
      });

      it('on its data null -> returns null', () => {
        expect(rowValue('topology', data({ topology: null }))).toBeNull();
        expect(rowValue('topology', data({ topology: { state: 'idle' } }))).toBeNull();
      });
    });

    describe('routing', () => {
      it('gives "Prefix delegated" with a delegated prefix', () => {
        expect(rowValue('routing', data())).toBe('Prefix delegated');
      });

      it('gives "No prefix" while delegation has none', () => {
        const status = st({ pd: { state: 'running', prefix: null } });
        expect(rowValue('routing', data({ status }))).toBe('No prefix');
      });

      it('gives "Off" with the method off', () => {
        expect(rowValue('routing', data({ routing: { ...ROUTING, method: 'off' } }))).toBe('Off');
      });

      it('names BGP and RIPng', () => {
        expect(rowValue('routing', data({ routing: { ...ROUTING, method: 'bgp' } }))).toBe('BGP');
        expect(rowValue('routing', data({ routing: { ...ROUTING, method: 'ripng' } }))).toBe(
          'RIPng',
        );
      });

      it('on its data null -> returns null', () => {
        expect(rowValue('routing', data({ routing: null }))).toBeNull();
      });
    });

    describe('radios', () => {
      it('gives "<builtin mode>, USB <mode>"', () => {
        expect(rowValue('radios', data())).toBe('Thread, USB Zigbee');
      });

      it('writes a USB state that is no name in lower case', () => {
        expect(rowValue('radios', data({ channels: channels() }))).toBe(
          'Thread, USB not connected',
        );
        expect(rowValue('radios', data({ channels: channels('otbr', ['usb-1', 'off']) }))).toBe(
          'Thread, USB off',
        );
      });

      it('on its data null -> returns null', () => {
        expect(rowValue('radios', data({ channels: null }))).toBeNull();
      });
    });

    describe('ethernet', () => {
      it('gives the IPv4 address', () => {
        expect(rowValue('ethernet', data())).toBe('192.168.1.117');
      });

      it('on its data null -> returns null', () => {
        expect(rowValue('ethernet', data({ status: st({ eth: { ipv4: null } }) }))).toBeNull();
        expect(rowValue('ethernet', NOTHING)).toBeNull();
      });
    });

    describe('firmware', () => {
      it('gives "Update available" when an update is available', () => {
        expect(rowValue('firmware', data({ update: UPDATE }))).toBe('Update available');
      });

      it('gives the running version otherwise', () => {
        expect(rowValue('firmware', data())).toBe('0.7.0');
        expect(rowValue('firmware', data({ update: { ...UPDATE, available: false } }))).toBe(
          '0.7.0',
        );
      });

      it('on its data null -> returns null', () => {
        expect(rowValue('firmware', NOTHING)).toBeNull();
      });
    });

    describe('board', () => {
      it('gives "<cpu> % CPU"', () => {
        expect(rowValue('board', data())).toBe('1.3\u202f% CPU');
      });

      it('on its data null -> returns null', () => {
        expect(rowValue('board', data({ diag: null }))).toBeNull();
      });
    });

    describe('zigbee', () => {
      it('gives "Off" when not running', () => {
        expect(rowValue('zigbee', data())).toBe('Off');
      });

      it('names the coordinator state while it runs', () => {
        const status = st({ zigbee_channel: 'usb-10c4-ea60-1' });
        expect(rowValue('zigbee', data({ status, zigbee: ZIGBEE }))).toBe('ZHA connected');
        expect(rowValue('zigbee', data({ status, zigbee: { ...ZIGBEE, client: null } }))).toBe(
          'Waiting for ZHA',
        );
        expect(rowValue('zigbee', data({ status, zigbee: { ...ZIGBEE, state: 'no_radio' } }))).toBe(
          'No radio',
        );
      });

      it('on its data null -> returns null', () => {
        const status = st({ zigbee_channel: 'usb-10c4-ea60-1' });
        expect(rowValue('zigbee', data({ status, zigbee: null }))).toBeNull();
        expect(rowValue('zigbee', NOTHING)).toBeNull();
      });
    });

    describe('capture', () => {
      it('gives the capture state', () => {
        expect(rowValue('capture', data())).toBe('Idle');
        const sniffer = { active: true, channel: 15, frames: 9, drops: 0 };
        expect(rowValue('capture', data({ status: st({ mode: 'SNIFFER', sniffer }) }))).toBe(
          'Capturing on channel 15',
        );
      });

      it('on its data null -> returns null', () => {
        expect(rowValue('capture', NOTHING)).toBeNull();
      });
    });

    describe('on a page without a live value', () => {
      it('returns null', () => {
        for (const id of ['console', 'mesh-tools', 'logs', 'about', 'usbip', 'nonsense'])
          expect(rowValue(id, data())).toBeNull();
      });
    });
  });

  describe('boardRow', () => {
    describe('on a healthy board', () => {
      it('gives the board state, uptime and CPU, linking the Board page', () => {
        expect(boardRow(data(), true)).toEqual({
          health: 'ok',
          title: 'Board OK',
          line: 'Up 8 h 19 min, 1.3\u202f% CPU',
          href: '/ui/board',
        });
      });
    });

    describe('on the board not answering', () => {
      it('says so in words', () => {
        const r = boardRow(data(), false);
        expect([r.health, r.title]).toEqual(['unknown', 'No answer from the board']);
      });
    });
  });

  describe('liveGroups', () => {
    describe('on a healthy board', () => {
      const groups = liveGroups(data(), true);

      it('gives every NAV group but the top one, in order', () => {
        expect(groups.map((g) => g.id)).toEqual(['thread', 'zigbee', 'hardware', 'system']);
      });

      it("names Thread's role in its group note", () => {
        expect(groups[0]?.note).toBe('Router of ha-thread-bbc1 on channel 15');
        expect(groups[0]?.health).toBe('ok');
      });

      it('marks the Zigbee group off and says which radio to switch', () => {
        expect(groups[1]).toMatchObject({ health: 'off', off: true, note: 'No radio runs Zigbee' });
      });

      it('gives each row its route and value', () => {
        expect(groups[0]?.rows.slice(0, 2)).toEqual([
          {
            id: 'thread-network',
            label: 'Network',
            href: '/ui/thread/network',
            value: 'ch 15, 0xbbc1',
          },
          {
            id: 'topology',
            label: 'Topology',
            href: '/ui/thread/topology',
            value: '5 routers, 11 devices',
          },
        ]);
      });
    });

    describe('on the board not answering', () => {
      it('the group lights say unknown and the values stay', () => {
        const groups = liveGroups(data(), false);
        expect(groups[0]?.health).toBe('unknown');
        expect(groups[0]?.rows[0]?.value).toBe('ch 15, 0xbbc1');
      });
    });
  });

  describe('data shapes', () => {
    it('reads partial answers without throwing', () => {
      const odd = {
        ...NOTHING,
        status: STATUS,
        network: {} as DeviceNetwork,
        names: {} as typeof NAMES,
        channels: {} as ReturnType<typeof channels>,
        diag: {} as typeof DIAG,
        topology: {},
        routing: {} as typeof ROUTING,
      };
      expect(() => overviewPanels(odd, HOST)).not.toThrow();
      expect(() => liveGroups(odd, true)).not.toThrow();
      expect(rowValue('radios', odd)).toBeNull();
      expect(rowValue('routing', odd)).toBeNull();
      expect(rowValue('board', odd)).toBeNull();
      expect(haView({ ...odd, network: NETWORK }).url).toBe('http://192.168.1.117');
    });
  });
});
