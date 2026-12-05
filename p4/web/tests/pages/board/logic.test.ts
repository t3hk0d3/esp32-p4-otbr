import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeviceDiag } from '../../../src/api/types';
import {
  bootObserved,
  compatText,
  coreLabel,
  GIVE_UP_TEXT,
  loadText,
  lockRows,
  memoryRows,
  sortedTasks,
  stackLow,
  taskRows,
  temperatureText,
  untrackedText,
  usText,
  waitForBoard,
} from '../../../src/pages/board/logic';

const DIAG: DeviceDiag = {
  uptime_s: 27303,
  reset_reason: 'software',
  chip_temperature_c: 47.3,
  cpu: [{ core: 0, load_pct: { '1s': 0.4, '10s': 0.5, '60s': 0.4 } }],
  memory: {
    internal: { free: 418713, min_free: 359116, largest_free_block: 249856 },
    psram: { free: 31666995, min_free: 31352422, largest_free_block: 31457280 },
  },
  ot_lock: {
    acquisitions: 416546,
    max_hold_us: 263196,
    longest_holder: 'ot_main',
    max_wait_us: 177285,
    last_60s: {
      acquisitions: 910,
      max_hold_us: 57854,
      longest_holder: 'ot_main',
      max_wait_us: 1758,
    },
  },
  tasks: [
    {
      name: 'IDLE0',
      core: 0,
      priority: 0,
      state: 'ready',
      cpu_pct: { '1s': 99.6, '10s': 99.5, '60s': 99.6 },
      stack_free_min_bytes: 1164,
    },
    {
      name: 'httpd',
      core: 1,
      priority: 5,
      state: 'blocked',
      cpu_pct: { '1s': 0.4, '10s': 0.5, '60s': 0.3 },
      stack_free_min_bytes: 2052,
    },
    {
      name: 'ipc0',
      core: 0,
      priority: 24,
      state: 'suspended',
      cpu_pct: { '1s': 0, '10s': 0, '60s': 0 },
      stack_free_min_bytes: 508,
    },
  ],
  tasks_untracked: 0,
};

describe('board.logic', () => {
  describe('sortedTasks', () => {
    it('puts the busiest 10 s load first, equal loads by name', () => {
      const t = (name: string, load: number) => ({
        name,
        core: 0,
        cpu_pct: { '10s': load },
        stack_free_min_bytes: 9,
      });
      const names = sortedTasks([t('b', 1), t('a', 1), t('c', 5)]).map((x) => x.name);
      expect(names).toEqual(['c', 'a', 'b']);
    });

    it('leaves the given array unchanged', () => {
      const a = [
        { name: 'x', core: 0, cpu_pct: { '10s': 0 }, stack_free_min_bytes: 9 },
        { name: 'y', core: 0, cpu_pct: { '10s': 9 }, stack_free_min_bytes: 9 },
      ];
      sortedTasks(a);
      expect(a[0]?.name).toBe('x');
    });
  });

  describe('stackLow', () => {
    it('is true below 1024 bytes and false from 1024', () => {
      expect([stackLow(1023), stackLow(1024)]).toEqual([true, false]);
    });
  });

  describe('usText', () => {
    it('reads microseconds as the largest fitting unit', () => {
      expect([500, 1758, 263196, 2500000].map(usText)).toEqual([
        '500 µs',
        '1.8 ms',
        '263.2 ms',
        '2.5 s',
      ]);
    });
  });

  describe('coreLabel', () => {
    it('names a number or "any"', () => {
      expect([coreLabel(1), coreLabel('any')]).toEqual(['1', 'any']);
    });
  });

  describe('loadText', () => {
    it('joins the three loads with one decimal and a percent sign', () => {
      expect(loadText({ '1s': 12.5, '10s': 3, '60s': 0.04 })).toBe(
        '12.5\u202f% / 3.0\u202f% / 0.0\u202f%',
      );
    });

    it('shows "-" for a missing figure, never NaN', () => {
      expect(loadText({ '1s': 1 })).toBe('1.0\u202f% / - / -');
    });
  });

  describe('compatText', () => {
    it('says unknown without an rcp object or without an installed field', () => {
      expect(compatText(null)).toBe('unknown');
      expect(compatText({ installed: null })).toBe('unknown');
    });
    it('says "-" for an empty installed string', () => {
      expect(compatText({ installed: '' })).toBe('-');
    });
    it('says unknown while compatible is null or missing', () => {
      expect(compatText({ installed: '1.0', compatible: null })).toBe('unknown');
      expect(compatText({ installed: '1.0' })).toBe('unknown');
    });
    it('says Yes or No for a checked firmware', () => {
      expect([
        compatText({ installed: '1.0', compatible: true }),
        compatText({ installed: '1.0', compatible: false }),
      ]).toEqual(['Yes', 'No']);
    });
  });

  describe('temperatureText', () => {
    it('shows one decimal and the unit', () => {
      expect(temperatureText(47.3)).toBe('47.3 °C');
    });
    it('On chip_temperature_c null: shows "-"', () => {
      expect(temperatureText(null)).toBe('-');
      expect(temperatureText(undefined)).toBe('-');
      expect(temperatureText(Number.NaN)).toBe('-');
    });
  });

  describe('memoryRows', () => {
    it('lists free, lowest and largest block of internal RAM and PSRAM', () => {
      expect(memoryRows(DIAG)).toEqual([
        { label: 'Internal RAM free', value: '409 KB' },
        { label: 'Internal RAM lowest free', value: '351 KB' },
        { label: 'Internal RAM largest free block', value: '244 KB' },
        { label: 'PSRAM free', value: '30.2 MB' },
        { label: 'PSRAM lowest free', value: '29.9 MB' },
        { label: 'PSRAM largest free block', value: '30 MB' },
      ]);
    });
    it('shows "-" for everything while no answer came or PSRAM is missing', () => {
      expect(memoryRows(null).every((r) => r.value === '-')).toBe(true);
      const rows = memoryRows({ ...DIAG, memory: { internal: { free: 1024 } } });
      expect(rows.find((r) => r.label === 'PSRAM free')?.value).toBe('-');
      expect(rows.find((r) => r.label === 'Internal RAM lowest free')?.value).toBe('-');
    });
  });

  describe('lockRows', () => {
    it('has a since-boot row and a last-minute row', () => {
      const rows = lockRows(DIAG);
      expect(rows.map((r) => r.period)).toEqual(['Since boot', 'Last 60 s']);
      expect(rows[0]).toEqual({
        period: 'Since boot',
        acquisitions: '416546',
        hold: '263.2 ms',
        holder: 'ot_main',
        wait: '177.3 ms',
      });
      expect(rows[1]).toMatchObject({ acquisitions: '910', hold: '57.9 ms', wait: '1.8 ms' });
    });
    it('is empty without lock figures', () => {
      expect(lockRows(null)).toEqual([]);
      expect(lockRows({ ...DIAG, ot_lock: undefined })).toEqual([]);
    });
    it('shows "-" for a missing holder', () => {
      const rows = lockRows({
        ...DIAG,
        ot_lock: { acquisitions: 1, max_hold_us: 1, max_wait_us: 1 },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]?.holder).toBe('-');
    });
  });

  describe('taskRows', () => {
    it('lists tasks busiest first and marks a stack under 1 KB', () => {
      const rows = taskRows(DIAG);
      expect(rows.map((r) => r.name)).toEqual(['IDLE0', 'httpd', 'ipc0']);
      expect(rows.map((r) => r.stackLow)).toEqual([false, false, true]);
      expect(rows[2]).toMatchObject({
        core: '0',
        state: 'suspended',
        priority: '24',
        cpu: '0.0\u202f% / 0.0\u202f% / 0.0\u202f%',
        stack: '508 B',
      });
    });
    it('keeps markup in a task name as text', () => {
      const d = {
        ...DIAG,
        tasks: [{ name: '<b>x</b>', core: 0, cpu_pct: {}, stack_free_min_bytes: 9 }],
      };
      expect(taskRows(d)[0]?.name).toBe('<b>x</b>');
    });
    it('is empty without a task table', () => {
      expect(taskRows(null)).toEqual([]);
    });
  });

  describe('untrackedText', () => {
    it('says how many tasks are not listed, nothing for none', () => {
      expect(untrackedText(3)).toBe('3 more tasks are not listed.');
      expect(untrackedText(1)).toBe('1 more task is not listed.');
      expect(untrackedText(0)).toBe('');
      expect(untrackedText(undefined)).toBe('');
    });
  });

  describe('bootObserved', () => {
    it('is true on a success after a failed probe', () => {
      const s = { outage: false, baseline: 100 as number | null };
      expect([
        bootObserved(s, { ok: false, uptime: 0 }),
        bootObserved(s, { ok: true, uptime: 500 }),
      ]).toEqual([false, true]);
    });
    it('is true when the uptime goes backwards without an outage', () => {
      expect(bootObserved({ outage: false, baseline: 100 }, { ok: true, uptime: 5 })).toBe(true);
    });
    it('is false while the old board keeps answering', () => {
      expect(bootObserved({ outage: false, baseline: 100 }, { ok: true, uptime: 103 })).toBe(false);
    });
    it('only sets the baseline from the first success when there is none', () => {
      const s = { outage: false, baseline: null as number | null };
      expect([bootObserved(s, { ok: true, uptime: 50 }), s.baseline]).toEqual([false, 50]);
    });
  });
});

describe('waitForBoard', () => {
  let uptimes: (number | 'down')[];
  let calls: number;

  beforeEach(() => {
    vi.useFakeTimers();
    calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const next = uptimes[Math.min(calls, uptimes.length - 1)];
        calls += 1;
        if (next === 'down') throw new Error('down');
        return new Response(JSON.stringify({ uptime_s: next }), { status: 200 });
      }),
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('answers back after an outage and a success', async () => {
    uptimes = [100, 'down', 'down', 7];
    const done = waitForBoard(100, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(20000);
    await expect(done).resolves.toBe('back');
    expect(calls).toBe(4);
  });

  it('gives up after 3 minutes with a board that never reboots', async () => {
    uptimes = [100];
    const done = waitForBoard(100, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(200000);
    await expect(done).resolves.toBe('gave_up');
  });

  it('stops probing when aborted', async () => {
    uptimes = [100];
    const c = new AbortController();
    const done = waitForBoard(100, c.signal);
    await vi.advanceTimersByTimeAsync(1000);
    c.abort();
    await expect(done).resolves.toBe('aborted');
    const seen = calls;
    await vi.advanceTimersByTimeAsync(20000);
    expect(calls).toBe(seen);
  });

  it("has today's give-up text", () => {
    expect(GIVE_UP_TEXT).toContain('did not answer within 3 minutes');
  });
});
