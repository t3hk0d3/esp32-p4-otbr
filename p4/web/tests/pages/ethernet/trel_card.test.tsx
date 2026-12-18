import { act, cleanup, fireEvent, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STATUS } from '../overview/fixtures';
import { NET_SPLIT_TRIAL, NETWORK, STATUS_TREL, TREL, TREL_TWO_NETWORKS } from './fixtures';
import { board, calls, inCard, open, puts, region, settle, setup, trelLine } from './harness';

beforeEach(setup);
afterEach(() => {
  act(() => cleanup());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const sw = (name: 'Off' | 'On') =>
  inCard('TREL').getByRole('button', { name }) as HTMLButtonElement;
const peerRows = () => within(inCard('TREL').getByRole('table')).getAllByRole('row').slice(1);

describe('TrelCard', () => {
  describe('On status.trel', () => {
    it('shows the state, where, the switch, the counters and the peers', async () => {
      await open(NETWORK, STATUS_TREL);
      const card = region('TREL');
      expect(card.textContent).toContain('Active');
      expect(card.textContent).toContain('On Ethernet port');
      expect(sw('On').getAttribute('aria-pressed')).toBe('true');
      expect(card.textContent).toContain('18 204');
      expect(peerRows()).toHaveLength(2);
    });

    it('the network column shows the pan id and a chip; the preference marks a low TREL', async () => {
      await open(NETWORK, { ...STATUS, trel: TREL_TWO_NETWORKS });
      const [a, b] = peerRows();
      expect(a?.textContent).toContain('adf0d025c4b51f00 this');
      expect(b?.textContent).toContain('5965b57e30c0def4 other');
      expect(a?.textContent).toContain('TREL 100%');
      expect(b?.children[2]?.textContent).toBe('-');
      expect(region('TREL').textContent).toContain('+ 1 peer of another network');
      act(() => cleanup());
      await open(NETWORK, STATUS_TREL);
      const low = peerRows()[1]?.querySelector('[data-low]');
      expect(low?.textContent).toBe('22%');
    });

    it('a build without TREL hides the card', async () => {
      await open(NETWORK, { ...STATUS, trel: null });
      expect(screen.queryByRole('region', { name: 'TREL' })).toBeNull();
    });

    it('running TREL off is shown pressed Off', async () => {
      await open(
        {
          ...NETWORK,
          active: { mode: 'single', single: { vlan: 0, ipv4: { dhcp: true } }, trel: false },
        },
        { ...STATUS, trel: { ...TREL, enabled: false, active: false } },
      );
      expect(sw('Off').getAttribute('aria-pressed')).toBe('true');
      expect(region('TREL').textContent).toContain('Off');
      expect(screen.queryByTestId('action-bar')).toBeNull();
    });

    it('follows status.trel on the radio in fault', async () => {
      await open(NETWORK, { ...STATUS_TREL, mode: 'RADIO_FAULT', trel: { ...TREL, active: null } });
      expect(region('TREL').textContent).toContain('Unknown');
    });
  });

  describe('On a TREL switch as the only change', () => {
    it('reads /device/network first and PUTs the running config with trel flipped; no review', async () => {
      board.put = () => ({ status: 200, body: { status: 'applied' } });
      board.net = {
        ...NETWORK,
        active: {
          mode: 'single',
          single: { vlan: 0, ipv4: { dhcp: false, addr: '10.0.0.2', mask: '255.255.255.0' } },
        },
      };
      await open(NETWORK, STATUS_TREL);
      board.net = {
        ...NETWORK,
        active: {
          mode: 'single',
          single: { vlan: 0, ipv4: { dhcp: false, addr: '10.0.0.2', mask: '255.255.255.0' } },
        },
      };
      fireEvent.click(sw('Off'));
      await settle();
      expect(calls('/device/network')).toHaveLength(1);
      expect(puts()).toEqual([
        {
          mode: 'single',
          single: { vlan: 0, ipv4: { dhcp: false, addr: '10.0.0.2', mask: '255.255.255.0' } },
          trel: false,
        },
      ]);
      expect(trelLine().textContent).toBe('TREL off.');
      expect(screen.queryByTestId('action-bar')).toBeNull();
      expect(screen.queryByRole('region', { name: 'Review and apply' })).toBeNull();
    });

    it('a saved answer shows its detail', async () => {
      board.put = () => ({
        status: 200,
        body: { status: 'saved', detail: 'TREL starts with Thread.' },
      });
      await open(NETWORK, STATUS_TREL);
      fireEvent.click(sw('Off'));
      await settle();
      expect(trelLine().textContent).toBe('TREL starts with Thread.');
    });

    it('refuses while a trial runs', async () => {
      await open(NET_SPLIT_TRIAL, STATUS_TREL);
      fireEvent.click(sw('Off'));
      await settle();
      expect(puts()).toEqual([]);
      expect(trelLine().textContent).toBe('Keep or undo the network settings on trial first.');
    });

    it('says so when the network read fails', async () => {
      await open(NETWORK, STATUS_TREL);
      board.netFail = true;
      fireEvent.click(sw('Off'));
      await settle();
      expect(puts()).toEqual([]);
      expect(trelLine().textContent).toBe(
        'The network state could not be read; TREL was not switched.',
      );
    });

    it('a refusal shows why and keeps the state', async () => {
      board.put = () => ({
        status: 409,
        body: { error: 'busy', detail: 'confirm or revert the network change first' },
      });
      await open(NETWORK, STATUS_TREL);
      fireEvent.click(sw('Off'));
      await settle();
      expect(trelLine().textContent).toContain('confirm or revert');
      expect(sw('On').getAttribute('aria-pressed')).toBe('true');
      expect(sw('On').disabled).toBe(false);
    });

    it('a trial answer waits for the board', async () => {
      await open(NETWORK, STATUS_TREL);
      fireEvent.click(sw('Off'));
      await settle();
      expect(trelLine().textContent).toContain('Saved as a trial');
      await settle(200000);
      expect(trelLine().textContent).toBe(
        'The board did not come back at this address. Press Keep new settings within 5 minutes of its reboot, or it goes back to the previous settings by itself.',
      );
    });

    it('edits and Apply wait while the switch is being sent', async () => {
      let answer: (v: Response) => void = () => {};
      board.put = () => ({ status: 200, body: { status: 'applied' } });
      await open(NETWORK, STATUS_TREL);
      const real = globalThis.fetch;
      vi.stubGlobal(
        'fetch',
        vi.fn(async (path: string, init?: RequestInit) => {
          if (init?.method === 'PUT') return new Promise<Response>((r) => (answer = r));
          return (real as typeof fetch)(path, init);
        }),
      );
      fireEvent.click(sw('Off'));
      await settle();
      expect(sw('On').disabled).toBe(true);
      fireEvent.click(inCard('Ethernet port').getByRole('button', { name: 'Edit' }));
      expect(inCard('Ethernet port').queryByRole('button', { name: 'Done' })).toBeNull();
      answer(new Response(JSON.stringify({ status: 'applied' }), { status: 200 }));
      await settle();
      expect(screen.queryByTestId('action-bar')).toBeNull();
    });
  });

  describe('On a TREL switch with other edits pending', () => {
    it('only changes the draft; it appears as a review row', async () => {
      await open(NETWORK, STATUS_TREL);
      fireEvent.click(inCard('Ethernet port').getByRole('button', { name: 'Edit' }));
      fireEvent.click(inCard('Ethernet port').getByRole('button', { name: 'Tagged' }));
      fireEvent.input(inCard('Ethernet port').getByLabelText('VLAN ID (1–4094)'), {
        target: { value: '5' },
      });
      fireEvent.click(sw('Off'));
      await settle();
      expect(puts()).toEqual([]);
      fireEvent.click(screen.getByRole('button', { name: 'Review changes' }));
      const text = screen.getByRole('region', { name: 'Review and apply' }).textContent ?? '';
      expect(text).toContain('TREL (Thread over Ethernet)');
      expect(text).toContain('Ethernet port VLAN');
    });

    it('a review left with only TREL is applied without a reboot', async () => {
      board.put = () => ({ status: 200, body: { status: 'applied' } });
      await open(NETWORK, STATUS_TREL);
      fireEvent.click(inCard('Ethernet port').getByRole('button', { name: 'Edit' }));
      fireEvent.click(inCard('Ethernet port').getByRole('button', { name: 'Tagged' }));
      fireEvent.input(inCard('Ethernet port').getByLabelText('VLAN ID (1–4094)'), {
        target: { value: '5' },
      });
      fireEvent.click(sw('Off'));
      fireEvent.click(inCard('Ethernet port').getByRole('button', { name: 'Untagged' }));
      fireEvent.click(screen.getByRole('button', { name: 'Review changes' }));
      fireEvent.click(screen.getByRole('button', { name: 'Apply and reboot' }));
      await settle();
      expect(puts()).toEqual([
        { mode: 'single', single: { vlan: 0, ipv4: { dhcp: true } }, trel: false },
      ]);
      expect(screen.getByTestId('net-message').textContent).toBe('TREL off.');
      expect(screen.queryByTestId('action-bar')).toBeNull();
      expect(sw('Off').getAttribute('aria-pressed')).toBe('true');
    });
  });

  describe('On a hostile peer address', () => {
    it('renders as text', async () => {
      const evil = '<img src=x onerror=alert(1)>';
      await open(NETWORK, {
        ...STATUS,
        trel: {
          ...TREL,
          peer_list: [{ ...(TREL.peer_list[0] as object), address: evil } as never],
        },
      });
      expect(region('TREL').querySelector('img')).toBeNull();
      expect(region('TREL').textContent).toContain(evil);
    });
  });
});
