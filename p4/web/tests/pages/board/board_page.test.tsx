import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeviceDiag, DeviceStatus } from '../../../src/api/types';
import { BoardPage } from '../../../src/pages/board/board_page';
import { diagState } from '../../../src/pages/board/diag_poller';
import { rebootPhase } from '../../../src/pages/board/reboot_state';
import { reachable, status } from '../../../src/state/board';
import { GIVE_UP_TEXT } from '../../../src/state/board_wait';
import { locked } from '../../../src/state/lock';
import { holdOperation, operation } from '../../../src/state/operation';
import { STATUS } from '../overview/fixtures';

const DIAG: DeviceDiag = {
  uptime_s: 27303,
  reset_reason: 'software',
  chip_temperature_c: 47.3,
  cpu: [
    { core: 0, load_pct: { '1s': 0.4, '10s': 0.5, '60s': 0.4 } },
    { core: 1, load_pct: { '1s': 0.6, '10s': 0.6, '60s': 0.5 } },
  ],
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
  tasks_untracked: 3,
};

type Route = (init?: RequestInit) => Response | Promise<Response>;
const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code });

let routes: Record<string, Route>;
let fetchMock: ReturnType<typeof vi.fn>;

const paths = () => fetchMock.mock.calls.map((c) => String(c[0]));
const count = (path: string) => paths().filter((p) => p === path).length;
const posts = () =>
  fetchMock.mock.calls.filter((c) => (c[1] as RequestInit | undefined)?.method === 'POST');

async function settle(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function open() {
  render(<BoardPage />);
  await settle();
}

const panel = (name: string) => screen.getByRole('region', { name });

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  // happy-dom may lack the modal part of <dialog>; a minimal stand-in that toggles `open`.
  const proto = HTMLDialogElement.prototype as unknown as Record<string, unknown>;
  proto.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  proto.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
  // The store's last uptime is the reboot wait's baseline: it never runs ahead of the board's own diag answer.
  status.value = { ...STATUS, uptime_s: DIAG.uptime_s };
  reachable.value = true;
  diagState.value = { diag: null, silent: false, note: '' };
  rebootPhase.value = { kind: 'idle' };
  routes = {
    '/device/diag': () => json(DIAG),
    '/device/status': () => json(STATUS),
    '/device/reboot': () => json({ status: 'rebooting' }),
  };
  fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
    const route = routes[path];
    return route ? route(init) : json({ error: 'not_found' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  locked.value = false;
  act(() => cleanup());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('BoardPage', () => {
  describe('on a session that ends', () => {
    it('reads nothing while locked, and the values are there at once after the login', async () => {
      await open();
      routes['/device/diag'] = () => json({ error: 'unauthorized' }, 401);
      await settle(5000);
      expect(diagState.value.diag).toEqual(DIAG);
      act(() => {
        locked.value = true;
      });
      const n = count('/device/diag');
      await settle(120000);
      expect(count('/device/diag')).toBe(n);
      routes['/device/diag'] = () => json({ ...DIAG, uptime_s: 4242 });
      act(() => {
        locked.value = false;
      });
      await settle();
      expect(count('/device/diag')).toBe(n + 1);
      expect(diagState.value).toMatchObject({ diag: { uptime_s: 4242 }, silent: false, note: '' });
    });
  });

  describe('On diag answered', () => {
    it('has the page heading "Board"', async () => {
      await open();
      expect(screen.getByRole('heading', { level: 1, name: 'Board' })).toBeTruthy();
    });

    it('shows status, uptime and last reset', async () => {
      await open();
      const p = panel('Board status');
      expect(within(p).getByText('Board OK')).toBeTruthy();
      expect(within(p).getByText('7 h 35 min')).toBeTruthy();
      expect(within(p).getByText('software')).toBeTruthy();
      expect(within(p).getByRole('button', { name: 'Reboot' })).toBeTruthy();
    });

    it('shows the load of every core', async () => {
      await open();
      const p = panel('Load');
      expect(within(p).getByText('Core 0')).toBeTruthy();
      // The matcher folds U+202F into a space.
      expect(within(p).getByText('0.4 % / 0.5 % / 0.4 %')).toBeTruthy();
      expect(within(p).getByText('Core 1')).toBeTruthy();
    });

    it('shows internal and PSRAM memory', async () => {
      await open();
      const p = panel('Memory');
      expect(within(p).getByText('409 KB')).toBeTruthy();
      expect(within(p).getByText('30.2 MB')).toBeTruthy();
      expect(within(p).getByText('PSRAM free')).toBeTruthy();
    });

    it('shows the chip temperature', async () => {
      await open();
      expect(within(panel('Chip temperature')).getByText('47.3 °C')).toBeTruthy();
    });

    it('lists tasks busiest first with a low stack named in words', async () => {
      await open();
      const rows = within(panel('Tasks')).getAllByRole('row').slice(1);
      expect(rows.map((r) => within(r).getAllByRole('rowheader')[0]?.textContent)).toEqual([
        'IDLE0',
        'httpd',
        'ipc0',
      ]);
      expect(rows[2]?.textContent).toContain('508 B');
      expect(rows[2]?.textContent).toContain('low');
      expect(rows[0]?.textContent).not.toContain('low');
      expect(within(panel('Tasks')).getByText('3 more tasks are not listed.')).toBeTruthy();
    });

    it('aligns every column header with its cells', async () => {
      await open();
      for (const name of ['Tasks', 'OpenThread lock']) {
        const [head, first] = within(panel(name)).getAllByRole('row');
        const classes = (row?: HTMLElement) => [...(row?.children ?? [])].map((c) => c.className);
        expect(classes(first).filter(Boolean).length).toBeGreaterThan(0);
        expect(classes(head)).toEqual(classes(first));
      }
    });

    it('shows the OpenThread lock statistics', async () => {
      await open();
      const rows = within(panel('OpenThread lock')).getAllByRole('row').slice(1);
      expect(rows[0]?.textContent).toContain('Since boot');
      expect(rows[0]?.textContent).toContain('416546');
      expect(rows[0]?.textContent).toContain('263.2 ms');
      expect(rows[0]?.textContent).toContain('ot_main');
      expect(rows[1]?.textContent).toContain('Last 60 s');
      expect(rows[1]?.textContent).toContain('910');
    });

    it('shows task names as text', async () => {
      routes['/device/diag'] = () =>
        json({ ...DIAG, tasks: [{ ...DIAG.tasks?.[0], name: '<b>x</b>' }] });
      await open();
      expect(within(panel('Tasks')).getByText('<b>x</b>')).toBeTruthy();
    });

    it('never renders null, undefined or NaN as text', async () => {
      routes['/device/diag'] = () =>
        json({ ...DIAG, chip_temperature_c: null, memory: { internal: { free: 1024 } } });
      await open();
      expect(within(panel('Chip temperature')).getByText('-')).toBeTruthy();
      const text = document.body.textContent ?? '';
      expect(text).not.toMatch(/null|undefined|NaN/);
    });
  });

  describe('Polling', () => {
    it('reads /device/diag at once and every 5 s', async () => {
      await open();
      expect(count('/device/diag')).toBe(1);
      await settle(5000);
      expect(count('/device/diag')).toBe(2);
    });

    it('sends nothing after unmount, even with a request in flight', async () => {
      await open();
      act(() => cleanup());
      const seen = paths().length;
      await settle(30000);
      expect(paths().length).toBe(seen);
    });

    it('calls only /device paths', async () => {
      await open();
      await settle(10000);
      expect(paths().every((p) => p.startsWith('/device/'))).toBe(true);
    });
  });

  describe('When the board stops answering', () => {
    it('keeps the last values marked stale and recovers on its own', async () => {
      await open();
      routes['/device/diag'] = () => {
        throw new Error('down');
      };
      await settle(5000);
      expect(screen.getByText(/last values/)).toBeTruthy();
      expect(document.querySelector('[data-stale]')).toBeTruthy();
      expect(within(panel('Board status')).getByText('7 h 35 min')).toBeTruthy();
      routes['/device/diag'] = () => json({ ...DIAG, uptime_s: 27400 });
      await settle(35000);
      expect(document.querySelector('[data-stale]')).toBeNull();
      expect(within(panel('Board status')).getByText('7 h 36 min')).toBeTruthy();
    });

    it('names an error answer and keeps the last values', async () => {
      await open();
      routes['/device/diag'] = () => json({ error: 'busy', detail: 'x' }, 503);
      await settle(5000);
      expect(screen.getByText(/Not available now/)).toBeTruthy();
      expect(within(panel('Board status')).getByText('7 h 35 min')).toBeTruthy();
    });
  });

  describe('On Reboot clicked', () => {
    it('asks for confirmation in a dialog and sends nothing yet', async () => {
      await open();
      fireEvent.click(within(panel('Board status')).getByRole('button', { name: 'Reboot' }));
      await settle();
      const dialog = screen.getByRole('dialog');
      expect(within(dialog).getByText(/Reboot the board now\?/)).toBeTruthy();
      expect(posts()).toHaveLength(0);
    });

    it('Cancel sends nothing and focus returns to the Reboot button', async () => {
      await open();
      const button = within(panel('Board status')).getByRole('button', { name: 'Reboot' });
      button.focus();
      fireEvent.click(button);
      await settle();
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
      await settle();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(posts()).toHaveLength(0);
      expect(document.activeElement).toBe(button);
    });

    it('Escape cancels', async () => {
      await open();
      fireEvent.click(within(panel('Board status')).getByRole('button', { name: 'Reboot' }));
      await settle();
      fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
      await settle();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(posts()).toHaveLength(0);
    });
  });

  describe('On Reboot confirmed and 200', () => {
    async function confirm() {
      fireEvent.click(within(panel('Board status')).getByRole('button', { name: 'Reboot' }));
      await settle();
      const dialog = screen.getByRole('dialog');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Reboot' }));
      await settle();
    }

    it('shows "Rebooting…", then waits for the board, then "Back" and refreshes the store', async () => {
      await open();
      let diagCalls = 0;
      routes['/device/diag'] = () => {
        diagCalls += 1;
        if (diagCalls <= 3) return json(DIAG);
        if (diagCalls <= 5) throw new Error('down');
        return json({ ...DIAG, uptime_s: 4 });
      };
      await confirm();
      expect(posts()).toHaveLength(1);
      expect(String(posts()[0]?.[0])).toBe('/device/reboot');
      expect(screen.getByText('Rebooting…')).toBeTruthy();
      expect(
        (within(panel('Board status')).getByRole('button', { name: 'Reboot' }) as HTMLButtonElement)
          .disabled,
      ).toBe(true);
      const statusBefore = count('/device/status');
      await settle(30000);
      expect(screen.getByText('Back')).toBeTruthy();
      expect(count('/device/status')).toBeGreaterThan(statusBefore);
      expect(posts()).toHaveLength(1);
      expect(
        (within(panel('Board status')).getByRole('button', { name: 'Reboot' }) as HTMLButtonElement)
          .disabled,
      ).toBe(false);
    });

    it("shows today's give-up text when the board never comes back", async () => {
      await open();
      await confirm();
      await settle(200000);
      expect(screen.getByText(GIVE_UP_TEXT)).toBeTruthy();
      expect(
        (within(panel('Board status')).getByRole('button', { name: 'Reboot' }) as HTMLButtonElement)
          .disabled,
      ).toBe(false);
    });
  });

  describe('On Reboot confirmed: the operation lock', () => {
    it('holds the lock until the wait ends', async () => {
      await open();
      let diagCalls = 0;
      routes['/device/diag'] = () => {
        diagCalls += 1;
        if (diagCalls <= 2) return json(DIAG);
        if (diagCalls <= 4) throw new Error('down');
        return json({ ...DIAG, uptime_s: 4 });
      };
      fireEvent.click(within(panel('Board status')).getByRole('button', { name: 'Reboot' }));
      await settle();
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Reboot' }));
      await settle();
      expect(operation.value).toEqual({ label: 'Reboot' });
      await settle(30000);
      expect(screen.getByText('Back')).toBeTruthy();
      expect(operation.value).toBeNull();
    });

    it('disables Reboot while another operation runs', async () => {
      const hold = holdOperation('Install');
      await open();
      expect(
        (within(panel('Board status')).getByRole('button', { name: 'Reboot' }) as HTMLButtonElement)
          .disabled,
      ).toBe(true);
      act(() => hold?.release());
      expect(
        (within(panel('Board status')).getByRole('button', { name: 'Reboot' }) as HTMLButtonElement)
          .disabled,
      ).toBe(false);
    });
  });

  describe('On leaving the page while the reboot wait runs', () => {
    it('the wait goes on and coming back shows its line', async () => {
      await open();
      let diagCalls = 0;
      routes['/device/diag'] = () => {
        diagCalls += 1;
        if (diagCalls <= 2) return json(DIAG);
        if (diagCalls <= 4) throw new Error('down');
        return json({ ...DIAG, uptime_s: 4 });
      };
      fireEvent.click(within(panel('Board status')).getByRole('button', { name: 'Reboot' }));
      await settle();
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Reboot' }));
      await settle();
      act(() => cleanup());
      await settle(1000);
      await open();
      expect(screen.getByText('Rebooting…')).toBeTruthy();
      await settle(30000);
      expect(screen.getByText('Back')).toBeTruthy();
      expect(operation.value).toBeNull();
    });
  });

  describe('On Reboot answered 409 busy', () => {
    it('shows the busy message and sends nothing more', async () => {
      routes['/device/reboot'] = () => json({ error: 'busy', detail: 'update running' }, 409);
      await open();
      fireEvent.click(within(panel('Board status')).getByRole('button', { name: 'Reboot' }));
      await settle();
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Reboot' }));
      await settle();
      expect(screen.getByText('The device is busy: update running')).toBeTruthy();
      expect(posts()).toHaveLength(1);
      const diagBefore = count('/device/diag');
      await settle(3000);
      expect(count('/device/diag')).toBe(diagBefore);
      expect(
        (within(panel('Board status')).getByRole('button', { name: 'Reboot' }) as HTMLButtonElement)
          .disabled,
      ).toBe(false);
    });
  });

  describe('On the radio in fault or Thread stopped', () => {
    it('renders every section and calls no Thread endpoint', async () => {
      const fault: DeviceStatus = {
        ...STATUS,
        mode: 'RADIO_FAULT',
        fault_reason: 'storage unavailable',
      };
      status.value = fault;
      routes['/device/status'] = () => json(fault);
      await open();
      for (const name of [
        'Board status',
        'Load',
        'Memory',
        'Chip temperature',
        'Tasks',
        'OpenThread lock',
      ])
        expect(panel(name)).toBeTruthy();
      expect(within(panel('Board status')).getByText('Board fault')).toBeTruthy();
      expect(
        within(panel('Board status')).getByText(/settings storage did not start/),
      ).toBeTruthy();
      expect(
        paths().every((p) => p.startsWith('/device/') && !p.startsWith('/device/thread')),
      ).toBe(true);
    });

    it('renders every section with Thread stopped', async () => {
      status.value = { ...STATUS, mode: 'NO_RADIO', otbr_channel: null };
      await open();
      expect(within(panel('Tasks')).getAllByRole('row').length).toBeGreaterThan(1);
      expect(within(panel('Board status')).getByText('Board OK')).toBeTruthy();
    });
  });
});
