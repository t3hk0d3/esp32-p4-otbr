import { describe, expect, it } from 'vitest';
import type { ChannelInfo, DeviceStatus } from '../../../src/api/types';
import {
  anyStarting,
  settle,
  startMove,
  type Tracker,
} from '../../../src/pages/radios/move_tracker';
import { C6, NO_RADIO, OLLY, RUNNING, snap } from './fixtures';

const T0 = 1000;
const move = (): Tracker =>
  startMove({ from: 'builtin-c6', to: OLLY.id, stop: false, mode: 'otbr', atMs: T0 });
const olly = (over: Partial<ChannelInfo>) => ({ ...OLLY, ...over }) as ChannelInfo;
const status = (over: Partial<DeviceStatus>) => ({ ...RUNNING, ...over });

describe('move_tracker', () => {
  describe('anyStarting', () => {
    it('is true while a channel starts', () => {
      expect(anyStarting(snap([C6, olly({ state: 'starting' })]))).toBe(true);
      expect(anyStarting(snap([C6, OLLY]))).toBe(false);
      expect(anyStarting(null)).toBe(false);
    });
  });

  describe('settle', () => {
    describe('on a stop whose target stores the new mode', () => {
      it('says Thread stopped; tracker null', () => {
        const t = startMove({ from: C6.id, to: C6.id, stop: true, mode: 'off', atMs: T0 });
        const r = settle(
          t,
          snap([{ ...C6, mode: 'off', stored_mode: 'off' }, OLLY]),
          NO_RADIO,
          T0 + 3000,
        );
        expect(r).toEqual({
          tracker: null,
          outcome: { text: 'Thread stopped on ESP32-C6 (built-in).', tone: 'ok' },
        });
      });
    });

    describe('on a stop still otbr with an error, or after 90 s', () => {
      it('says Thread keeps running there', () => {
        const t = startMove({ from: C6.id, to: C6.id, stop: true, mode: 'off', atMs: T0 });
        const err = settle(t, snap([{ ...C6, error: 'drain_timeout' }]), RUNNING, T0 + 3000);
        expect(err.outcome).toEqual({
          text: 'Thread did not stop on ESP32-C6 (built-in) (drain_timeout): it keeps running there.',
          tone: 'error',
        });
        const late = settle(t, snap([C6]), RUNNING, T0 + 90001);
        expect(late.outcome?.text).toBe(
          'Thread did not stop on ESP32-C6 (built-in): it keeps running there.',
        );
        const wait = settle(t, snap([C6]), RUNNING, T0 + 3000);
        expect(wait).toEqual({ tracker: t, outcome: null });
      });
    });

    describe('on a move that reaches otbr_channel == target in BR_RUNNING', () => {
      it('says Thread now runs there', () => {
        const r = settle(
          move(),
          snap([C6, olly({ mode: 'otbr', stored_mode: 'otbr' })]),
          status({ otbr_channel: OLLY.id }),
          T0 + 5000,
        );
        expect(r).toEqual({
          tracker: null,
          outcome: { text: 'Thread now runs on OllyZig CC2652P.', tone: 'ok' },
        });
      });
    });

    describe('on a move whose target faults and Thread stays on the source', () => {
      it('says Thread did not move and still runs on the source', () => {
        const r = settle(
          move(),
          snap([C6, olly({ state: 'fault', error: 'drain_timeout' })]),
          RUNNING,
          T0 + 5000,
        );
        expect(r.outcome).toEqual({
          text: 'Thread did not move (drain_timeout): it still runs on ESP32-C6 (built-in). Try the move again.',
          tone: 'error',
        });
      });
    });

    describe('on a committed target in fault with a stale status', () => {
      it('is not called a drain timeout', () => {
        const r = settle(
          move(),
          snap([
            C6,
            olly({ state: 'fault', stored_mode: 'otbr', mode: 'otbr', error: 'rcp incompatible' }),
          ]),
          RUNNING,
          T0 + 5000,
        );
        expect(r.outcome?.text).not.toContain('still runs on');
        expect(r.outcome?.text).toBe(
          'Thread did not start on OllyZig CC2652P (rcp incompatible). Thread stays on it, in fault: save otbr on it again to retry, or move Thread to another radio.',
        );
      });
    });

    describe('on a move seen starting, then nothing starting and not ok', () => {
      it('says Thread did not start there', () => {
        const seen = settle(move(), snap([C6, olly({ state: 'starting' })]), RUNNING, T0 + 2000);
        expect(seen.outcome).toBeNull();
        const r = settle(
          seen.tracker as Tracker,
          snap([C6, olly({ mode: 'otbr', stored_mode: 'otbr', state: 'idle' })]),
          status({ mode: 'RADIO_FAULT', otbr_channel: OLLY.id }),
          T0 + 4000,
        );
        expect(r.outcome?.text).toMatch(
          /^Thread did not start on OllyZig CC2652P\. Thread stays on it, in fault/,
        );
      });
    });

    describe('on the first answers after the 202 still showing the old picture', () => {
      it('gives no outcome', () => {
        expect(settle(move(), snap([C6, OLLY]), RUNNING, T0 + 1000)).toEqual({
          tracker: move(),
          outcome: null,
        });
      });
    });

    describe('on a channel still starting', () => {
      it('waits even when the target looks done', () => {
        const r = settle(
          move(),
          snap([{ ...C6, state: 'starting' }, olly({ mode: 'otbr' })]),
          status({ otbr_channel: OLLY.id }),
          T0 + 5000,
        );
        expect(r.outcome).toBeNull();
      });
    });

    describe('on 90 s passing with no outcome', () => {
      it('says Thread did not start', () => {
        expect(settle(move(), snap([C6, OLLY]), RUNNING, T0 + 60000).outcome).toBeNull();
        expect(settle(move(), snap([C6, OLLY]), RUNNING, T0 + 100000).outcome?.text).toMatch(
          /^Thread did not start on OllyZig CC2652P\./,
        );
      });
    });
  });
});
