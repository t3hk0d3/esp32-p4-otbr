import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TrialBanner } from '../../src/shell/trial_banner';
import { network } from '../../src/state/board';

const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code });

let confirmAnswer: () => Response;
let fetchMock: ReturnType<typeof vi.fn>;

const calls = () => fetchMock.mock.calls.map((c) => [(c[1] as RequestInit)?.method ?? 'GET', c[0]]);
const banner = () => screen.queryByRole('region', { name: 'Network settings trial' });

beforeEach(() => {
  network.value = null;
  confirmAnswer = () => json({ status: 'ok' });
  fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/device/network/confirm' && init?.method === 'POST') return confirmAnswer();
    if (path === '/device/network') return json({ mode: 'single', trial: null });
    return json({ error: 'not_found' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('TrialBanner', () => {
  describe('on no trial', () => {
    it('renders nothing', () => {
      network.value = { mode: 'single', trial: null };
      const { container } = render(<TrialBanner />);
      expect(banner()).toBeNull();
      expect(container.textContent).toBe('');
    });

    it('renders nothing before the first answer', () => {
      render(<TrialBanner />);
      expect(banner()).toBeNull();
    });
  });

  describe('on a trial', () => {
    it('shows the countdown and "Keep new settings"', () => {
      network.value = { trial: { vlans: [], remaining_s: 299 } };
      render(<TrialBanner />);
      expect(banner()).not.toBeNull();
      expect(screen.getByText('4:59')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Keep new settings' })).toBeTruthy();
      expect(screen.getByText('New network settings are on trial')).toBeTruthy();
      expect(screen.getByRole('link', { name: 'See the settings' }).getAttribute('href')).toBe(
        '/ui/ethernet',
      );
    });

    it('says the settings are kept from a network that carries Admin', () => {
      network.value = { trial: { vlans: [], remaining_s: 299 } };
      render(<TrialBanner />);
      const text = banner()?.textContent ?? '';
      expect(text).toContain(
        'The board goes back to the previous settings unless you keep them from a network that carries Admin.',
      );
      expect(text).not.toContain('management interface');
    });

    it('counts down every second and re-syncs on a new answer', () => {
      vi.useFakeTimers();
      network.value = { trial: { vlans: [], remaining_s: 100 } };
      render(<TrialBanner />);
      expect(screen.getByText('1:40')).toBeTruthy();
      act(() => {
        vi.advanceTimersByTime(40000);
      });
      expect(screen.getByText('1:00')).toBeTruthy();
      act(() => {
        network.value = { trial: { vlans: [], remaining_s: 90 } };
      });
      expect(screen.getByText('1:30')).toBeTruthy();
    });

    it('hides when the countdown runs out', () => {
      vi.useFakeTimers();
      network.value = { trial: { vlans: [], remaining_s: 5 } };
      render(<TrialBanner />);
      act(() => {
        vi.advanceTimersByTime(6000);
      });
      expect(banner()).toBeNull();
    });
  });

  describe('on Keep new settings answered 200', () => {
    it('hides the banner and refreshes the network store', async () => {
      network.value = { trial: { vlans: [], remaining_s: 200 } };
      render(<TrialBanner />);
      fireEvent.click(screen.getByRole('button', { name: 'Keep new settings' }));
      await waitFor(() => expect(network.value?.trial).toBeNull());
      expect(banner()).toBeNull();
      expect(calls()).toEqual([
        ['POST', '/device/network/confirm'],
        ['GET', '/device/network'],
      ]);
      expect(network.value?.trial).toBeNull();
      expect(screen.getByRole('status').textContent).toBe('New settings kept.');
    });
  });

  describe('on 403 wrong_interface', () => {
    it("shows today's wrong-interface message and keeps the banner", async () => {
      confirmAnswer = () =>
        json(
          {
            error: 'wrong_interface',
            detail: 'confirm on a network that carries the admin role in the new configuration',
          },
          403,
        );
      network.value = { trial: { vlans: [], remaining_s: 200 } };
      render(<TrialBanner />);
      fireEvent.click(screen.getByRole('button', { name: 'Keep new settings' }));
      await waitFor(() =>
        expect(screen.getByRole('status').textContent).toBe(
          'Request failed (HTTP 403): confirm on a network that carries the admin role in the new configuration',
        ),
      );
      expect(banner()).not.toBeNull();
      expect(calls()).toEqual([['POST', '/device/network/confirm']]);
    });
  });
});
