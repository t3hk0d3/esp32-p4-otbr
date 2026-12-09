import { describe, expect, it } from 'vitest';
import {
  adopt,
  announcedText,
  bgpHiddenNote,
  bgpNote,
  bodyFromDraft,
  dirtyCount,
  draftFromState,
  fieldError,
  methodHint,
  ownPrefixNote,
  pdRows,
  ripngRows,
  sessionRows,
  stateChip,
  visibleSections,
} from '../../../src/pages/routing/logic';
import { BGP_STATE, PD_STATE, rt, withStatus } from './fixtures';

const NNBSP = ' ';

describe('routing.logic', () => {
  describe('draftFromState', () => {
    it('turns the stored settings into strings as typed', () => {
      expect(draftFromState(BGP_STATE)).toEqual({
        method: 'bgp',
        omr_mode: 'custom',
        omr_prefix: '2001:db8:42:100::/64',
        announce_ula: true,
        local_asn: '4200000001',
        router_id: '',
        hold_time: '90',
        peers: [{ address: '2001:db8:42::1', asn: '4200000001' }],
      });
    });

    it('gives empty strings and no peers for a missing bgp object, and auto for a missing omr', () => {
      const { bgp: _b, ...noBgp } = PD_STATE;
      const d = draftFromState({ ...noBgp, omr: undefined } as never);
      expect(d.local_asn).toBe('');
      expect(d.hold_time).toBe('');
      expect(d.peers).toEqual([]);
      expect(d.omr_mode).toBe('auto');
      expect(d.omr_prefix).toBe('');
    });
  });

  describe('bodyFromDraft', () => {
    it('sends the whole settings with numbers, for bgp and custom', () => {
      expect(bodyFromDraft(draftFromState(BGP_STATE))).toEqual({
        method: 'bgp',
        omr: { mode: 'custom', prefix: '2001:db8:42:100::/64' },
        announce_ula: true,
        bgp: {
          local_asn: 4200000001,
          router_id: null,
          hold_time: 90,
          peers: [{ address: '2001:db8:42::1', asn: 4200000001 }],
        },
      });
    });

    it('sends a null prefix for auto, still the bgp object, and never status', () => {
      const body = bodyFromDraft({ ...draftFromState(PD_STATE), omr_prefix: '2001:db8:9::/64' });
      expect(body.omr).toEqual({ mode: 'auto', prefix: null });
      expect(body.bgp).toEqual({
        local_asn: 4200000001,
        router_id: null,
        hold_time: 90,
        peers: [],
      });
      expect('status' in body).toBe(false);
    });

    it('trims, and keeps what is not all digits as typed for the board to refuse', () => {
      const d = {
        ...draftFromState(BGP_STATE),
        local_asn: ' 007 ',
        hold_time: 'abc',
        router_id: ' 10.0.0.1 ',
        omr_prefix: '  2001:db8::/64 ',
        peers: [{ address: ' fd00::1 ', asn: '' }],
      };
      const body = bodyFromDraft(d);
      expect(body.bgp.local_asn).toBe(7);
      expect(body.bgp.hold_time).toBe('abc');
      expect(body.bgp.router_id).toBe('10.0.0.1');
      expect(body.omr.prefix).toBe('2001:db8::/64');
      expect(body.bgp.peers).toEqual([{ address: 'fd00::1', asn: '' }]);
    });
  });

  describe('visibleSections', () => {
    it('shows BGP for method bgp', () => {
      expect(visibleSections(draftFromState(BGP_STATE))).toEqual({
        bgp: true,
        ripng: false,
        customPrefix: true,
      });
    });

    it('shows neither for method pd, and no custom field for auto', () => {
      expect(visibleSections(draftFromState(PD_STATE))).toEqual({
        bgp: false,
        ripng: false,
        customPrefix: false,
      });
    });

    it('shows RIPng for method ripng', () => {
      expect(visibleSections({ ...draftFromState(PD_STATE), method: 'ripng' }).ripng).toBe(true);
    });
  });

  describe('dirtyCount', () => {
    const saved = draftFromState(BGP_STATE);

    it('is 0 for an unchanged draft', () => {
      expect(dirtyCount(saved, { ...saved })).toBe(0);
    });

    it('counts method and hold time', () => {
      expect(dirtyCount(saved, { ...saved, method: 'ripng', hold_time: '30' })).toBe(2);
    });

    it('ignores the prefix while the draft is auto', () => {
      const pd = draftFromState(PD_STATE);
      expect(dirtyCount(pd, { ...pd, omr_prefix: '2001:db8:9::/64' })).toBe(0);
      expect(dirtyCount(pd, { ...pd, omr_mode: 'custom', omr_prefix: '2001:db8:9::/64' })).toBe(2);
    });

    it('counts announce_ula, and peers by position', () => {
      expect(dirtyCount(saved, { ...saved, announce_ula: false })).toBe(1);
      expect(
        dirtyCount(saved, { ...saved, peers: [...saved.peers, { address: '', asn: '' }] }),
      ).toBe(1);
      expect(dirtyCount(saved, { ...saved, peers: [] })).toBe(1);
    });

    it('compares as trimmed strings', () => {
      expect(dirtyCount(saved, { ...saved, hold_time: ' 90 ' })).toBe(0);
      expect(dirtyCount(saved, { ...saved, hold_time: '090' })).toBe(1);
    });
  });

  describe('adopt', () => {
    const next = rt(BGP_STATE, { announce_ula: false });

    describe('On no draft yet', () => {
      it('the draft is the new answer', () => {
        const r = adopt(null, null, BGP_STATE);
        expect(r.saved).toEqual(draftFromState(BGP_STATE));
        expect(r.draft).toEqual(draftFromState(BGP_STATE));
      });
    });

    describe('On a clean draft', () => {
      it('the draft follows the new answer', () => {
        const saved = draftFromState(BGP_STATE);
        expect(adopt(saved, { ...saved }, next).draft.announce_ula).toBe(false);
      });
    });

    describe('On a dirty draft', () => {
      it('the draft is kept; saved follows the new answer', () => {
        const saved = draftFromState(BGP_STATE);
        const draft = { ...saved, hold_time: '30' };
        const r = adopt(saved, draft, next);
        expect(r.draft).toEqual(draft);
        expect(r.saved.announce_ula).toBe(false);
      });
    });

    describe('On a prefix typed behind Automatic', () => {
      it('it is carried into the new draft', () => {
        const saved = draftFromState(PD_STATE);
        const draft = { ...saved, omr_prefix: '2001:db8:9::/64' };
        expect(adopt(saved, draft, PD_STATE).draft.omr_prefix).toBe('2001:db8:9::/64');
      });
    });
  });

  describe('methodHint', () => {
    it.each([
      [{ state: 'running', prefix: null }, 'DHCPv6 PD: soliciting, nothing delegated yet.'],
      [{ state: 'running', prefix: '2001:db8:1::/64' }, 'DHCPv6 PD: delegated 2001:db8:1::/64.'],
      [{ state: 'disabled', prefix: null }, 'DHCPv6 PD: disabled.'],
      [
        { state: 'stopped', prefix: null },
        'DHCPv6 PD: stopped while the border router is not running.',
      ],
      [
        { state: 'idle', prefix: null },
        'DHCPv6 PD: idle, another border router asks for the prefix.',
      ],
      [{ state: 'uninitialized', prefix: null }, 'DHCPv6 PD: the border router is not up yet.'],
      [{ state: 'odd', prefix: null }, 'DHCPv6 PD: odd.'],
      [{ state: null, prefix: null }, 'DHCPv6 PD: state unknown.'],
      [null, 'DHCPv6 PD: state unknown.'],
    ])('for pd with %j', (pd, text) => {
      expect(methodHint(PD_STATE, pd)).toBe(text);
    });

    it('for ripng without and with an update', () => {
      const ripng = rt(PD_STATE, { method: 'ripng' });
      expect(methodHint(ripng, null)).toBe('RIPng: no update sent yet. DHCPv6 PD is off.');
      expect(
        methodHint(
          withStatus(ripng, {
            ripng: {
              last_update_s_ago: 12,
              updates_sent: 4,
              requests_answered: 0,
              responses_dropped: 0,
            },
          }),
          null,
        ),
      ).toBe('RIPng: last update 12 s ago. DHCPv6 PD is off.');
    });

    it('for bgp: established of configured, starting, blocked', () => {
      expect(methodHint(BGP_STATE, null)).toBe(
        'BGP: 1 of 1 sessions established. DHCPv6 PD is off.',
      );
      expect(methodHint(withStatus(BGP_STATE, { bgp: null }), null)).toBe(
        'BGP: starting. DHCPv6 PD is off.',
      );
      expect(
        methodHint(
          withStatus(BGP_STATE, { bgp: { router_id: null, blocked: 'no router id', peers: [] } }),
          null,
        ),
      ).toBe('BGP: sessions do not run (no router id). DHCPv6 PD is off.');
    });

    it('for off', () => {
      expect(methodHint(rt(PD_STATE, { method: 'off' }), null)).toBe(
        'Nothing is announced. DHCPv6 PD is off.',
      );
    });
  });

  describe('pdRows', () => {
    it('names the prefix, or none', () => {
      expect(pdRows({ state: 'running', prefix: '2001:db8:1::/64' })).toEqual({
        client: 'running',
        prefix: '2001:db8:1::/64',
      });
      expect(pdRows({ state: 'running', prefix: null })).toEqual({
        client: 'running',
        prefix: 'None received',
      });
    });

    it('says unknown for a null state or no pd at all', () => {
      expect(pdRows({ state: null, prefix: null }).client).toBe('unknown (OpenThread was busy)');
      expect(pdRows(null)).toEqual({ client: 'unknown', prefix: '-' });
    });
  });

  describe('fieldError', () => {
    it.each([
      ['method', 'method', 'The board does not accept this method.'],
      [
        'omr.prefix',
        'omr',
        'Enter a /64 prefix, for example 2001:db8:1:2::/64: not link-local, not multicast and not a prefix that is already on your network.',
      ],
      ['bgp.local_asn', 'asn', 'Enter an ASN from 1 to 4294967295, not 23456.'],
      ['bgp.router_id', 'routerid', 'Enter an IPv4 address other than 0.0.0.0, or leave it empty.'],
      ['bgp.hold_time', 'hold', 'Enter 0, or a number of seconds from 3 to 65535.'],
      [
        'bgp.peers',
        'peers',
        "Check the peers: BGP needs at least one, each with its own unicast address (not one of the board's) and an ASN from 1 to 4294967295, not 23456.",
      ],
    ])('for %s', (detail, key, text) => {
      expect(fieldError(detail)).toEqual({ key, text });
    });

    it('is null for another field or none', () => {
      expect(fieldError('omr.mode')).toBeNull();
      expect(fieldError('constructor')).toBeNull();
      expect(fieldError(null)).toBeNull();
    });
  });

  describe('bgpHiddenNote', () => {
    it('says to pick BGP to fix them', () => {
      expect(bgpHiddenNote('Enter an ASN from 1 to 4294967295, not 23456.')).toBe(
        'BGP settings: Enter an ASN from 1 to 4294967295, not 23456. Pick BGP to fix them.',
      );
    });
  });

  describe('stateChip', () => {
    it.each([
      ['established', 'Established', 'ok'],
      ['idle', 'Idle', 'bad'],
      ['connect', 'Connect', 'warn'],
      ['opensent', 'Opensent', 'warn'],
    ])('for %s', (state, text, tone) => {
      expect(stateChip(state)).toEqual({ text, tone });
    });
  });

  describe('ownPrefixNote', () => {
    const st = (own: string | null, inUse: string | null) =>
      withStatus(PD_STATE, { own_omr_prefix: own, omr_prefix: inUse }).status;

    it('is null when own equals the one in use, or there is none', () => {
      expect(ownPrefixNote(st('fd00:1::/64', 'fd00:1::/64'))).toBeNull();
      expect(ownPrefixNote(st(null, 'fd00:1::/64'))).toBeNull();
      expect(ownPrefixNote(undefined)).toBeNull();
    });

    it("says another border router's prefix is preferred", () => {
      expect(ownPrefixNote(st('fd00:1::/64', 'fd00:2::/64'))).toBe(
        "fd00:1::/64 (not in use: another border router's prefix is preferred)",
      );
    });

    it('is the own prefix alone while none is in use', () => {
      expect(ownPrefixNote(st('fd00:1::/64', null))).toBe('fd00:1::/64');
    });
  });

  describe('sessionRows', () => {
    it('shows the address, AS and kind, the state, the uptime, the dropped count and the error', () => {
      expect(sessionRows(BGP_STATE)).toEqual([
        {
          address: '2001:db8:42::1',
          as: 'AS4200000001 · iBGP',
          chip: { text: 'Established', tone: 'ok' },
          upFor: '2 h 15 min',
          dropped: '3',
          lastError: null,
        },
      ]);
    });

    it('says eBGP for another ASN, shows no AS for an unknown peer, and a dash unless established', () => {
      const s = withStatus(
        rt(BGP_STATE, { bgp: { ...BGP_STATE.bgp, local_asn: 65000 } as never }),
        {
          bgp: {
            router_id: null,
            blocked: null,
            peers: [
              {
                address: '2001:db8:42::1',
                state: 'idle',
                uptime_s: 0,
                last_error: 'connect: refused',
                received_dropped: 12345,
              },
              {
                address: 'fd00::9',
                state: 'connect',
                uptime_s: 5,
                last_error: null,
                received_dropped: 0,
              },
            ],
          },
        },
      );
      const rows = sessionRows(s);
      expect(rows[0]).toMatchObject({
        as: 'AS4200000001 · eBGP',
        upFor: '-',
        dropped: `12${NNBSP}345`,
        lastError: 'connect: refused',
      });
      expect(rows[1]?.as).toBeNull();
    });

    it('is empty without BGP status', () => {
      expect(sessionRows(PD_STATE)).toEqual([]);
    });
  });

  describe('bgpNote', () => {
    it('by the BGP status', () => {
      expect(bgpNote(PD_STATE)).toBe('Sessions start after you save with BGP picked.');
      expect(
        bgpNote(
          withStatus(BGP_STATE, { bgp: { router_id: null, blocked: 'no router id', peers: [] } }),
        ),
      ).toBe('Sessions do not run: no router id.');
      expect(
        bgpNote(withStatus(BGP_STATE, { bgp: { router_id: null, blocked: null, peers: [] } })),
      ).toBe('No peers configured.');
      expect(bgpNote(BGP_STATE)).toBeNull();
    });
  });

  describe('announcedText', () => {
    it('is the list, or why it is empty', () => {
      expect(announcedText(BGP_STATE)).toEqual(['2001:db8:42:100::/64', 'fd11:22:33:1::/64']);
      expect(announcedText(withStatus(BGP_STATE, { announced: [] }))).toBe('nothing yet');
      expect(announcedText(PD_STATE)).toBe('nothing (only RIPng and BGP announce)');
    });
  });

  describe('ripngRows', () => {
    it('is null until RIPng runs', () => {
      expect(ripngRows(PD_STATE)).toBeNull();
    });

    it('shows the last update and the counters', () => {
      const s = withStatus(rt(PD_STATE, { method: 'ripng' }), {
        ripng: {
          last_update_s_ago: 12,
          updates_sent: 1284,
          requests_answered: 2,
          responses_dropped: 0,
        },
      });
      expect(ripngRows(s)).toEqual([
        { label: 'Last update sent', value: '12 s ago, to ff02::9 on the Thread backbone' },
        { label: 'Updates sent', value: `1${NNBSP}284` },
        { label: 'Requests answered', value: '2' },
        { label: 'Responses from routers (dropped)', value: '0' },
      ]);
    });

    it('says none sent yet', () => {
      const s = withStatus(PD_STATE, {
        ripng: {
          last_update_s_ago: null,
          updates_sent: 0,
          requests_answered: 0,
          responses_dropped: 0,
        },
      });
      expect(ripngRows(s)?.[0]?.value).toBe('none sent yet');
    });
  });
});
