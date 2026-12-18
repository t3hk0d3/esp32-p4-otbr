import { describe, expect, it } from 'vitest';
import type { DeviceStatus } from '../../src/api/types';
import { type GateLevel, threadGate } from '../../src/state/thread_gate';

const RUNNING: DeviceStatus = {
  mode: 'BR_RUNNING',
  app: { version: '0.7.0', slot: 0 },
  zigbee_channel: null,
  otbr_channel: 'builtin-c6',
  fault_reason: null,
  thread: {
    role: 'router',
    network_name: 'ha-thread-bbc1',
    channel: 15,
    pan_id: '0xbbc1',
    ext_pan_id: '5965b57e30c0def4',
  },
};
const LEVELS: GateLevel[] = ['radio', 'running', 'network'];
const with_ = (change: Partial<DeviceStatus>): DeviceStatus => ({ ...RUNNING, ...change });

describe('thread_gate', () => {
  describe('threadGate', () => {
    describe('on no status', () => {
      it.each(LEVELS)('gives no gate at level %s (the offline banner speaks)', (level) => {
        expect(threadGate(null, level)).toBeNull();
      });
    });

    describe('on otbr_channel null', () => {
      it.each(LEVELS)('says no radio is in Thread mode and links Radios, at level %s', (level) => {
        expect(threadGate(with_({ otbr_channel: null, mode: 'NO_RADIO' }), level)).toEqual({
          text: 'No radio is in Thread border router mode, so there is no Thread network.',
          href: '/ui/radios',
          label: 'Open Radios',
        });
      });
    });

    describe('on mode NO_RADIO with a Thread radio stored', () => {
      it('names the fault reason in a parenthesis', () => {
        expect(
          threadGate(with_({ mode: 'NO_RADIO', fault_reason: 'radio not present' }), 'running'),
        ).toEqual({
          text: 'No radio in OTBR mode: the radio that runs Thread is unavailable (radio not present).',
          href: '/ui/radios',
          label: 'Open Radios',
        });
      });

      it('has no parenthesis without a reason', () => {
        expect(threadGate(with_({ mode: 'NO_RADIO' }), 'radio')?.text).toBe(
          'No radio in OTBR mode: the radio that runs Thread is unavailable.',
        );
      });
    });

    describe('on mode RADIO_FAULT', () => {
      it('at level radio uses the NO_RADIO text and links Radios', () => {
        expect(
          threadGate(with_({ mode: 'RADIO_FAULT', fault_reason: 'rcp timeout' }), 'radio'),
        ).toEqual({
          text: 'No radio in OTBR mode: the radio that runs Thread is unavailable (rcp timeout).',
          href: '/ui/radios',
          label: 'Open Radios',
        });
      });

      it.each(['running', 'network'] as const)(
        'at level %s says the radio is not working and links Firmware',
        (level) => {
          expect(
            threadGate(with_({ mode: 'RADIO_FAULT', fault_reason: 'rcp timeout' }), level),
          ).toEqual({
            text: 'The radio is not working (rcp timeout), so the Thread network cannot run.',
            href: '/ui/firmware',
            label: 'Open Firmware',
          });
        },
      );

      it('has no parenthesis without a reason', () => {
        expect(threadGate(with_({ mode: 'RADIO_FAULT' }), 'running')?.text).toBe(
          'The radio is not working, so the Thread network cannot run.',
        );
      });
    });

    describe('on mode SNIFFER', () => {
      it('gives no gate at level radio', () => {
        expect(threadGate(with_({ mode: 'SNIFFER' }), 'radio')).toBeNull();
      });

      it.each(['running', 'network'] as const)(
        'names the capture and links it, at level %s',
        (level) => {
          expect(threadGate(with_({ mode: 'SNIFFER' }), level)).toEqual({
            text: 'A packet capture is running: the Thread network is stopped until it ends.',
            href: '/ui/capture',
            label: 'Open Packet capture',
          });
        },
      );
    });

    describe('on mode STARTING', () => {
      it('says the stack is starting, with no link', () => {
        expect(threadGate(with_({ mode: 'STARTING' }), 'running')).toEqual({
          text: 'The Thread stack is starting.',
          href: '',
          label: '',
        });
      });

      it('gives no gate at level radio', () => {
        expect(threadGate(with_({ mode: 'STARTING' }), 'radio')).toBeNull();
      });
    });

    describe('on another mode', () => {
      it('names the mode and links the Overview', () => {
        expect(threadGate(with_({ mode: 'UNKNOWN' }), 'network')).toEqual({
          text: 'The border router is in mode UNKNOWN.',
          href: '/ui/',
          label: 'Open Overview',
        });
      });
    });

    describe('on BR_RUNNING at level network', () => {
      it.each(['disabled', 'detached'] as const)(
        'with role %s says the board is on no network yet',
        (role) => {
          const s = with_({ thread: { ...RUNNING.thread, role } as DeviceStatus['thread'] });
          expect(threadGate(s, 'network')).toEqual({
            text: 'This border router is not on a Thread network yet.',
            href: '/ui/thread/network',
            label: 'Form or join one',
          });
        },
      );

      it.each(['child', 'router', 'leader'] as const)('with role %s gives no gate', (role) => {
        const s = with_({ thread: { ...RUNNING.thread, role } as DeviceStatus['thread'] });
        expect(threadGate(s, 'network')).toBeNull();
      });

      it('with thread partial gives no gate', () => {
        const s = with_({
          thread: {
            role: null,
            network_name: null,
            channel: null,
            pan_id: null,
            ext_pan_id: null,
            partial: true,
          },
        });
        expect(threadGate(s, 'network')).toBeNull();
      });

      it('with thread null gives no gate', () => {
        expect(threadGate(with_({ thread: null }), 'network')).toBeNull();
      });
    });

    describe('on BR_RUNNING at level running', () => {
      it('gives no gate, also for a detached role', () => {
        const s = with_({
          thread: { ...RUNNING.thread, role: 'detached' } as DeviceStatus['thread'],
        });
        expect(threadGate(s, 'running')).toBeNull();
      });
    });

    describe('on a status without otbr_channel (older firmware)', () => {
      it('gives no radio gate', () => {
        const { otbr_channel: _drop, ...old } = RUNNING;
        expect(threadGate(old as DeviceStatus, 'radio')).toBeNull();
      });
    });
  });
});
