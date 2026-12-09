import { describe, expect, it } from 'vitest';
import type { ChannelInfo } from '../../../src/api/types';
import {
  BAUDS,
  cardWhy,
  closingNote,
  currentMode,
  type Draft,
  errorText,
  external,
  labelOf,
  modeAvailable,
  PORT_DEFAULT,
  plan,
  present,
  proxyOf,
  rebootNote,
  rowView,
  saveFailureText,
  standby,
  subtitle,
  threadChip,
  threadElsewhere,
  UNDETECTED_TEXT,
  USBIP_REASON,
  usbCost,
  usbHubNote,
  usbRestartNeeded,
  usbValid,
} from '../../../src/pages/radios/logic';
import { draftOf } from '../../../src/pages/radios/wired_logic';
import {
  C6,
  EZSP,
  LOCK_REASON,
  NO_ANSWER,
  NO_RADIO,
  OLLY,
  OLLY_IDLE,
  OLLY_OPEN,
  OLLY_THREAD,
  PINS,
  RUNNING,
  SLZB,
  SNAP,
  SNAP_HOLDER,
  SNAP_NOZIG,
  SNAP_STANDBY,
  SNAP_WIRED,
  SNAP_ZIG,
  SNAP_ZIG_HOLDER,
  SONOFF_STANDBY,
  snap,
  USB_KIT,
  WIRED,
  WIRED_CHECKING,
  WIRED_FLOW,
  WIRED_LOCKED,
  WIRED_SILENT,
} from './fixtures';

const RESTART =
  'Saving reboots the board. Thread restarts with it: its devices lose the border router for about 20 s.';
const REBOOT_ONLY = 'Saving reboots the board.';

/** The requests of a plan that has no error. */
function reqs(...args: Parameters<typeof plan>): Record<string, unknown>[] {
  const p = plan(...args);
  if ('error' in p) throw new Error(p.error);
  return p.requests;
}

function draft(ch: ChannelInfo, over: Partial<Draft> = {}): Draft {
  const p = proxyOf(ch);
  return {
    pick: currentMode(ch),
    touched: false,
    direction: p.direction,
    adapter: p.adapter,
    framing: p.framing,
    host: p.host,
    port: String(p.port),
    baud: String(ch.line?.baud ?? ''),
    flow: !!ch.line?.flow_control,
    wiring: ch.kind === 'uart' ? draftOf(ch) : null,
    ...over,
  };
}

describe('radios.logic', () => {
  describe('constants', () => {
    it('match the old page', () => {
      expect(BAUDS).toEqual([115200, 230400, 460800, 921600]);
      expect(PORT_DEFAULT).toBe(6638);
      expect(USBIP_REASON).toBe('USB is exported over USB/IP');
      expect(UNDETECTED_TEXT).toBe('Detect it first: set rcp-proxy, then otbr.');
    });
  });

  describe('modeAvailable', () => {
    it('is true for a listed mode and false for an unlisted one', () => {
      expect(modeAvailable('ziggurat', SNAP_ZIG)).toBe(true);
      expect(['ziggurat', 'otbr'].map((m) => modeAvailable(m, SNAP_NOZIG))).toEqual([false, true]);
    });
    it('without the list, every mode but ziggurat', () => {
      expect(['off', 'otbr', 'rcp-proxy', 'ziggurat'].map((m) => modeAvailable(m, SNAP))).toEqual([
        true,
        true,
        true,
        false,
      ]);
    });
  });

  describe('present, standby, currentMode, external, labelOf', () => {
    it('follow the channel and snapshot', () => {
      expect([present(C6), present(SLZB)]).toEqual([true, false]);
      expect([standby(SONOFF_STANDBY), standby(OLLY_OPEN)]).toEqual([true, false]);
      expect([currentMode(OLLY), currentMode(SLZB)]).toEqual(['rcp-proxy', 'rcp-proxy']);
      const on = snap([C6, OLLY], { usbip: true });
      expect([external(on, OLLY), external(on, C6), external(SNAP, OLLY)]).toEqual([
        true,
        false,
        false,
      ]);
      expect([labelOf(SNAP, 'builtin-c6'), labelOf(SNAP, 'gone')]).toEqual([
        'ESP32-C6 (built-in)',
        'gone',
      ]);
    });
  });

  describe('rowView', () => {
    describe('on a running radio', () => {
      it('shows its mode, firmware, state and activity', () => {
        expect(rowView(C6, SNAP)).toEqual({
          gone: false,
          external: false,
          icon: 'otbr',
          modeText: 'Thread border router',
          modeSub: '',
          fwText: 'spinel 1.4.0',
          fwSub: 'esp32c6',
          idSub: '',
          state: { text: 'Running', tone: 'ok' },
          activity: '10 frames in · 1 drops',
        });
      });
    });
    describe('on a proxy with a peer', () => {
      it('names the peer and the proxy state', () => {
        const v = rowView(OLLY, SNAP);
        expect(v.icon).toBe('rcp-proxy');
        expect(v.modeText).toBe('RCP proxy');
        expect(v.state).toEqual({ text: 'Connected', tone: 'ok' });
        expect(v.activity).toBe('to 192.168.1.20:9999');
        expect(v.fwText).toBe('spinel 1.4.0-Koenkk');
        expect(v.fwSub).toBe('—');
      });
    });
    describe('on a stored mode that does not fit', () => {
      it('reads "Off, stored: …" with the error', () => {
        const v = rowView(EZSP, SNAP);
        expect(v.icon).toBe('off');
        expect(v.modeText).toBe('Off, stored: Thread border router');
        expect(v.modeSub).toBe('stored mode otbr needs spinel; detected ezsp');
      });
    });
    describe('on an unplugged radio', () => {
      it('says the mode applies when back', () => {
        const v = rowView(SLZB, SNAP);
        expect(v).toMatchObject({
          gone: true,
          icon: 'gone',
          modeText: 'RCP proxy (when back)',
          state: { text: 'Unplugged', tone: 'plain' },
          activity: 'Settings are kept',
        });
      });
    });
    describe('on missing firmware, chip or version', () => {
      it('reads a dash', () => {
        expect(rowView({ ...C6, firmware: null }, SNAP)).toMatchObject({ fwText: '—', fwSub: '' });
        expect(
          rowView({ ...C6, firmware: { type: 'spinel', version: '', chip: null } }, SNAP),
        ).toMatchObject({
          fwText: 'spinel —',
          fwSub: '—',
        });
      });
    });
    describe('on the states', () => {
      it.each([
        [{ state: 'fault', error: 'drain_timeout' }, 'Fault: drain_timeout', 'bad'],
        [{ state: 'starting' }, 'Starting', 'warn'],
        [{ state: 'busy' }, 'Busy', 'warn'],
        [{ state: 'idle' }, 'Idle', 'plain'],
      ])('%j', (over, text, tone) => {
        expect(rowView({ ...C6, ...over } as ChannelInfo, SNAP).state).toEqual({ text, tone });
      });
      it('a proxy in backoff warns with the last error', () => {
        const backoff = (last_error: string | null) =>
          ({
            ...OLLY,
            rcp_proxy: { ...OLLY.rcp_proxy, state: 'backoff', last_error },
          }) as ChannelInfo;
        expect(rowView(backoff('tcp port 6638: Address already in use'), SNAP).state).toEqual({
          text: 'Backoff: tcp port 6638: Address already in use',
          tone: 'warn',
        });
        expect(rowView(backoff(null), SNAP).state).toEqual({ text: 'Backoff', tone: 'warn' });
      });
      it('a listening or dialing proxy says so', () => {
        const p = (rp: object) =>
          ({ ...OLLY, rcp_proxy: { ...OLLY.rcp_proxy, ...rp } }) as ChannelInfo;
        expect(rowView(p({ peer: null }), SNAP).activity).toBe('dialing host.local:9999');
        expect(rowView(p({ peer: null, direction: 'listen' }), SNAP).activity).toBe(
          'waiting on port 9999',
        );
      });
    });
    describe('on USB/IP on', () => {
      it('keeps the stored mode in words and names the reason', () => {
        const on = snap([C6, { ...OLLY, mode: 'unavailable', channel_reason: null }], {
          usbip: true,
        });
        const v = rowView(on.channels[1] as ChannelInfo, on);
        expect(v).toMatchObject({
          external: true,
          gone: true,
          icon: 'rcp-proxy',
          modeText: 'RCP proxy (when USB/IP is off)',
          state: { text: 'USB/IP', tone: 'plain' },
          activity: USBIP_REASON,
        });
      });
    });
    describe('on a standby dongle', () => {
      it('shows Standby, the stored mode and the reason, not greyed', () => {
        expect(rowView(SONOFF_STANDBY, SNAP_STANDBY)).toMatchObject({
          gone: false,
          icon: 'otbr',
          modeText: 'Thread border router (stored)',
          state: { text: 'Standby', tone: 'plain' },
          activity: 'usb-10c4-ea60-abc123 is open',
        });
      });
    });
  });

  describe('cardWhy', () => {
    it('USB/IP blocks every mode', () => {
      const on = snap([C6, OLLY], { usbip: true });
      for (const m of ['off', 'otbr', 'rcp-proxy', 'ziggurat'])
        expect(cardWhy(m, OLLY, on)).toBe('USB/IP is on: turn it off to change the mode.');
      expect(cardWhy('off', C6, on)).toBe('');
    });
    it('a mode not in this build', () => {
      expect(cardWhy('ziggurat', OLLY, SNAP)).toBe('Not in this build');
      expect(cardWhy('ziggurat', OLLY, SNAP_ZIG)).toBe('');
      expect(cardWhy('rcp-proxy', OLLY, snap([OLLY], { available_modes: ['off', 'otbr'] }))).toBe(
        'Not in this build',
      );
    });
    it('an unplugged radio keeps only its stored mode', () => {
      expect(cardWhy('off', SLZB, SNAP)).toBe('Plug it in to change the mode.');
      expect(cardWhy('rcp-proxy', SLZB, SNAP)).toBe('');
    });
    it('otbr on a standby dongle with unknown firmware asks to detect it', () => {
      const unknown = [
        { ...SONOFF_STANDBY, firmware: null },
        { ...SONOFF_STANDBY, firmware: { type: 'unknown', version: null, chip: null } },
      ];
      for (const ch of unknown as ChannelInfo[]) {
        expect(cardWhy('otbr', ch, SNAP_STANDBY)).toBe(UNDETECTED_TEXT);
        expect(cardWhy('ziggurat', ch, SNAP_STANDBY)).toBe('');
        expect(cardWhy('rcp-proxy', ch, SNAP_STANDBY)).toBe('');
      }
      expect(cardWhy('otbr', { ...OLLY_OPEN, firmware: null }, SNAP_STANDBY)).toBe('');
    });
    it('a firmware that cannot run the mode', () => {
      expect(cardWhy('otbr', EZSP, SNAP)).toBe('Needs an OpenThread RCP; this stick runs EZSP.');
      expect(
        cardWhy('otbr', { ...EZSP, firmware: { type: 'znp', version: null, chip: null } }, SNAP),
      ).toBe('Needs an OpenThread RCP; this stick runs Z-Stack.');
    });
    it('rcp-proxy without a driver', () => {
      expect(cardWhy('rcp-proxy', { ...OLLY, rcp_proxy: null }, SNAP)).toBe(
        'No driver for this adapter.',
      );
    });
  });

  describe('threadElsewhere', () => {
    it("the board's otbr_channel wins over stored modes", () => {
      const s = snap([EZSP, C6, OLLY]);
      expect(threadElsewhere(s, OLLY, RUNNING)?.label).toBe('ESP32-C6 (built-in)');
    });
    it('stored modes are the fallback without one', () => {
      expect(threadElsewhere(snap([EZSP, C6, OLLY]), OLLY, NO_RADIO)?.label).toBe(
        'Sonoff ZBDongle-E',
      );
    });
    it('the radio Thread runs on has none', () => {
      expect(threadElsewhere(SNAP, C6, RUNNING)).toBeNull();
    });
    it('an unknown otbr_channel is a stub with its id', () => {
      expect(threadElsewhere(SNAP, OLLY, { ...RUNNING, otbr_channel: 'usb-x' })).toEqual({
        id: 'usb-x',
        label: 'usb-x',
      });
    });
  });

  describe('rebootNote', () => {
    const ZIG = { ...OLLY, mode: 'ziggurat', stored_mode: 'ziggurat' } as ChannelInfo;
    const s = snap([C6, ZIG], { available_modes: ['off', 'otbr', 'rcp-proxy', 'ziggurat'] });
    const sNoThread = snap([{ ...C6, mode: 'off', stored_mode: 'off' }, ZIG]);
    it.each([
      [
        'entering Zigbee while Thread runs elsewhere',
        snap([C6, OLLY]),
        OLLY,
        'ziggurat',
        RUNNING,
        RESTART,
      ],
      ['leaving Zigbee while Thread runs elsewhere', s, ZIG, 'off', RUNNING, RESTART],
      [
        'otbr on the Zigbee radio',
        s,
        ZIG,
        'otbr',
        RUNNING,
        'Saving reboots the board and moves Thread from ESP32-C6 (built-in) to this radio; Zigbee stops. Thread devices lose the border router for about 20 s.',
      ],
      [
        'entering Zigbee without Thread',
        snap([{ ...C6, mode: 'off', stored_mode: 'off' }, OLLY]),
        OLLY,
        'ziggurat',
        NO_RADIO,
        REBOOT_ONLY,
      ],
      ['leaving Zigbee without Thread', sNoThread, ZIG, 'off', NO_RADIO, REBOOT_ONLY],
      [
        'otbr on the Zigbee radio without Thread',
        sNoThread,
        ZIG,
        'otbr',
        NO_RADIO,
        'Saving reboots the board and starts Thread on this radio; Zigbee stops.',
      ],
      [
        'an unplugged radio stored as Zigbee',
        SNAP,
        { ...SLZB, stored_mode: 'ziggurat' },
        'off',
        RUNNING,
        '',
      ],
      [
        'Zigbee on the radio Thread runs on',
        SNAP_ZIG,
        C6,
        'ziggurat',
        RUNNING,
        'Saving reboots the board and starts Zigbee on this radio. Thread stops: no other radio runs it, so its devices lose the border router until you set another radio to Thread.',
      ],
      ['a change that does not touch Zigbee', SNAP, OLLY, 'off', RUNNING, ''],
    ] as const)('%s', (_name, sn, ch, pick, status, text) => {
      expect(rebootNote(sn, ch as ChannelInfo, pick, status)).toBe(text);
    });
  });

  describe('closingNote', () => {
    const SONOFF = SONOFF_STANDBY;
    it('rcp-proxy on a standby dongle closes the open one', () => {
      expect(closingNote(SNAP_STANDBY, SONOFF, 'rcp-proxy')).toBe(
        'Saving closes OllyZig CC2652P; it goes off.',
      );
    });
    it.each(['otbr', 'ziggurat'])('%s also reboots the board', (pick) => {
      expect(closingNote(SNAP_STANDBY, SONOFF, pick)).toBe(
        'Saving closes OllyZig CC2652P; it goes off. The board also reboots.',
      );
    });
    it('off, the open dongle itself and a free slot say nothing', () => {
      expect(closingNote(SNAP_STANDBY, SONOFF, 'off')).toBe('');
      expect(closingNote(SNAP_STANDBY, OLLY_OPEN, 'otbr')).toBe('');
      expect(closingNote({ ...SNAP_STANDBY, usb_open_max: 2 }, SONOFF, 'rcp-proxy')).toBe('');
    });
    it('closing the radio that runs Thread or Zigbee stops it and reboots', () => {
      const t = snap([C6, OLLY_THREAD, SONOFF], { usb_open_max: 1 });
      expect(closingNote(t, SONOFF, 'rcp-proxy')).toBe(
        'Saving closes OllyZig CC2652P; it goes off and Thread stops. The board reboots.',
      );
      expect(closingNote(t, SONOFF, 'otbr')).toBe(
        'Saving closes OllyZig CC2652P; it goes off. The board also reboots.',
      );
      const z = snap([C6, { ...OLLY_OPEN, mode: 'ziggurat', stored_mode: 'ziggurat' }, SONOFF], {
        usb_open_max: 1,
      });
      expect(closingNote(z, SONOFF, 'rcp-proxy')).toBe(
        'Saving closes OllyZig CC2652P; it goes off and Zigbee stops. The board reboots.',
      );
    });
    it('an unplugged radio holding Thread or Zigbee is stored off', () => {
      expect(closingNote(SNAP_HOLDER, OLLY_IDLE, 'rcp-proxy')).toBe(
        'SLZB-06 stops holding Thread: only one USB radio keeps a mode, so it is stored off.',
      );
      expect(closingNote(SNAP_HOLDER, OLLY_IDLE, 'otbr')).toBe('');
      expect(closingNote(SNAP_HOLDER, OLLY_IDLE, 'off')).toBe('');
      expect(closingNote(SNAP_ZIG_HOLDER, OLLY_IDLE, 'rcp-proxy')).toContain(
        'SLZB-06 stops holding Zigbee',
      );
      expect(closingNote(SNAP_ZIG_HOLDER, OLLY_IDLE, 'ziggurat')).toBe('');
      expect(closingNote(SNAP_ZIG_HOLDER, OLLY_IDLE, 'otbr')).toContain(
        'SLZB-06 stops holding Zigbee',
      );
    });
    it('a holder in rcp-proxy and the built-in radio are never named', () => {
      expect(
        closingNote(snap([C6, OLLY_IDLE, SLZB], { usb_open_max: 1 }), OLLY_IDLE, 'rcp-proxy'),
      ).toBe('');
      expect(
        closingNote(
          snap([C6, OLLY_IDLE, { ...SLZB, stored_mode: 'off' }], { usb_open_max: 1 }),
          OLLY_IDLE,
          'rcp-proxy',
        ),
      ).toBe('');
    });
  });

  describe('plan', () => {
    describe('on a changed proxy port alone', () => {
      it('sends only what changed', () => {
        expect(plan(OLLY, SNAP, draft(OLLY, { port: '7000' }), RUNNING)).toEqual({
          requests: [{ rcp_proxy: { port: 7000 } }],
          move: false,
        });
      });
    });
    describe('on nothing changed', () => {
      it('sends nothing', () => {
        expect(plan(OLLY, SNAP, draft(OLLY), RUNNING)).toEqual({ requests: [], move: false });
      });
    });
    describe('on baud and flow', () => {
      it('sends the line settings', () => {
        expect(plan(OLLY, SNAP, draft(OLLY, { baud: '230400', flow: false }), RUNNING)).toEqual({
          requests: [{ baud: 230400, flow_control: false }],
          move: false,
        });
      });
    });
    describe('on a mode change', () => {
      it('sends the mode alone', () => {
        expect(reqs(OLLY, SNAP, draft(OLLY, { pick: 'off', touched: true }), RUNNING)).toEqual([
          { mode: 'off' },
        ]);
      });
    });
    describe('on a hidden proxy panel (pick is not rcp-proxy)', () => {
      it('sends no proxy settings', () => {
        expect(
          reqs(OLLY, SNAP, draft(OLLY, { pick: 'otbr', touched: true, port: '7000' }), RUNNING),
        ).toEqual([{ mode: 'off' }, { mode: 'otbr' }]);
      });
    });
    describe('on settings and an otbr pick together', () => {
      it('sends the settings first, the mode after them', () => {
        expect(
          plan(OLLY, SNAP, draft(OLLY, { pick: 'otbr', touched: true, baud: '230400' }), RUNNING),
        ).toEqual({ requests: [{ baud: 230400 }, { mode: 'off' }, { mode: 'otbr' }], move: true });
      });
    });
    describe('on otbr picked on an idle radio', () => {
      it('sends otbr alone', () => {
        const idle = { ...OLLY, mode: 'off', stored_mode: 'off' } as ChannelInfo;
        expect(reqs(idle, SNAP, draft(idle, { pick: 'otbr', touched: true }), RUNNING)).toEqual([
          { mode: 'otbr' },
        ]);
      });
    });
    describe('on an unplugged radio', () => {
      it('sends settings only, no mode', () => {
        expect(
          reqs(
            SLZB,
            SNAP,
            draft(SLZB, { pick: 'rcp-proxy', touched: true, port: '7000' }),
            RUNNING,
          ),
        ).toEqual([{ rcp_proxy: { port: 7000 } }]);
      });
    });
    describe('on a standby dongle', () => {
      it('picking its stored mode is a change', () => {
        expect(
          reqs(
            SONOFF_STANDBY,
            SNAP_STANDBY,
            draft(SONOFF_STANDBY, { pick: 'otbr', touched: true }),
            RUNNING,
          ),
        ).toEqual([{ mode: 'otbr' }]);
      });
    });
    describe('on bad values', () => {
      it.each([
        [{ port: '0' }, 'The port must be a number from 1 to 65535.'],
        [{ port: '65536' }, 'The port must be a number from 1 to 65535.'],
        [{ port: 'x' }, 'The port must be a number from 1 to 65535.'],
        [{ host: '  ' }, 'Connect needs the host to dial.'],
        [{ host: 'h'.repeat(64) }, 'The host is at most 63 characters.'],
      ])('%j is refused', (over, error) => {
        expect(plan(OLLY, SNAP, draft(OLLY, over), RUNNING)).toEqual({ error });
      });
    });
    describe('on USB/IP on', () => {
      it('line settings still go without a mode', () => {
        const on = snap([C6, { ...OLLY, mode: 'unavailable' }], { usbip: true });
        const ch = on.channels[1] as ChannelInfo;
        expect(reqs(ch, on, draft(ch, { baud: '230400' }), RUNNING)).toEqual([{ baud: 230400 }]);
      });
    });
  });

  describe('errorText', () => {
    const body = (error: string, detail?: string) => ({ error, detail: detail ?? null });
    it.each([
      [409, 'mode_taken', 'Another radio already runs this mode.'],
      [409, 'incompatible', "The radio's firmware does not fit this mode."],
      [409, 'unavailable', 'The radio is not plugged in or has no driver.'],
      [409, 'not_available', 'This mode is not in this build.'],
      [
        409,
        'c6_busy',
        'The on-board radio is busy: a firmware job runs, or a client is connected to its proxy.',
      ],
      [409, 'drain_timeout', 'The previous radio did not stop in time, so Thread did not move.'],
      [409, 'port_taken', "Another radio's proxy already listens on this port."],
      [409, 'undetected', UNDETECTED_TEXT],
      [404, 'unknown_channel', 'This radio is no longer known to the board.'],
      [409, 'in_use', 'This radio is in use. Only an unplugged radio can be forgotten.'],
      [503, 'not_started', 'The radio service is not running yet. Try again in a moment.'],
      [500, 'failed', 'The change failed on the board.'],
      [409, 'busy', 'The board is busy. Try again in a moment.'],
      [400, 'bad_value', 'Refused (a value is not accepted).'],
    ])('%i %s', (status, code, text) => {
      expect(errorText(status, body(code))).toBe(text);
    });
    it('adds the detail where the board gives one', () => {
      expect(errorText(409, body('probe_failed', 'no spinel answer'))).toBe(
        'The test run failed: no spinel answer. Thread stays where it is.',
      );
      expect(errorText(409, body('busy', 'a move runs'))).toBe(
        'The board is busy: a move runs. Try again in a moment.',
      );
      expect(errorText(400, body('bad_value', 'rcp_proxy.port'))).toBe('Refused: rcp_proxy.port.');
      expect(errorText(409, body('port_taken', 'udp 9999'))).toBe(
        "Another radio's proxy already listens on this port. (udp 9999)",
      );
      expect(errorText(500, body('failed', 'nvs'))).toBe('The change failed on the board (nvs).');
    });
    it('falls back to errorMessage', () => {
      expect(errorText(503, body('mux_busy'))).toBe('Not available now: mux_busy');
      expect(errorText(500, null)).toBe('Request failed (HTTP 500)');
    });
  });

  describe('saveFailureText', () => {
    const refused = { status: 409, body: { error: 'mode_taken', detail: null } };
    const ok = { status: 200, body: {} };
    it('a single refusal gives its reason alone', () => {
      expect(saveFailureText([{ mode: 'otbr' }], [refused])).toBe(
        'Another radio already runs this mode.',
      );
    });
    it('settings done then mode refused says both', () => {
      expect(saveFailureText([{ baud: 230400 }, { mode: 'otbr' }], [ok, refused])).toBe(
        'The settings were saved, but the mode change failed: Another radio already runs this mode.',
      );
    });
    it('off done then otbr refused says the radio was switched off', () => {
      const probe = { status: 409, body: { error: 'probe_failed', detail: 'no spinel answer' } };
      expect(saveFailureText([{ mode: 'off' }, { mode: 'otbr' }], [ok, probe])).toBe(
        'The radio was switched off (its proxy stopped), but Thread did not start on it. The test run failed: no spinel answer. Thread stays where it is.',
      );
      expect(
        saveFailureText(
          [{ baud: 1 }, { mode: 'off' }, { mode: 'otbr' }],
          [ok, ok, { status: 0, body: null, message: 'timeout' }],
        ),
      ).toBe(
        'The settings were saved and the radio was switched off (its proxy stopped), but Thread did not start on it. timeout',
      );
    });
  });

  describe('threadChip', () => {
    it.each([
      [
        { ...RUNNING },
        'ESP32-C6 (built-in)',
        { text: 'Thread runs on: ESP32-C6 (built-in)', tone: 'ok' },
      ],
      [NO_RADIO, null, { text: 'No radio in Thread mode', tone: 'warn' }],
      [
        { ...NO_RADIO, otbr_channel: 'usb-10c4-ea60-abc123', fault_reason: 'radio unplugged' },
        'OllyZig CC2652P',
        { text: 'Thread on OllyZig CC2652P: radio unplugged', tone: 'warn' },
      ],
      [
        { ...RUNNING, mode: 'STARTING' },
        null,
        { text: 'Thread on builtin-c6: starting', tone: 'warn' },
      ],
      [
        { ...RUNNING, mode: 'RADIO_FAULT', fault_reason: 'x' },
        'C6',
        { text: 'Thread on C6: fault: x', tone: 'warn' },
      ],
    ])('%j', (status, label, chip) => {
      expect(threadChip(status, label)).toEqual(chip);
    });
    it('is null without otbr_channel (an older board) or a status', () => {
      const { otbr_channel: _, ...old } = RUNNING;
      expect(threadChip(old, null)).toBeNull();
      expect(threadChip(null, null)).toBeNull();
    });
  });

  describe('subtitle and proxyOf', () => {
    it('subtitle names the id and the firmware', () => {
      expect(subtitle(C6)).toBe('builtin-c6 · spinel 1.4.0 · esp32c6');
      expect(subtitle({ ...C6, firmware: null })).toBe('builtin-c6');
    });
    it('proxyOf has defaults for no proxy', () => {
      expect(proxyOf({ ...OLLY, rcp_proxy: null })).toEqual({
        direction: 'listen',
        adapter: 'tcp',
        port: 6638,
        host: '',
        framing: 'hdlc',
      });
      expect(proxyOf(OLLY)).toEqual({
        direction: 'connect',
        adapter: 'udp',
        port: 9999,
        host: 'host.local',
        framing: 'raw',
      });
    });
  });

  describe('USB port speed', () => {
    it('usbValid needs the four fields', () => {
      expect(
        [
          USB_KIT,
          { ...USB_KIT, speed: 'x' },
          { ...USB_KIT, active: undefined },
          { ...USB_KIT, default: 'slow' },
          { ...USB_KIT, hub: 'no' },
          null,
        ].map((u) => usbValid(u)),
      ).toEqual([true, false, false, false, false, false]);
    });
    it('the hub note shows only for a hub on a High-Speed port', () => {
      expect(usbHubNote({ ...USB_KIT, hub: true, active: 'high' })).toBe(
        'Radios behind a hub need USB port speed Full-Speed',
      );
      expect(usbHubNote({ ...USB_KIT, hub: true })).toBe('');
      expect(usbHubNote({ ...USB_KIT, active: 'high' })).toBe('');
    });
    it('a restart is needed while the stored speed differs from the active one', () => {
      expect(usbRestartNeeded({ ...USB_KIT, active: 'high' })).toBe(true);
      expect(usbRestartNeeded(USB_KIT)).toBe(false);
    });
    it('the cost line names the board default', () => {
      expect(usbCost(USB_KIT)).toContain('12 Mbit/s');
      expect(usbCost(USB_KIT)).toMatch(/Board default: Full-Speed\.$/);
    });
  });
  describe('errorText (wired radios)', () => {
    const body = (error: string, detail?: string) => ({ error, detail: detail ?? null });
    describe('on pin_unavailable or pin_taken with a detail', () => {
      it('is "Refused: <detail>."', () => {
        expect(errorText(409, body('pin_unavailable', LOCK_REASON))).toBe(
          `Refused: ${LOCK_REASON}.`,
        );
        expect(errorText(409, body('pin_taken', 'pins.rx: GPIO 21 is used by uart-1'))).toBe(
          'Refused: pins.rx: GPIO 21 is used by uart-1.',
        );
      });
      it('without a detail says what kind of refusal it is', () => {
        expect(errorText(409, body('pin_unavailable'))).toBe('A pin is not usable on this board.');
        expect(errorText(409, body('pin_taken'))).toBe('A pin is used by the other wired radio.');
      });
    });
    describe('on no_free_port', () => {
      it('says to delete one first', () => {
        expect(errorText(409, body('no_free_port'))).toBe(
          'The board takes 2 wired radios. Delete one first.',
        );
      });
    });
    describe('on no_free_channel', () => {
      it('says to forget an unplugged USB radio', () => {
        expect(errorText(409, body('no_free_channel'))).toBe(
          'The board remembers 8 radios and all are used. Forget an unplugged USB radio first.',
        );
      });
    });
    describe('on in_use with a detail', () => {
      it('shows the detail', () => {
        expect(
          errorText(
            409,
            body('in_use', 'pins change only while the mode is off: set it off first'),
          ),
        ).toBe('Refused: pins change only while the mode is off: set it off first.');
      });
    });
    describe('on in_use without one', () => {
      it("keeps today's text", () => {
        expect(errorText(409, body('in_use'))).toBe(
          'This radio is in use. Only an unplugged radio can be forgotten.',
        );
      });
    });
  });

  describe('rowView (wired radios)', () => {
    describe('on a wired radio', () => {
      it('idSub is its pins line', () => {
        expect(rowView(WIRED, SNAP_WIRED, PINS).idSub).toBe('uart-1 · pins 7 TX, 11 RX, 13 reset');
        expect(rowView(WIRED, SNAP_WIRED).idSub).toBe(
          'uart-1 · GPIO 23 TX, GPIO 21 RX, GPIO 20 reset',
        );
      });
      it('in Off with its firmware detected shows the firmware and Idle', () => {
        const v = rowView(WIRED, SNAP_WIRED, PINS);
        expect(v.fwText).toBe('spinel 1.4.0');
        expect(v.state).toEqual({ text: 'Idle', tone: 'plain' });
        expect(v.gone).toBe(false);
      });
    });
    describe('on a locked radio', () => {
      it('the state is "Locked" in the bad tone and the activity is the board\'s reason', () => {
        const v = rowView(WIRED_LOCKED, SNAP_WIRED, PINS);
        expect(v.state).toEqual({ text: 'Locked', tone: 'bad' });
        expect(v.activity).toBe(LOCK_REASON);
      });
    });
    describe('on a wired radio in Off with an error (nothing answering)', () => {
      it('the reason shows under the firmware', () => {
        const v = rowView(WIRED_SILENT, SNAP_WIRED, PINS);
        expect(v.fwText).toBe('—');
        expect(v.fwSub).toBe(NO_ANSWER);
        expect(v.state).toEqual({ text: 'Idle', tone: 'plain' });
      });
      it('also when an earlier firmware record is still there', () => {
        const v = rowView({ ...WIRED, error: NO_ANSWER }, SNAP_WIRED, PINS);
        expect(v.fwText).toBe('spinel 1.4.0');
        expect(v.fwSub).toBe(NO_ANSWER);
      });
    });
    describe('on a wired radio while the board checks its firmware (channel_state reinit)', () => {
      it('the firmware cell says "Checking…" and the state is "Starting"', () => {
        const v = rowView(WIRED_CHECKING, SNAP_WIRED, PINS);
        expect(v.fwText).toBe('Checking…');
        expect(v.fwSub).toBe('');
        expect(v.state).toEqual({ text: 'Starting', tone: 'warn' });
      });
    });
    describe('on a wired radio that is unavailable for a moment (a rewire or a delete closes it)', () => {
      it('the state is "Restarting", not "Unplugged"', () => {
        const v = rowView({ ...WIRED, mode: 'unavailable' }, SNAP_WIRED, PINS);
        expect(v.state).toEqual({ text: 'Restarting', tone: 'warn' });
        expect(v.gone).toBe(false);
        expect(v.icon).toBe('off');
        expect(v.modeText).toBe('Off');
        expect(v.activity).toBe('');
      });
    });
    describe('on the built-in radio or a USB dongle', () => {
      it("idSub is ''", () => {
        expect(rowView(C6, SNAP_WIRED, PINS).idSub).toBe('');
        expect(rowView(OLLY, SNAP_WIRED, PINS).idSub).toBe('');
        expect(rowView(SLZB, SNAP, PINS).state.text).toBe('Unplugged');
      });
    });
  });

  describe('cardWhy (wired radios)', () => {
    describe('on a locked radio and a mode other than Off', () => {
      it('says it is locked', () => {
        for (const m of ['otbr', 'rcp-proxy', 'ziggurat'])
          expect(cardWhy(m, WIRED_LOCKED, SNAP_WIRED)).toBe(
            'Locked: it uses a pin of the maintenance jumper.',
          );
      });
    });
    describe('on a locked radio and Off', () => {
      it("is ''", () => {
        expect(cardWhy('off', WIRED_LOCKED, SNAP_WIRED)).toBe('');
      });
    });
    describe('on a wired radio whose firmware was not detected', () => {
      it('Thread and Zigbee say so; Off and the proxy can be picked', () => {
        const why = 'No firmware answered on its pins: check the wiring.';
        expect(cardWhy('otbr', WIRED_SILENT, SNAP_WIRED)).toBe(why);
        expect(cardWhy('ziggurat', WIRED_SILENT, SNAP_WIRED)).toBe(why);
        expect(cardWhy('off', WIRED_SILENT, SNAP_WIRED)).toBe('');
        expect(cardWhy('rcp-proxy', WIRED_SILENT, SNAP_WIRED)).toBe('');
      });
    });
    describe('on a wired radio with its firmware detected', () => {
      it('every mode can be picked', () => {
        for (const m of ['off', 'otbr', 'rcp-proxy', 'ziggurat'])
          expect(cardWhy(m, WIRED, SNAP_WIRED)).toBe('');
      });
    });
    describe('on a wired radio while the board checks its firmware', () => {
      it('Thread and Zigbee wait for the check; Off and the proxy can be picked', () => {
        const why = 'The board is checking its firmware: try again in a moment.';
        expect(cardWhy('otbr', WIRED_CHECKING, SNAP_WIRED)).toBe(why);
        expect(cardWhy('ziggurat', WIRED_CHECKING, SNAP_WIRED)).toBe(why);
        expect(cardWhy('off', WIRED_CHECKING, SNAP_WIRED)).toBe('');
        expect(cardWhy('rcp-proxy', WIRED_CHECKING, SNAP_WIRED)).toBe('');
      });
    });
    describe('on a wired radio that is unavailable for a moment', () => {
      it('does not say to plug it in', () => {
        expect(cardWhy('otbr', { ...WIRED, mode: 'unavailable' }, SNAP_WIRED)).toBe(
          'The radio is restarting: try again in a moment.',
        );
      });
    });
  });

  describe('plan (wired radios)', () => {
    const wiring = draftOf(WIRED);
    describe('on a wired radio with only the name changed', () => {
      it('one request: {label}, without the spaces around the name', () => {
        const d = draft(WIRED, { wiring: { ...wiring, name: '  Hall radio ' } });
        expect(plan(WIRED, SNAP_WIRED, d, RUNNING)).toEqual({
          requests: [{ label: 'Hall radio' }],
          move: false,
        });
      });
    });
    describe('on nothing changed', () => {
      it('sends nothing', () => {
        expect(reqs(WIRED, SNAP_WIRED, draft(WIRED), RUNNING)).toEqual([]);
      });
    });
    describe('on new pins while the mode is Off', () => {
      it('one request: {pins}, together with any other changed setting', () => {
        const d = draft(WIRED, { wiring: { ...wiring, name: 'New', tx: '3' }, baud: '115200' });
        expect(reqs(WIRED, SNAP_WIRED, d, RUNNING)).toEqual([
          {
            label: 'New',
            pins: { tx: 3, rx: 21, rts: null, cts: null, reset: 20 },
            baud: 115200,
          },
        ]);
      });
    });
    describe('on new pins and a mode picked', () => {
      it('the settings request with the pins, then {mode} alone', () => {
        const d = draft(WIRED, {
          wiring: { ...wiring, reset: '' },
          pick: 'rcp-proxy',
          touched: true,
          port: '7000',
        });
        expect(reqs(WIRED, SNAP_WIRED, d, RUNNING)).toEqual([
          {
            pins: { tx: 23, rx: 21, rts: null, cts: null, reset: null },
            rcp_proxy: { port: 7000 },
          },
          { mode: 'rcp-proxy' },
        ]);
      });
    });
    describe('on the same pins as stored', () => {
      it('the request holds no pins', () => {
        const d = draft(WIRED, { baud: '115200' });
        expect(reqs(WIRED, SNAP_WIRED, d, RUNNING)).toEqual([{ baud: 115200 }]);
      });
    });
    describe('on RTS or CTS dropped while flow control is stored on', () => {
      it('the request holds the pins and flow_control false', () => {
        const d = draft(WIRED_FLOW, { wiring: { ...draftOf(WIRED_FLOW), rts: '', cts: '' } });
        expect(reqs(WIRED_FLOW, SNAP_WIRED, d, RUNNING)).toEqual([
          { pins: { tx: 23, rx: 21, rts: null, cts: null, reset: 20 }, flow_control: false },
        ]);
      });
    });
    describe('on RTS and CTS added and flow control ticked', () => {
      it('the request holds the pins and flow_control true', () => {
        const d = draft(WIRED, { wiring: { ...wiring, rts: '3', cts: '2' }, flow: true });
        expect(reqs(WIRED, SNAP_WIRED, d, RUNNING)).toEqual([
          { pins: { tx: 23, rx: 21, rts: 3, cts: 2, reset: 20 }, flow_control: true },
        ]);
      });
    });
    describe('on flow control ticked without RTS and CTS', () => {
      it('sends no flow control', () => {
        expect(reqs(WIRED, SNAP_WIRED, draft(WIRED, { flow: true }), RUNNING)).toEqual([]);
      });
    });
    describe('on a stored mode that is not Off', () => {
      const run = {
        ...WIRED,
        mode: 'rcp-proxy',
        stored_mode: 'rcp-proxy',
        state: 'running',
      } as ChannelInfo;
      it('the request never holds pins', () => {
        const d = draft(run, { wiring: { ...wiring, name: 'N' }, baud: '115200' });
        expect(reqs(run, SNAP_WIRED, d, RUNNING)).toEqual([{ label: 'N', baud: 115200 }]);
      });
      it('changed pins (the mode left Off while the dialog was open) are an error, and nothing is sent', () => {
        const d = draft(run, { wiring: { ...wiring, name: 'N', tx: '3' } });
        expect(plan(run, SNAP_WIRED, d, RUNNING)).toEqual({
          error:
            "The wiring was not changed: the radio's mode is not Off any more. Set the mode to Off and save, then change the wiring.",
        });
      });
    });
    describe('on a locked radio and a mode other than Off', () => {
      it('is an error, and nothing is sent', () => {
        const d = draft(WIRED_LOCKED, { pick: 'rcp-proxy', touched: true });
        expect(plan(WIRED_LOCKED, SNAP_WIRED, d, RUNNING)).toEqual({
          error: 'Locked: it uses a pin of the maintenance jumper.',
        });
      });
      it('Off, a rename and a rewire are sent', () => {
        const d = draft(WIRED_LOCKED, {
          pick: 'off',
          touched: true,
          wiring: { ...draftOf(WIRED_LOCKED), name: 'N' },
        });
        expect(reqs(WIRED_LOCKED, SNAP_WIRED, d, RUNNING)).toEqual([{ label: 'N' }]);
      });
    });
    describe('on a speed from the eight of the API', () => {
      it('{baud} goes with the settings', () => {
        expect(reqs(WIRED, SNAP_WIRED, draft(WIRED, { baud: '2000000' }), RUNNING)).toEqual([
          { baud: 2000000 },
        ]);
      });
    });
    describe('on a wiring problem (checkWiring)', () => {
      it('is {error} with its text and field, and no request', () => {
        const d = draft(WIRED, { wiring: { ...wiring, name: ' ' }, baud: '115200' });
        expect(plan(WIRED, SNAP_WIRED, d, RUNNING)).toEqual({
          error: 'Give the radio a name.',
          field: 'name',
        });
        const twice = draft(WIRED, { wiring: { ...wiring, rx: '23' } });
        expect(plan(WIRED, SNAP_WIRED, twice, RUNNING)).toEqual({
          error: 'GPIO 23 is picked twice: for TX and RX.',
          field: 'rx',
        });
      });
    });
    describe('on a locked radio rewired clear of the jumper', () => {
      it('sends the pins', () => {
        const d = draft(WIRED_LOCKED, { wiring: { ...draftOf(WIRED_LOCKED), tx: '23' } });
        expect(reqs(WIRED_LOCKED, SNAP_WIRED, d, RUNNING)).toEqual([
          { pins: { tx: 23, rx: 21, rts: null, cts: null, reset: 20 } },
        ]);
      });
    });
    describe('on a radio that is not wired', () => {
      it('the requests are as today', () => {
        expect(plan(OLLY, SNAP, draft(OLLY, { baud: '230400', flow: false }), RUNNING)).toEqual({
          requests: [{ baud: 230400, flow_control: false }],
          move: false,
        });
        expect(reqs(C6, SNAP, draft(C6, { baud: '115200' }), RUNNING)).toEqual([]);
      });
    });
  });
});
