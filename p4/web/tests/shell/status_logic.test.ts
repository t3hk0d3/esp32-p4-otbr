import { describe, expect, it } from 'vitest';
import type {
  DeviceNetwork,
  DeviceStatus,
  DeviceUpdate,
  DeviceZigbee,
  ThreadIdentity,
} from '../../src/api/types';
import { NAV, type NavGroup } from '../../src/shell/nav';
import {
  groupHealth,
  offlineText,
  problemRows,
  type StripSegment,
  stripSegments,
  trialView,
} from '../../src/shell/status_logic';

const THREAD: ThreadIdentity = {
  role: 'router',
  network_name: 'ha-thread-bbc1',
  channel: 15,
  pan_id: '0xbbc1',
  ext_pan_id: '5965b57e30c0def4',
};

function st(patch: Partial<DeviceStatus> = {}): DeviceStatus {
  return {
    mode: 'BR_RUNNING',
    app: { version: '0.7.0', slot: 0 },
    zigbee_channel: null,
    otbr_channel: 'builtin-c6',
    fault_reason: null,
    storage_ok: true,
    uptime_s: 29940,
    thread: THREAD,
    ...patch,
  };
}

function zb(patch: Partial<DeviceZigbee> = {}): DeviceZigbee {
  return {
    channel: 'usb-1a86-7523',
    firmware: 'ot-rcp 1.0',
    state: 'running',
    reason: '',
    client: { address: '192.168.1.10:51234', since: 1700000000 },
    last_client: null,
    radio: {
      channel: 20,
      pan_id: 0x1a62,
      short_address: 0,
      extended_address: 'd885acfffef9cb4c',
      tx_power_dbm: 10,
    },
    counters: {} as DeviceZigbee['counters'],
    heap: { current: 1000, peak: 2000 },
    started: 1700000000,
    ...patch,
  };
}

function upd(patch: Partial<DeviceUpdate> = {}): DeviceUpdate {
  return {
    state: 'done',
    checked_age_s: 10,
    error: null,
    release: { tag: 'v0.8.0', app: '0.8.0', rcp: null, url: 'https://example.invalid/r' },
    repo_url: 'https://example.invalid',
    board_id: 'B',
    chip_id: 'C',
    bundle: 'B_C.ota',
    running: { app: '0.7.0', rcp: null },
    app: 'newer',
    rcp_differs: false,
    available: true,
    ...patch,
  };
}

function seg(s: DeviceStatus | null, z: DeviceZigbee | null = null, reachable = true) {
  const [board, thread, zigbee] = stripSegments(s, z, reachable);
  return { board, thread, zigbee };
}

const pick = (x: StripSegment) => [x.health, x.title, x.line];
const group = (id: NavGroup['id']) => NAV.find((g) => g.id === id) as NavGroup;
const NOT_SHOWN = /null|undefined|NaN|(^|\s)-(\s|$)/;

describe('status_logic', () => {
  describe('stripSegments', () => {
    describe('on a healthy board in BR_RUNNING with thread read', () => {
      it('board ok "Board OK", line "Up <duration>"', () => {
        expect(pick(seg(st()).board)).toEqual(['ok', 'Board OK', 'Up 8 h 19 min']);
      });
      it('thread ok "Thread <role>", line "<network_name>, channel <channel>"', () => {
        expect(pick(seg(st()).thread)).toEqual([
          'ok',
          'Thread router',
          'ha-thread-bbc1, channel 15',
        ]);
      });
      it('ids and links point at the board, Thread network and Zigbee pages', () => {
        expect(stripSegments(st(), null, true).map((x) => [x.id, x.href])).toEqual([
          ['board', '/ui/board'],
          ['thread', '/ui/thread/network'],
          ['zigbee', '/ui/zigbee'],
        ]);
      });
      it('board line is empty without an uptime (the status carries none)', () => {
        expect(seg(st({ uptime_s: undefined })).board.line).toBe('');
      });
    });

    describe('on any mode other than RADIO_FAULT', () => {
      for (const mode of ['BR_RUNNING', 'STARTING', 'SNIFFER', 'NO_RADIO']) {
        it(`board ok "Board OK" in ${mode}`, () => {
          expect(seg(st({ mode, thread: null })).board.title).toBe('Board OK');
        });
      }
    });

    describe('on a status without otbr_channel (older firmware) in BR_RUNNING', () => {
      it('Thread counts as running', () => {
        const older = st();
        delete older.otbr_channel;
        expect(seg(older).thread.health).toBe('ok');
      });
    });

    describe('on BR_RUNNING with thread.partial true', () => {
      const partial: ThreadIdentity = {
        role: null,
        network_name: null,
        channel: null,
        pan_id: null,
        ext_pan_id: null,
        partial: true,
      };
      it('thread ok "Thread running", line "" (no null, -, or undefined text)', () => {
        const t = seg(st({ thread: partial })).thread;
        expect(pick(t)).toEqual(['ok', 'Thread running', '']);
        expect(`${t.title} ${t.line}`).not.toMatch(NOT_SHOWN);
      });
    });

    describe('on BR_RUNNING without a dataset (the role read, the other fields null, no partial)', () => {
      const noDataset = (role: ThreadIdentity['role']): ThreadIdentity => ({
        role,
        network_name: null,
        channel: null,
        pan_id: null,
        ext_pan_id: null,
      });
      it('detached: the not-joined warning, no null or undefined text', () => {
        const t = seg(st({ thread: noDataset('detached') })).thread;
        expect(pick(t)).toEqual([
          'warn',
          'Thread detached',
          'This border router is not part of a Thread network yet.',
        ]);
      });
      it('any role: no null, -, or undefined text', () => {
        for (const role of ['disabled', 'detached', 'leader', null] as const) {
          const t = seg(st({ thread: noDataset(role) })).thread;
          expect(`${t.title} ${t.line}`).not.toMatch(NOT_SHOWN);
        }
        expect(pick(seg(st({ thread: noDataset('leader') })).thread)).toEqual([
          'ok',
          'Thread leader',
          '',
        ]);
      });
    });

    describe('on BR_RUNNING with thread null (status from older firmware)', () => {
      it('thread ok "Thread running", line ""', () => {
        expect(pick(seg(st({ thread: null })).thread)).toEqual(['ok', 'Thread running', '']);
      });
    });

    describe('on BR_RUNNING with channel 0 (no dataset read) or a null name', () => {
      it('leaves the channel out, never "channel 0"', () => {
        expect(seg(st({ thread: { ...THREAD, channel: 0 } })).thread.line).toBe('ha-thread-bbc1');
      });
      it('leaves the name out', () => {
        expect(seg(st({ thread: { ...THREAD, network_name: null } })).thread.line).toBe(
          'channel 15',
        );
      });
      it('says "Thread running" for a null role', () => {
        expect(seg(st({ thread: { ...THREAD, role: null } })).thread.title).toBe('Thread running');
      });
    });

    describe('on BR_RUNNING while detached or disabled', () => {
      it('thread warn "Thread detached", not part of a network', () => {
        expect(pick(seg(st({ thread: { ...THREAD, role: 'detached' } })).thread)).toEqual([
          'warn',
          'Thread detached',
          'This border router is not part of a Thread network yet.',
        ]);
      });
      it('thread warn "Thread disabled"', () => {
        const t = seg(st({ thread: { ...THREAD, role: 'disabled' } })).thread;
        expect([t.health, t.title]).toEqual(['warn', 'Thread disabled']);
      });
    });

    describe('on STARTING', () => {
      it('thread warn "Thread starting"', () => {
        expect(pick(seg(st({ mode: 'STARTING', thread: null })).thread)).toEqual([
          'warn',
          'Thread starting',
          'The Thread stack is starting. This takes a few seconds after a boot or a radio update.',
        ]);
      });
    });

    describe('on RADIO_FAULT or NO_RADIO', () => {
      const fault = (reason: string | null, otbr = 'builtin-c6') =>
        seg(st({ mode: 'RADIO_FAULT', fault_reason: reason, otbr_channel: otbr, thread: null }));

      for (const reason of ['rcp incompatible', 'spinel timeout', 'rom recovery failed']) {
        it(`"${reason}" leaves the board OK (the fault is Thread's)`, () => {
          expect(fault(reason).board.title).toBe('Board OK');
        });
      }
      it('a radio fault leaves the board OK and explains it on the Thread segment', () => {
        const { board, thread } = fault('spinel timeout');
        expect(pick(board)).toEqual(['ok', 'Board OK', 'Up 8 h 19 min']);
        expect(pick(thread)).toEqual([
          'fault',
          'Radio fault',
          'The radio stopped answering (spinel timeout). Updating or recovering the radio firmware may help.',
        ]);
      });
      it('rcp incompatible says the firmware does not match', () => {
        expect(fault('rcp incompatible').thread.line).toBe(
          'The radio firmware does not match this build, so the Thread network cannot start. Install the c6_rcp.bin of the same release.',
        );
      });
      it('rom recovery failed says to use Recover radio', () => {
        expect(fault('rom recovery failed').thread.line).toBe(
          'Rewriting the radio over the maintenance jumper failed. Reboot the board, or use Recover radio on the Firmware page.',
        );
      });
      it('a fault without a reason still explains', () => {
        expect(fault(null).thread.line).toBe(
          'The radio stopped answering. Updating or recovering the radio firmware may help.',
        );
      });
      it('the C6 fault links the radio firmware page; a dongle fault links Radios', () => {
        expect(fault('spinel timeout').thread.href).toBe('/ui/firmware');
        expect(fault('spinel timeout', 'usb-10c4-ea60-1').thread.href).toBe('/ui/radios');
      });
      it('a dongle fault names the USB radio and never asks for c6_rcp.bin', () => {
        const t = fault('rcp incompatible', 'usb-10c4-ea60-1').thread;
        expect(t.line).toBe(
          'The USB radio that runs Thread did not answer as an OpenThread RCP (rcp incompatible), so the Thread network cannot start. Check that it runs OpenThread RCP firmware, or choose another radio on the Radios page.',
        );
      });

      const boardWide: Array<[string, string]> = [
        [
          'storage unavailable',
          'The settings storage did not start, so the Thread network cannot start. The rest of the board works; see Troubleshooting in the documentation.',
        ],
        [
          'storage full',
          'The settings storage is full, so the Thread network cannot start. The rest of the board works, but may not save changes; see Troubleshooting in the documentation.',
        ],
        [
          'esp-hosted firmware',
          'The radio still runs its factory ESP-Hosted firmware. On the Firmware page, install c6_installer.bin once, then c6_rcp.bin of the same release.',
        ],
        [
          'no rcp firmware',
          'The radio has no firmware, so the Thread network cannot start. Install c6_rcp.bin on the Firmware page.',
        ],
      ];
      for (const [reason, text] of boardWide) {
        it(`"${reason}" is a board fault with today's text; Thread points at the board`, () => {
          const { board, thread } = fault(reason);
          expect(pick(board)).toEqual(['fault', 'Board fault', text]);
          expect(board.href).toBe('/ui/firmware');
          expect(pick(thread)).toEqual(['fault', 'Thread cannot start', 'See the board status.']);
          expect(thread.href).toBe('/ui/board');
        });
      }
      it('on an ESP32-C5 board the texts name the C5 radio files', () => {
        const line = (reason: string) =>
          seg(
            st({
              mode: 'RADIO_FAULT',
              fault_reason: reason,
              otbr_channel: 'builtin-c5',
              radio_chip: 'esp32c5',
              thread: null,
            }),
          );
        expect(line('no rcp firmware').board.line).toBe(
          'The radio has no firmware, so the Thread network cannot start. Install c5_rcp.bin on the Firmware page.',
        );
        expect(line('rcp incompatible').thread.line).toContain('Install the c5_rcp.bin');
        expect(line('esp-hosted firmware').board.line).toContain(
          'install c5_installer.bin once, then c5_rcp.bin',
        );
      });
      it('"wrong radio chip" is a board fault that names both chips and links no firmware', () => {
        const status = st({
          mode: 'RADIO_FAULT',
          fault_reason: 'wrong radio chip',
          otbr_channel: 'builtin-c6',
          radio_chip: 'esp32c6',
          radio_wrong_chip: 'esp32c5',
          thread: null,
        });
        const text =
          "This firmware is for a board with an ESP32-C6; this board has an ESP32-C5. Install the right board's firmware from the Flash page.";
        const { board, thread } = seg(status);
        expect(pick(board)).toEqual(['fault', 'Board fault', text]);
        expect(board.href).toBe('/ui/board');
        expect(thread.title).toBe('Thread cannot start');
        const [row] = problemRows({ status, zigbee: null, update: null });
        expect([row?.title, row?.text, row?.href, row?.action]).toEqual([
          'Board fault',
          text,
          '/ui/board',
          'Open Board',
        ]);
      });
      it('"wrong radio chip" without the chip names still explains', () => {
        expect(fault('wrong radio chip').board.line).toBe(
          "This firmware is for a board with another radio chip than this board has. Install the right board's firmware from the Flash page.",
        );
      });
      it('"no rcp firmware" on a dongle is Thread\'s fault, the board stays OK', () => {
        const { board, thread } = fault('no rcp firmware', 'usb-10c4-ea60-1');
        expect(board.title).toBe('Board OK');
        expect(thread.title).toBe('Radio fault');
      });
      it.each(['storage unavailable', 'storage full'])(
        '"%s" is the board\'s fault even with a dongle',
        (reason) => {
          const { board, thread } = fault(reason, 'usb-10c4-ea60-1');
          expect(board.title).toBe('Board fault');
          expect(thread.title).toBe('Thread cannot start');
        },
      );

      it('NO_RADIO with a stored Thread radio: warn "No Thread radio" with the reason, links Radios', () => {
        const t = seg(
          st({
            mode: 'NO_RADIO',
            fault_reason: 'radio unplugged (usb-10c4-ea60-1)',
            otbr_channel: 'usb-10c4-ea60-1',
            thread: null,
          }),
        ).thread;
        expect(pick(t)).toEqual([
          'warn',
          'No Thread radio',
          'No radio runs the Thread border router (radio unplugged (usb-10c4-ea60-1)). Choose or plug in its radio on the Radios page.',
        ]);
        expect(t.href).toBe('/ui/radios');
        expect(`${t.title} ${t.line}`).not.toContain('NO_RADIO');
      });
      it('NO_RADIO with no radio in Thread mode: off "Thread off", links Radios', () => {
        const t = seg(st({ mode: 'NO_RADIO', otbr_channel: null, thread: null })).thread;
        expect(pick(t)).toEqual(['off', 'Thread off', 'No radio runs Thread']);
        expect(t.href).toBe('/ui/radios');
      });
      it('a board fault while no radio is in Thread mode: board fault, Thread off', () => {
        const { board, thread } = seg(
          st({
            mode: 'RADIO_FAULT',
            fault_reason: 'storage unavailable',
            otbr_channel: null,
            thread: null,
          }),
        );
        expect(board.title).toBe('Board fault');
        expect(thread.title).toBe('Thread off');
      });
    });

    describe('on SNIFFER', () => {
      it('thread warn "Packet capture running" with the capture page as href', () => {
        const t = seg(
          st({
            mode: 'SNIFFER',
            thread: null,
            sniffer: { active: true, channel: 15, frames: 1284 },
          }),
        ).thread;
        expect(pick(t)).toEqual([
          'warn',
          'Packet capture running',
          'Channel 15, 1284 frames so far. The Thread network is stopped until the capture ends.',
        ]);
        expect(t.href).toBe('/ui/capture');
      });
      it('without sniffer figures the line still says Thread is stopped', () => {
        expect(seg(st({ mode: 'SNIFFER', thread: null, sniffer: undefined })).thread.line).toBe(
          'The Thread network is stopped until the capture ends.',
        );
      });
    });

    describe('on zigbee_channel null', () => {
      it('zigbee off "Zigbee off", line "No radio runs Zigbee"', () => {
        expect(pick(seg(st()).zigbee)).toEqual(['off', 'Zigbee off', 'No radio runs Zigbee']);
      });
    });

    describe('on a Zigbee channel with zigbee status', () => {
      const on = st({ zigbee_channel: 'usb-1a86-7523' });
      const cases: Array<[string, Partial<DeviceZigbee>, string, string, string]> = [
        [
          'running with ZHA connected',
          {},
          'ok',
          'Coordinator running',
          'Channel 20 on the USB radio usb-1a86-7523. ZHA is connected.',
        ],
        [
          'running without a client',
          { client: null },
          'warn',
          'Waiting for Home Assistant',
          'The coordinator runs on the USB radio usb-1a86-7523 and keeps the network going (routing, sleepy devices), but nothing controls it until ZHA connects.',
        ],
        [
          'starting on the C6',
          { state: 'starting', channel: 'builtin-c6' },
          'warn',
          'Coordinator starting',
          'The coordinator is starting on the ESP32-C6 (built-in).',
        ],
        [
          'idle with a reason',
          { state: 'idle', reason: 'stopped' },
          'warn',
          'Coordinator not running',
          'stopped',
        ],
        [
          'idle without a reason',
          { state: 'idle', reason: '' },
          'warn',
          'Coordinator not running',
          'The coordinator is not running.',
        ],
        [
          'incompatible',
          { state: 'incompatible', reason: '' },
          'fault',
          'Radio not compatible',
          'The radio firmware does not fit this build.',
        ],
        [
          'no radio',
          { state: 'no_radio' },
          'fault',
          'No radio',
          'The USB radio usb-1a86-7523 is not detected. The coordinator keeps the network in memory and ZHA stays connected, but nothing is sent or received. Once the radio is back it carries on: no restart, no re-pairing.',
        ],
        [
          'running without radio figures',
          { radio: undefined },
          'ok',
          'Coordinator running',
          'Running on the USB radio usb-1a86-7523. ZHA is connected.',
        ],
        [
          'running with a radio object but no channel',
          { radio: {} as NonNullable<DeviceZigbee['radio']> },
          'ok',
          'Coordinator running',
          'Running on the USB radio usb-1a86-7523. ZHA is connected.',
        ],
      ];
      for (const [name, patch, health, title, line] of cases) {
        it(`${name}: ${health} "${title}"`, () => {
          expect(pick(seg(on, zb(patch)).zigbee)).toEqual([health, title, line]);
        });
      }
      it('before the first /device/zigbee answer: unknown', () => {
        expect(pick(seg(on, null).zigbee)).toEqual(['unknown', 'Zigbee unknown', '']);
      });
    });

    describe('on reachable false', () => {
      it('every segment unknown, board title "No answer from the board"', () => {
        const { board, thread, zigbee } = seg(st(), zb(), false);
        expect([board.health, thread.health, zigbee.health]).toEqual([
          'unknown',
          'unknown',
          'unknown',
        ]);
        expect(board.title).toBe('No answer from the board');
        expect(board.line).toBe('Retrying');
      });
    });

    describe('before the first answer (status null)', () => {
      it('every segment unknown', () => {
        expect(stripSegments(null, null, true).map((x) => x.health)).toEqual([
          'unknown',
          'unknown',
          'unknown',
        ]);
      });
    });

    describe('on a status missing thread, routing or trel keys, or an unknown mode', () => {
      it('returns three segments without throwing; unknown parts say "unknown"', () => {
        const odd = {
          mode: 'WARP_DRIVE',
          app: { version: '1', slot: 0 },
        } as unknown as DeviceStatus;
        const [board, thread, zigbee] = stripSegments(odd, null, true);
        expect(board.title).toBe('Board OK');
        expect(pick(thread)).toEqual(['unknown', 'Thread unknown', 'WARP_DRIVE']);
        expect(pick(zigbee)).toEqual(['unknown', 'Zigbee unknown', '']);
      });
      it('handles an empty object and a SNIFFER with a null sniffer', () => {
        expect(() => stripSegments({} as DeviceStatus, null, true)).not.toThrow();
        const sniff = { mode: 'SNIFFER', sniffer: null } as unknown as DeviceStatus;
        expect(seg(sniff).thread.title).toBe('Packet capture running');
        expect(seg({} as DeviceStatus).thread.title).toBe('Thread unknown');
      });
      it('a zigbee answer without a radio or counters does not throw', () => {
        const z = {
          state: 'running',
          channel: 'builtin-c6',
          client: null,
        } as unknown as DeviceZigbee;
        expect(seg(st({ zigbee_channel: 'builtin-c6' }), z).zigbee.title).toBe(
          'Waiting for Home Assistant',
        );
      });
    });
  });

  describe('groupHealth', () => {
    describe('on the thread group with Thread not running', () => {
      it('off', () => {
        expect(
          groupHealth(group('thread'), st({ mode: 'NO_RADIO', otbr_channel: null, thread: null })),
        ).toBe('off');
      });
    });
    describe('on the thread group otherwise', () => {
      it('follows the Thread segment', () => {
        expect(groupHealth(group('thread'), st())).toBe('ok');
        expect(
          groupHealth(
            group('thread'),
            st({ mode: 'RADIO_FAULT', fault_reason: 'spinel timeout', thread: null }),
          ),
        ).toBe('fault');
      });
      it('unknown before the first answer', () => {
        expect(groupHealth(group('thread'), null)).toBe('unknown');
      });
    });
    describe('on the zigbee group with no Zigbee channel', () => {
      it('off', () => {
        expect(groupHealth(group('zigbee'), st())).toBe('off');
      });
    });
    describe('on the zigbee group with a Zigbee channel', () => {
      it('follows the Zigbee segment', () => {
        const s = st({ zigbee_channel: 'usb-1a86-7523' });
        expect(groupHealth(group('zigbee'), s, zb())).toBe('ok');
        expect(groupHealth(group('zigbee'), s, zb({ state: 'no_radio' }))).toBe('fault');
        expect(groupHealth(group('zigbee'), s)).toBe('unknown');
      });
    });
    describe('on hardware and system groups', () => {
      it('null (no light)', () => {
        expect(groupHealth(group('hardware'), st())).toBeNull();
        expect(groupHealth(group('system'), st())).toBeNull();
        expect(groupHealth(group('top'), st())).toBeNull();
      });
    });
  });

  describe('problemRows', () => {
    describe('on a healthy board, no update, no clash', () => {
      it('returns []', () => {
        expect(
          problemRows({ status: st(), zigbee: null, update: upd({ available: false }) }),
        ).toEqual([]);
      });
    });

    describe('on a radio fault', () => {
      it("a fault row with today's fault text, linking where the strip links: the Firmware page", () => {
        const rows = problemRows({
          status: st({ mode: 'RADIO_FAULT', fault_reason: 'spinel timeout', thread: null }),
          zigbee: null,
          update: null,
        });
        expect(rows).toEqual([
          {
            id: 'radio-fault',
            health: 'fault',
            title: 'Radio fault',
            text: 'The radio stopped answering (spinel timeout). Updating or recovering the radio firmware may help.',
            href: '/ui/firmware',
            action: 'Open firmware',
          },
        ]);
      });
      it('a C6 fault row links where the strip segment with the same text links, for every reason', () => {
        for (const reason of [
          'spinel timeout',
          'rcp timeout',
          null,
          'no rcp firmware',
          'esp-hosted firmware',
          'rom recovery failed',
          'rcp incompatible',
        ]) {
          const status = st({ mode: 'RADIO_FAULT', fault_reason: reason, thread: null });
          const [row] = problemRows({ status, zigbee: null, update: null });
          const strip = stripSegments(status, null, true).find((x) => x.line === row?.text);
          expect(strip?.href).toBe('/ui/firmware');
          expect([row?.href, row?.action]).toEqual([strip?.href, 'Open firmware']);
        }
      });
      it('a dongle fault row carries the dongle text', () => {
        const [row] = problemRows({
          status: st({
            mode: 'RADIO_FAULT',
            fault_reason: 'spinel timeout',
            otbr_channel: 'usb-1',
            thread: null,
          }),
          zigbee: null,
          update: null,
        });
        expect(row?.text).toContain('The USB radio that runs Thread did not answer');
        expect(row?.href).toBe('/ui/radios');
      });
      it('a C6 fault whose text names the Firmware page links the Firmware page', () => {
        for (const reason of [
          'no rcp firmware',
          'esp-hosted firmware',
          'rom recovery failed',
          'rcp incompatible',
        ]) {
          const [row] = problemRows({
            status: st({ mode: 'RADIO_FAULT', fault_reason: reason, thread: null }),
            zigbee: null,
            update: null,
          });
          expect([row?.href, row?.action]).toEqual(['/ui/firmware', 'Open firmware']);
        }
      });
      it('a C6 "rcp incompatible" row links where the strip links: the Firmware page', () => {
        const status = st({ mode: 'RADIO_FAULT', fault_reason: 'rcp incompatible', thread: null });
        const [row] = problemRows({ status, zigbee: null, update: null });
        expect(row?.href).toBe(seg(status).thread.href);
      });
      it('a board-wide firmware fault is titled "Board fault"', () => {
        const [row] = problemRows({
          status: st({ mode: 'RADIO_FAULT', fault_reason: 'no rcp firmware', thread: null }),
          zigbee: null,
          update: null,
        });
        expect(row?.title).toBe('Board fault');
      });
    });

    it('on a full storage: one row that names it, no radio row', () => {
      const rows = problemRows({
        status: st({ mode: 'RADIO_FAULT', fault_reason: 'storage full', thread: null }),
        zigbee: null,
        update: null,
      });
      expect(rows.map((r) => [r.id, r.title, r.text])).toEqual([
        [
          'storage',
          'Settings storage full',
          'The settings storage is full, so the Thread network cannot start. The rest of the board works, but may not save changes; see Troubleshooting in the documentation.',
        ],
      ]);
    });

    describe('on storage_ok false', () => {
      it('a fault row about settings storage, as today', () => {
        expect(
          problemRows({ status: st({ storage_ok: false }), zigbee: null, update: null }),
        ).toEqual([
          {
            id: 'storage',
            health: 'fault',
            title: 'Settings storage failed',
            text: 'Settings are not saved.',
            href: '/ui/firmware',
            action: 'Open firmware',
          },
        ]);
      });
      it('with the storage fault reason: one row with the fault text, no radio row', () => {
        const rows = problemRows({
          status: st({
            storage_ok: false,
            mode: 'RADIO_FAULT',
            fault_reason: 'storage unavailable',
            thread: null,
          }),
          zigbee: null,
          update: null,
        });
        expect(rows.map((r) => [r.id, r.text])).toEqual([
          [
            'storage',
            'The settings storage did not start, so the Thread network cannot start. The rest of the board works; see Troubleshooting in the documentation.',
          ],
        ]);
      });
    });

    describe('on update.available true', () => {
      it('app newer: a warn row "Firmware <release.tag> available", action "Update", href /ui/firmware', () => {
        expect(problemRows({ status: st(), zigbee: null, update: upd() })).toEqual([
          {
            id: 'update',
            health: 'warn',
            title: 'Firmware v0.8.0 available',
            text: 'You run 0.7.0',
            href: '/ui/firmware',
            action: 'Update',
          },
        ]);
      });
      it('app newer without a tag: names release.app', () => {
        const release = { ...(upd().release as NonNullable<DeviceUpdate['release']>), tag: null };
        const [row] = problemRows({ status: null, zigbee: null, update: upd({ release }) });
        expect(row?.title).toBe('Firmware 0.8.0 available');
      });
      it('app unknown (a development build): "Release <release.tag> available", not a newer firmware', () => {
        const [row] = problemRows({
          status: null,
          zigbee: null,
          update: upd({ app: 'unknown', running: { app: '0.7.0-12-gabcdef', rcp: null } }),
        });
        expect([row?.title, row?.text, row?.href, row?.action]).toEqual([
          'Release v0.8.0 available',
          'You run 0.7.0-12-gabcdef',
          '/ui/firmware',
          'Update',
        ]);
      });
      it('only rcp_differs (app same or older): "Radio firmware differs"', () => {
        for (const app of ['same', 'older'] as const) {
          const [row] = problemRows({
            status: null,
            zigbee: null,
            update: upd({ app, rcp_differs: true }),
          });
          expect([row?.title, row?.text, row?.action]).toEqual([
            'Radio firmware differs',
            'You run 0.7.0',
            'Update',
          ]);
        }
      });
      it('app newer and rcp_differs: names the firmware', () => {
        const [row] = problemRows({
          status: null,
          zigbee: null,
          update: upd({ rcp_differs: true }),
        });
        expect(row?.title).toBe('Firmware v0.8.0 available');
      });
      it('without a release or running version: no null text', () => {
        const [row] = problemRows({
          status: null,
          zigbee: null,
          update: upd({ release: null, running: { app: '', rcp: null } }),
        });
        expect([row?.title, row?.text]).toEqual(['Firmware update available', '']);
      });
    });

    describe('on update null or available false', () => {
      it('no update row', () => {
        expect(problemRows({ status: st(), zigbee: null, update: null })).toEqual([]);
        expect(
          problemRows({ status: st(), zigbee: null, update: upd({ available: false }) }),
        ).toEqual([]);
      });
    });

    describe('on Thread and Zigbee on the same Thread channel', () => {
      it("a warn row with today's same-channel text", () => {
        const rows = problemRows({
          status: st({ zigbee_channel: 'usb-1a86-7523' }),
          zigbee: zb({
            radio: { ...(zb().radio as NonNullable<DeviceZigbee['radio']>), channel: 15 },
          }),
          update: null,
        });
        expect(rows).toEqual([
          {
            id: 'same-channel',
            health: 'warn',
            title: 'Thread and Zigbee on the same channel',
            text: 'Thread and Zigbee both use channel 15. They share the air, so each slows the other under load: move one of them to another channel.',
            href: '/ui/zigbee',
            action: 'Open Zigbee',
          },
        ]);
      });
      it('no row when the channels differ', () => {
        expect(
          problemRows({ status: st({ zigbee_channel: 'usb-1' }), zigbee: zb(), update: null }),
        ).toEqual([]);
      });
    });

    describe('on thread partial or null', () => {
      const z15 = zb({
        radio: { ...(zb().radio as NonNullable<DeviceZigbee['radio']>), channel: 15 },
      });
      it('no same-channel row', () => {
        for (const thread of [
          null,
          { ...THREAD, channel: null, partial: true as const },
          {
            role: 'detached' as const,
            network_name: null,
            channel: null,
            pan_id: null,
            ext_pan_id: null,
          },
          { ...THREAD, channel: 0 },
        ]) {
          expect(
            problemRows({
              status: st({ zigbee_channel: 'usb-1', thread }),
              zigbee: z15,
              update: null,
            }),
          ).toEqual([]);
        }
      });
    });

    describe('on several problems', () => {
      it('faults come before warnings', () => {
        const rows = problemRows({
          status: st({ mode: 'RADIO_FAULT', fault_reason: 'spinel timeout', thread: null }),
          zigbee: null,
          update: upd(),
        });
        expect(rows.map((r) => r.id)).toEqual(['radio-fault', 'update']);
      });
    });

    describe('on a status missing keys', () => {
      it('does not throw', () => {
        expect(
          problemRows({ status: {} as DeviceStatus, zigbee: {} as DeviceZigbee, update: null }),
        ).toEqual([]);
      });
    });
  });

  describe('offlineText', () => {
    describe('on no answer since the page opened', () => {
      it('says no answer and retrying', () => {
        expect(offlineText(null, 5000)).toEqual({
          title: 'No answer from the board',
          line: 'Retrying…',
        });
      });
    });
    describe('on an earlier answer', () => {
      it('names the seconds since the last answer, rounded', () => {
        expect(offlineText(1000, 13400).line).toBe('Last answer 12 s ago, retrying…');
      });
      it('never goes below 0 s', () => {
        expect(offlineText(5000, 4000).line).toBe('Last answer 0 s ago, retrying…');
      });
    });
  });

  describe('trialView', () => {
    const net = (remaining: number | null): DeviceNetwork => ({
      trial: remaining === null ? null : { vlans: [], remaining_s: remaining },
    });

    describe('on no pending trial', () => {
      it('active false', () => {
        expect(trialView(net(null), 0).active).toBe(false);
        expect(trialView(null, 0).active).toBe(false);
        expect(trialView({}, 0).active).toBe(false);
      });
    });

    describe('on a pending trial', () => {
      it("remainingText as today's formatRemaining", () => {
        expect(trialView(net(299), 1000).remainingText).toBe('4:59');
        expect(trialView(net(100), 0).remainingText).toBe('1:40');
      });
      it("leftPct as today's trialLeftPct: a share of the 300 s trial, clamped, whole percent", () => {
        expect([300, 150, 400, 100].map((r) => trialView(net(r), 0).leftPct)).toEqual([
          100, 50, 100, 33,
        ]);
      });
      it('counts down from the moment of the answer', () => {
        const v = trialView(net(100), 40000, 0);
        expect([v.active, v.remainingText]).toEqual([true, '1:00']);
        expect(trialView(net(150), 60000, 0).leftPct).toBe(30);
      });
      it('a new answer re-syncs the countdown', () => {
        expect(trialView(net(90), 40000, 40000).remainingText).toBe('1:30');
      });
    });

    describe('on the countdown running out', () => {
      it('active false at 0', () => {
        expect(trialView(net(5), 6000, 0)).toEqual({
          active: false,
          remainingText: '0:00',
          leftPct: 0,
        });
        expect(trialView(net(-5), 0).active).toBe(false);
      });
    });
  });
});
