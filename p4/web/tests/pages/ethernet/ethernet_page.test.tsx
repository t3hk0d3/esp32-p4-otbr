import { act, cleanup, fireEvent, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eth } from '../../../src/pages/ethernet/network_state';
import { network } from '../../../src/state/board';
import { operation } from '../../../src/state/operation';
import { NET_SPLIT_TRIAL, NETWORK } from './fixtures';
import { board, calls, iface, inCard, netLine, open, puts, region, settle, setup } from './harness';

beforeEach(setup);
afterEach(() => {
  act(() => cleanup());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const setupCard = (name: RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;
const bar = () => screen.queryByTestId('action-bar');
const type = (card: string, label: string, value: string) =>
  fireEvent.input(inCard(card).getByLabelText(label), { target: { value } });
const click = (card: string, name: string) =>
  fireEvent.click(inCard(card).getByRole('button', { name }));
const review = () => screen.queryByRole('region', { name: 'Review and apply' });
const applyButton = () =>
  screen.getByRole('button', { name: 'Apply and reboot' }) as HTMLButtonElement;

/** Single port to static 10.0.0.2/24, then Review. */
async function staticReview() {
  click('Ethernet port', 'Edit');
  click('Ethernet port', 'Static');
  type('Ethernet port', 'Address and prefix length', '10.0.0.2/24');
  fireEvent.click(screen.getByRole('button', { name: 'Review changes' }));
  await settle();
}

describe('EthernetPage', () => {
  describe('On load with a running single port', () => {
    it('shows the setup, the interface with its live state, and no action bar', async () => {
      await open();
      expect(setupCard(/^Single port/).getAttribute('aria-pressed')).toBe('true');
      expect(setupCard(/^Single port/).textContent).toContain('In use now');
      expect(setupCard(/^Split management and Thread/).textContent).not.toContain('In use now');
      expect(iface('Management')).toBeNull();
      const card = region('Ethernet port');
      expect(card.textContent).toContain('Untagged');
      expect(card.textContent).toContain('Link up');
      expect(card.textContent).toContain('192.168.1.117');
      expect(card.textContent).toContain('from DHCP');
      expect(card.textContent).toContain('fe80::1');
      expect(card.textContent).toContain('fdaa:1::1');
      expect(bar()).toBeNull();
    });

    it('makes no request of its own (the store has the network and the status)', async () => {
      await open();
      await settle(20000);
      expect(calls('/device/network')).toHaveLength(0);
      expect(calls('/device/status')).toHaveLength(0);
    });
  });

  describe('On a trial running', () => {
    it('the trial configuration is what runs and what is edited', async () => {
      await open(NET_SPLIT_TRIAL);
      expect(setupCard(/^Split management and Thread/).getAttribute('aria-pressed')).toBe('true');
      const bb = region('Thread backbone');
      expect(bb.textContent).toContain('Link down');
      expect(bb.textContent).toContain('static');
      expect(bb.textContent).toContain('gateway 192.168.20.1');
      expect(bar()).toBeNull();
    });
  });

  describe('On picking split', () => {
    it('opens both new interfaces in edit, not in use yet', async () => {
      await open();
      fireEvent.click(setupCard(/^Split management and Thread/));
      expect(iface('Ethernet port')).toBeNull();
      expect(region('Management').textContent).toContain('Not in use yet');
      expect(inCard('Management').getByRole('button', { name: 'Done' })).toBeTruthy();
      expect(inCard('Thread backbone').getByRole('button', { name: 'Done' })).toBeTruthy();
    });

    it('validates inline and drives the action bar', async () => {
      await open();
      fireEvent.click(setupCard(/^Split management and Thread/));
      type('Management', 'VLAN ID (1–4094)', '');
      type('Thread backbone', 'VLAN ID (1–4094)', '');
      expect(region('Management').textContent).toContain('Enter a VLAN ID from 1 to 4094.');
      expect(bar()?.textContent).toContain('Fix 2 problems before you review the changes.');
      expect(
        (screen.getByRole('button', { name: 'Review changes' }) as HTMLButtonElement).disabled,
      ).toBe(true);
      type('Management', 'VLAN ID (1–4094)', '10');
      type('Thread backbone', 'VLAN ID (1–4094)', '20');
      expect(bar()?.textContent).toContain('5 changes not applied yet.');
      expect(
        (screen.getByRole('button', { name: 'Review changes' }) as HTMLButtonElement).disabled,
      ).toBe(false);
    });

    it('equal VLAN IDs show a global error', async () => {
      await open();
      fireEvent.click(setupCard(/^Split management and Thread/));
      type('Management', 'VLAN ID (1–4094)', '20');
      type('Thread backbone', 'VLAN ID (1–4094)', '20');
      expect(screen.getByTestId('global-errors').textContent).toContain('different VLAN');
    });

    it('Discard goes back to the running settings', async () => {
      await open();
      fireEvent.click(setupCard(/^Split management and Thread/));
      fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
      expect(setupCard(/^Single port/).getAttribute('aria-pressed')).toBe('true');
      expect(bar()).toBeNull();
      expect(region('Ethernet port').textContent).toContain('192.168.1.117');
    });
  });

  describe('On a later network answer', () => {
    it('does not overwrite the draft', async () => {
      await open();
      click('Ethernet port', 'Edit');
      click('Ethernet port', 'Static');
      type('Ethernet port', 'Address and prefix length', '10.0.0.2/24');
      act(() => {
        network.value = { ...NETWORK, interfaces: [] };
      });
      expect(
        (inCard('Ethernet port').getByLabelText('Address and prefix length') as HTMLInputElement)
          .value,
      ).toBe('10.0.0.2/24');
    });
  });

  describe('On a valid change and Review', () => {
    it('shows the changes table and the reach text; Apply is enabled without tagged VLANs', async () => {
      await open();
      await staticReview();
      const r = review() as HTMLElement;
      const row = within(r).getAllByRole('row')[1] as HTMLElement;
      expect([...row.children].map((c) => c.textContent)).toEqual([
        'Ethernet port IPv4',
        'Automatic (DHCP)',
        'Static 10.0.0.2/24',
      ]);
      expect(r.textContent).toContain('Open the device page again at http://10.0.0.2');
      expect(within(r).queryByRole('checkbox')).toBeNull();
      expect(applyButton().disabled).toBe(false);
      expect(bar()).toBeNull();
    });

    it('tagged VLANs need the switch tick before Apply; a later VLAN edit needs a new tick', async () => {
      await open();
      fireEvent.click(setupCard(/^Split management and Thread/));
      type('Management', 'VLAN ID (1–4094)', '10');
      type('Thread backbone', 'VLAN ID (1–4094)', '20');
      fireEvent.click(screen.getByRole('button', { name: 'Review changes' }));
      const tick = within(review() as HTMLElement).getByRole('checkbox') as HTMLInputElement;
      expect(review()?.textContent).toContain('carries VLAN 10 and VLAN 20 as tagged VLANs');
      expect(applyButton().disabled).toBe(true);
      fireEvent.click(tick);
      expect(applyButton().disabled).toBe(false);
      fireEvent.click(screen.getByRole('button', { name: 'Back to editing' }));
      click('Thread backbone', 'Edit');
      type('Thread backbone', 'VLAN ID (1–4094)', '30');
      fireEvent.click(screen.getByRole('button', { name: 'Review changes' }));
      expect(review()?.textContent).toContain('VLAN 10 and VLAN 30');
      expect(
        (within(review() as HTMLElement).getByRole('checkbox') as HTMLInputElement).checked,
      ).toBe(false);
      expect(applyButton().disabled).toBe(true);
    });

    it('the review closes when the running settings change', async () => {
      await open();
      await staticReview();
      act(() => {
        network.value = {
          ...NETWORK,
          active: { mode: 'single', single: { vlan: 5, ipv4: { dhcp: true } } },
        };
      });
      expect(review()).toBeNull();
    });
  });

  describe('On Apply answered {status:"trial"}', () => {
    it('PUTs the body, says where to go and holds the lock through the wait; Back when the board returns', async () => {
      let probes = 0;
      board.diag = () => {
        probes += 1;
        return probes === 2 ? 'down' : { status: 200, body: { uptime_s: probes === 1 ? 101 : 3 } };
      };
      await open();
      await staticReview();
      fireEvent.click(applyButton());
      await settle();
      expect(puts()).toEqual([
        {
          mode: 'single',
          single: { vlan: 0, ipv4: { dhcp: false, addr: '10.0.0.2', mask: '255.255.255.0' } },
          trel: true,
        },
      ]);
      expect(netLine().textContent).toBe(
        'Saved as a trial. The board is rebooting: open http://10.0.0.2 and press Keep new settings within 5 minutes.',
      );
      expect(operation.value).not.toBeNull();
      expect(applyButton().disabled).toBe(true);
      // Edits are ignored while the board reboots.
      fireEvent.click(setupCard(/^Split management and Thread/));
      expect(setupCard(/^Single port/).getAttribute('aria-pressed')).toBe('true');
      await settle(10000);
      expect(netLine().textContent).toBe('Back');
      expect(operation.value).toBeNull();
      expect(calls('/device/network').length).toBeGreaterThan(0);
    });
  });

  describe('On the board never answering at this address', () => {
    it('gives up after 3 min naming the new address and releases the lock', async () => {
      board.diag = () => 'down';
      await open();
      await staticReview();
      fireEvent.click(applyButton());
      await settle(170000);
      expect(operation.value).not.toBeNull();
      await settle(20000);
      expect(netLine().textContent).toBe(
        'The board did not come back at this address. Open http://10.0.0.2 and press Keep new settings within 5 minutes of its reboot, or it goes back to the previous settings by itself.',
      );
      expect(operation.value).toBeNull();
    });
  });

  describe('On Apply refused', () => {
    it.each([
      [
        400,
        { error: 'invalid_config', detail: 'thread_bb.vlan' },
        'Request failed (HTTP 400): thread_bb.vlan',
      ],
      [409, { error: 'busy', detail: 'update running' }, 'The device is busy: update running'],
    ])(
      '%i shows errorMessage; the review stays open; Apply is enabled again',
      async (code, body, text) => {
        board.put = () => ({ status: code, body });
        await open();
        await staticReview();
        fireEvent.click(applyButton());
        await settle();
        expect(netLine().textContent).toBe(text);
        expect(review()).not.toBeNull();
        expect(applyButton().disabled).toBe(false);
        expect(operation.value).toBeNull();
      },
    );
  });

  describe('On Apply with no answer', () => {
    it('names where to look', async () => {
      board.put = () => 'down';
      await open();
      await staticReview();
      fireEvent.click(applyButton());
      await settle();
      expect(netLine().textContent).toBe(
        'No answer from the board (the connection was closed or it is rebooting). If the board saved the new settings, it is rebooting: open http://10.0.0.2 and press Keep new settings within 5 minutes.',
      );
      expect(operation.value).toBeNull();
    });
  });

  describe('On the page details', () => {
    it('announces a fallback with its error', async () => {
      await open({ ...NETWORK, fallback: true, error: 'ESP_ERR_INVALID_ARG' });
      expect(
        screen.getByText(
          'The stored settings could not be applied (ESP_ERR_INVALID_ARG); the defaults are running.',
        ),
      ).toBeTruthy();
    });

    it('counts the dropped VLAN frames', async () => {
      await open({ ...NETWORK, vlan_rx_dropped: 7 });
      expect(screen.getByText('Frames dropped for an unknown VLAN since boot: 7')).toBeTruthy();
    });

    it('an unset gateway reads as none', async () => {
      await open({
        ...NETWORK,
        active: {
          mode: 'single',
          single: {
            vlan: 0,
            ipv4: {
              dhcp: false,
              addr: '192.168.1.117',
              mask: '255.255.255.0',
              gw: '0.0.0.0',
              dns: '0.0.0.0',
            },
          },
        },
      });
      expect(region('Ethernet port').textContent).toContain('no gateway or DNS server');
      expect(bar()).toBeNull();
    });

    it('errors stay visible when the editor is closed', async () => {
      await open();
      click('Ethernet port', 'Edit');
      click('Ethernet port', 'Static');
      type('Ethernet port', 'Address and prefix length', '10.0.0.2');
      click('Ethernet port', 'Done');
      expect(inCard('Ethernet port').queryByLabelText('Address and prefix length')).toBeNull();
      expect(region('Ethernet port').textContent).toContain('192.168.1.10/24');
    });

    it('error messages are not rebuilt while unchanged', async () => {
      await open();
      click('Ethernet port', 'Edit');
      click('Ethernet port', 'Static');
      type('Ethernet port', 'Address and prefix length', '10.0.0.2');
      const first = inCard('Ethernet port').getByRole('alert');
      act(() => {
        network.value = { ...NETWORK };
      });
      expect(inCard('Ethernet port').getByRole('alert')).toBe(first);
    });

    it('server text is rendered as text', async () => {
      await open({
        ...NETWORK,
        interfaces: [{ name: 'eth', vlan: 0, link: true, ipv4: '<b>x</b>', ipv6: [] }],
      });
      expect(region('Ethernet port').querySelector('b')).toBeNull();
      expect(region('Ethernet port').textContent).toContain('<b>x</b>');
    });
  });

  describe('On leaving the page during the reboot wait and coming back', () => {
    it('the line is still shown and Apply stays disabled', async () => {
      await open();
      await staticReview();
      fireEvent.click(applyButton());
      await settle();
      act(() => cleanup());
      await settle(1000);
      await open();
      expect(netLine().textContent).toContain('Saved as a trial');
      expect(eth.review.value).toBe(true);
      expect(applyButton().disabled).toBe(true);
      await settle(200000);
    });
  });
});
