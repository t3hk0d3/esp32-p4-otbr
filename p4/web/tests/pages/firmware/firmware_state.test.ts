import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  checkAgain,
  followCheck,
  fw,
  openUpdates,
} from '../../../src/pages/firmware/firmware_state';
import { update } from '../../../src/state/board';
import { holdOperation } from '../../../src/state/operation';
import { u } from './fixtures';
import { board, paths, setup } from './harness';

beforeEach(setup);
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('firmware_state', () => {
  describe('openUpdates', () => {
    it.each([
      [u({ state: 'never', release: null, checked_age_s: null })],
      [u({ checked_age_s: 3601 })],
    ])('a cached state that is never or older than an hour sends one check', async (cached) => {
      board.updates = [cached];
      await openUpdates();
      expect(paths()).toEqual(['GET /device/update', 'GET /device/update?check=true']);
    });

    it('a fresh cached state sends no check', async () => {
      board.updates = [u({ checked_age_s: 3600 })];
      await openUpdates();
      expect(paths()).toEqual(['GET /device/update']);
    });

    it('a stale cached state sends no check while an operation runs', async () => {
      board.updates = [u({ checked_age_s: 3601 })];
      const hold = holdOperation('Install');
      await openUpdates();
      hold?.release();
      expect(paths()).toEqual(['GET /device/update']);
    });

    it('a failed cached read sends no check', async () => {
      board.updateFail = true;
      await openUpdates();
      expect(paths()).toEqual(['GET /device/update']);
    });

    it("updates the store's update signal", async () => {
      board.updates = [u({ checked_age_s: 30, app: 'same' })];
      await openUpdates();
      expect(update.value?.app).toBe('same');
    });
  });

  describe('followCheck', () => {
    it('reads the state only while a check runs', async () => {
      update.value = u({ state: 'done' });
      expect(await followCheck()).toBe(true);
      expect(paths()).toEqual([]);
      update.value = u({ state: 'checking' });
      board.updates = [u({ state: 'done' })];
      await followCheck();
      expect(paths()).toEqual(['GET /device/update']);
      expect(update.value?.state).toBe('done');
    });
  });

  describe('checkAgain', () => {
    it('sends check=true and shows the checking line', async () => {
      update.value = u({});
      await checkAgain();
      expect(paths()).toEqual(['GET /device/update?check=true']);
      expect(fw.lines.upd.value.text).toBe('Checking GitHub for the latest release...');
    });

    it('does nothing while an operation runs or a check runs', async () => {
      update.value = u({ state: 'checking' });
      await checkAgain();
      update.value = u({});
      const hold = holdOperation('x');
      await checkAgain();
      hold?.release();
      expect(paths()).toEqual([]);
    });

    it('a busy answer is shown as an error', async () => {
      update.value = u({});
      board.checkAnswer = {
        status: 409,
        body: { error: 'busy', detail: 'another operation runs' },
      };
      await checkAgain();
      expect(fw.lines.upd.value).toEqual({
        text: 'The device is busy: another operation runs',
        tone: 'error',
      });
    });
  });
});
