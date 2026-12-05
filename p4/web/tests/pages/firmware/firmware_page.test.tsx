import { act, cleanup, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { u } from './fixtures';
import { board, FW_STATUS, open, paths, settle, setup } from './harness';

beforeEach(() => {
  setup();
  board.updates = [u({ checked_age_s: 30 })];
});
afterEach(() => {
  act(() => cleanup());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('FirmwarePage', () => {
  describe('On load', () => {
    it('lays out four sections and reads only /device/update (status comes from the store)', async () => {
      await open();
      expect(screen.getByRole('heading', { name: 'Firmware', level: 1 })).toBeTruthy();
      for (const n of [
        'Updates from GitHub',
        'Border Router',
        'Radio Co-Processor',
        'Radio recovery',
      ])
        expect(screen.getByRole('region', { name: n })).toBeTruthy();
      await settle(30000);
      expect(paths()).toEqual(['GET /device/update']);
    });
  });

  describe.each(['esp-hosted firmware', 'no rcp firmware', 'rcp incompatible'])(
    'On the radio in fault (%s)',
    (reason) => {
      it('every card renders without Thread', async () => {
        await open({ ...FW_STATUS, mode: 'RADIO_FAULT', fault_reason: reason, thread: null });
        expect(
          screen
            .getByRole('region', { name: 'Radio Co-Processor' })
            .querySelector('[data-highlight]'),
        ).not.toBeNull();
        for (const n of ['Updates from GitHub', 'Border Router', 'Radio recovery'])
          expect(screen.getByRole('region', { name: n })).toBeTruthy();
        expect(paths().every((p) => p.includes('/device/'))).toBe(true);
      });
    },
  );
});
