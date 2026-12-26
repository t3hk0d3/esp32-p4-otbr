import { act, cleanup, fireEvent, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onLostWrite } from '../../../src/api/client';
import type { NetworkConfig, NetworkInterface } from '../../../src/api/types';
import { eth } from '../../../src/pages/ethernet/network_state';
import { network } from '../../../src/state/board';
import { operation } from '../../../src/state/operation';
import { STATUS } from '../overview/fixtures';
import {
  ISSUE83_CFG,
  NET_ISSUE83,
  NET_SPLIT_TRIAL,
  NETWORK,
  OFF6_CFG,
  STATIC6_CFG,
} from './fixtures';
import { board, calls, iface, inCard, netLine, open, puts, region, settle, setup } from './harness';

beforeEach(setup);
afterEach(() => {
  onLostWrite(async () => false);
  act(() => cleanup());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const bar = () => screen.queryByTestId('action-bar');
const type = (card: string, label: string, value: string) =>
  fireEvent.input(inCard(card).getByLabelText(label), { target: { value } });
const click = (card: string, name: string) =>
  fireEvent.click(inCard(card).getByRole('button', { name }));
const review = () => screen.queryByRole('region', { name: 'Review and apply' });
const matrix = () => screen.queryByRole('region', { name: 'What each network carries' });
const cell = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const applyButton = () => button('Apply and reboot');
const globalErrors = () => screen.queryByTestId('global-errors');
const VLAN_ID = 'VLAN ID (1–4094)';
/** One choice of the "IPv4" or "IPv6" control of a card ("Static" is in both). */
const choice = (card: string, group: string, name: string) =>
  within(inCard(card).getByRole('group', { name: group })).getByRole('button', {
    name,
  }) as HTMLButtonElement;
const choose = (card: string, group: string, name: string) =>
  fireEvent.click(choice(card, group, name));
const address = (card: string) =>
  inCard(card).queryByLabelText('IPv6 address') as HTMLInputElement | null;
/** The text of a card's row by its label; null without the row. */
const row = (card: string, label: string) =>
  inCard(card).queryByText(label)?.parentElement?.textContent ?? null;
/** The lines of a card's "IPv6" row. */
const ipv6Lines = (card: string) =>
  [...(inCard(card).getByText('IPv6').nextElementSibling?.children ?? [])].map(
    (line) => line.textContent,
  );
const reviewRows = () =>
  within(review() as HTMLElement)
    .getAllByRole('row')
    .slice(1)
    .map((x) => [...x.children].map((c) => c.textContent));

/** Issue 83 running, the editor of the network without the Thread backbone open. */
async function editUntagged() {
  await open(NET_ISSUE83);
  click('Untagged', 'Edit');
}

async function reviewTickApply() {
  fireEvent.click(button('Review changes'));
  fireEvent.click(within(review() as HTMLElement).getByRole('checkbox'));
  fireEvent.click(applyButton());
  await settle();
}

/** The untagged network to static 10.0.0.2/24, then Review. */
async function staticReview() {
  click('Untagged', 'Edit');
  choose('Untagged', 'IPv4', 'Static');
  type('Untagged', 'Address and prefix length', '10.0.0.2/24');
  fireEvent.click(button('Review changes'));
  await settle();
}

/** Issue 83 from a single network: a second network on VLAN 20 with the Thread backbone. */
function addBackboneVlan(vlan = '20') {
  fireEvent.click(button('Add network'));
  type('New network', VLAN_ID, vlan);
  fireEvent.click(cell(`Thread backbone on VLAN ${vlan}`));
}

describe('EthernetPage', () => {
  describe('On load with one running network', () => {
    it('shows one card with its live state that carries everything, no matrix and no action bar', async () => {
      await open();
      expect(screen.getByRole('region', { name: 'Networks' })).toBeTruthy();
      const card = region('Untagged');
      expect(card.textContent).toContain('Link up');
      expect(card.textContent).toContain('192.168.1.117 from DHCP');
      expect(card.textContent).toContain('fe80::1');
      expect(card.textContent).toContain('fdaa:1::1');
      expect(card.textContent).toContain('Carries everything');
      expect(inCard('Untagged').queryByRole('button', { name: 'Remove' })).toBeNull();
      expect(matrix()).toBeNull();
      expect(bar()).toBeNull();
    });

    it('offers Add network and counts the networks', async () => {
      await open();
      expect(button('Add network').disabled).toBe(false);
      expect(screen.getByText('1 of 2')).toBeTruthy();
      expect(screen.queryByText('The board supports two networks.')).toBeNull();
    });

    it('makes no request of its own (the store has the network and the status)', async () => {
      await open();
      await settle(20000);
      expect(calls('/device/network')).toHaveLength(0);
      expect(calls('/device/status')).toHaveLength(0);
    });
  });

  describe('On two running networks (a trial)', () => {
    it('shows two cards; Remove on the second only; the trial config is what runs', async () => {
      await open(NET_SPLIT_TRIAL);
      expect(inCard('VLAN 10').queryByRole('button', { name: 'Remove' })).toBeNull();
      expect(inCard('VLAN 20').getByRole('button', { name: 'Remove' })).toBeTruthy();
      const bb = region('VLAN 20');
      expect(bb.textContent).toContain('Link down');
      expect(bb.textContent).toContain('static');
      expect(bb.textContent).toContain('gateway 192.168.20.1');
      expect(bb.textContent).toContain('Carries Thread management, Thread backbone, RCP proxy.');
      expect(bar()).toBeNull();
    });

    it('Add network is disabled with the reason', async () => {
      await open(NET_SPLIT_TRIAL);
      const add = button('Add network');
      expect(add.disabled).toBe(true);
      expect(screen.getByText('2 of 2')).toBeTruthy();
      const reason = screen.getByText('The board supports two networks.');
      expect(add.getAttribute('aria-describedby')).toBe(reason.id);
    });

    it('the matrix has the Thread backbone as radios and the other five roles as checkboxes', async () => {
      await open(NET_SPLIT_TRIAL);
      const m = matrix() as HTMLElement;
      expect(within(m).getAllByRole('radio')).toHaveLength(2);
      expect(within(m).getAllByRole('checkbox')).toHaveLength(10);
      expect(cell('Thread backbone on VLAN 20').checked).toBe(true);
      expect(cell('Thread backbone on VLAN 10').checked).toBe(false);
      expect(cell('Admin on VLAN 10').checked).toBe(true);
      expect(cell('Admin on VLAN 20').checked).toBe(false);
      const rows = within(m).getAllByRole('rowheader');
      expect(rows.map((r) => r.textContent)).toEqual([
        'Adminweb UI, device API',
        'Thread managementREST API, border agent',
        'Thread backbonerouting, TREL, discovery',
        'RCP proxyradio access over TCP and UDP',
        'USB/IPUSB devices over the network',
        'ZigbeeZHA connection',
      ]);
    });
  });

  describe('On Add network', () => {
    it('adds a tagged network without roles, its editor open, and the matrix', async () => {
      await open();
      fireEvent.click(button('Add network'));
      const card = region('New network');
      expect(card.textContent).toContain('Not in use yet');
      expect(card.textContent).toContain('Carries nothing.');
      expect(inCard('New network').getByRole('button', { name: 'Done' })).toBeTruthy();
      expect(inCard('New network').getByRole('button', { name: 'Remove' })).toBeTruthy();
      expect(button('Add network').disabled).toBe(true);
      expect(matrix()).not.toBeNull();
      expect(cell('Admin on New network').checked).toBe(false);
    });

    it('the rules are shown in words and block the review until fixed', async () => {
      await open();
      fireEvent.click(button('Add network'));
      expect(region('New network').textContent).toContain('Enter a VLAN ID from 1 to 4094.');
      expect(region('New network').textContent).toContain(
        'This network carries nothing. Give it a role or remove it.',
      );
      expect(bar()?.textContent).toContain('Fix 2 problems before you review the changes.');
      expect(button('Review changes').disabled).toBe(true);
      type('New network', VLAN_ID, '20');
      fireEvent.click(cell('Thread backbone on VLAN 20'));
      expect(cell('Thread backbone on Untagged').checked).toBe(false);
      expect(bar()?.textContent).toContain('3 changes not applied yet.');
      expect(button('Review changes').disabled).toBe(false);
    });

    it('a network without Admin is a broken rule; ticking it back fixes it', async () => {
      await open();
      addBackboneVlan();
      fireEvent.click(cell('Admin on Untagged'));
      expect(globalErrors()?.textContent).toContain('No network carries Admin.');
      expect(button('Review changes').disabled).toBe(true);
      fireEvent.click(cell('Admin on VLAN 20'));
      expect(globalErrors()).toBeNull();
      expect(button('Review changes').disabled).toBe(false);
    });

    it('two untagged networks: the second says so', async () => {
      await open();
      fireEvent.click(button('Add network'));
      click('New network', 'Untagged');
      const cards = screen.getAllByRole('region', { name: 'Untagged' });
      expect(cards[0]?.textContent).not.toContain('Only one network can be untagged.');
      expect(cards[1]?.textContent).toContain('Only one network can be untagged.');
    });

    it('Remove takes it away again: one network that carries everything, no changes', async () => {
      await open();
      addBackboneVlan();
      click('VLAN 20', 'Remove');
      expect(iface('VLAN 20')).toBeNull();
      expect(region('Untagged').textContent).toContain('Carries everything');
      expect(matrix()).toBeNull();
      expect(bar()).toBeNull();
    });

    it('Discard goes back to the running settings', async () => {
      await open();
      addBackboneVlan();
      fireEvent.click(button('Discard changes'));
      expect(iface('VLAN 20')).toBeNull();
      expect(bar()).toBeNull();
      expect(region('Untagged').textContent).toContain('192.168.1.117');
    });
  });

  describe('On the editor with one network', () => {
    it('shows no IPv6 control, and the one-network sentence', async () => {
      await open();
      click('Untagged', 'Edit');
      expect(inCard('Untagged').getByRole('group', { name: 'IPv4' })).toBeTruthy();
      expect(inCard('Untagged').queryByRole('group', { name: 'IPv6' })).toBeNull();
      expect(address('Untagged')).toBeNull();
      expect(region('Untagged').textContent).toContain(
        'With one network IPv6 is automatic. With two, the one without the Thread backbone can use Static or Off.',
      );
      expect(region('Untagged').textContent).not.toContain('there is nothing to set');
    });
  });

  describe('On the editor with two networks', () => {
    it('shows the group "IPv6" with its three choices and the hint of the chosen one', async () => {
      await editUntagged();
      const group = inCard('Untagged').getByRole('group', { name: 'IPv6' });
      expect(
        within(group)
          .getAllByRole('button')
          .map((b) => [b.textContent, b.getAttribute('aria-pressed')]),
      ).toEqual([
        ['Automatic (SLAAC + RDNSS)', 'true'],
        ['Static', 'false'],
        ['Off', 'false'],
      ]);
      expect(region('Untagged').textContent).toContain(
        "Addresses come from your router's advertisements. A DNS server advertised here is not used.",
      );
      choose('Untagged', 'IPv6', 'Off');
      expect(region('Untagged').textContent).toContain(
        'No IPv6 on this network: the board is reached by IPv4 only here.',
      );
    });

    it('Static shows the field "IPv6 address"; the other choices do not', async () => {
      await editUntagged();
      expect(address('Untagged')).toBeNull();
      choose('Untagged', 'IPv6', 'Static');
      expect(address('Untagged')?.placeholder).toBe('fd00:20::5');
      type('Untagged', 'IPv6 address', 'fd00:20::5');
      expect(address('Untagged')?.value).toBe('fd00:20::5');
      choose('Untagged', 'IPv6', 'Off');
      expect(address('Untagged')).toBeNull();
    });

    it("the Thread backbone's network: Static and Off are unavailable, reachable and described", async () => {
      await open(NET_ISSUE83);
      click('VLAN 20', 'Edit');
      const reason =
        "The Thread backbone's network must use automatic IPv6: the border router needs router advertisements there.";
      for (const name of ['Static', 'Off']) {
        const b = choice('VLAN 20', 'IPv6', name);
        expect(b.getAttribute('aria-disabled')).toBe('true');
        expect(b.disabled).toBe(false);
        expect(b.tabIndex).toBe(0);
        const id = b.getAttribute('aria-describedby') ?? '';
        expect(document.getElementById(id)?.textContent).toBe(reason);
        fireEvent.click(b);
      }
      expect(
        choice('VLAN 20', 'IPv6', 'Automatic (SLAAC + RDNSS)').getAttribute('aria-pressed'),
      ).toBe('true');
      expect(bar()).toBeNull();
      expect(inCard('VLAN 20').getByText(reason)).toBeTruthy();
    });
  });

  describe('On a static IPv6 address', () => {
    it("a bad one is in the card's error list and there is nothing to apply", async () => {
      await editUntagged();
      choose('Untagged', 'IPv6', 'Static');
      type('Untagged', 'IPv6 address', 'fe80::1');
      expect(inCard('Untagged').getByRole('alert').textContent).toBe(
        'IPv6 address: use a global or unique-local address of the board, for example 2001:db8:20::5 or fd00:20::5.',
      );
      expect(button('Review changes').disabled).toBe(true);
      expect(screen.queryByRole('button', { name: 'Apply and reboot' })).toBeNull();
    });

    it('spaces and /64 around it are accepted; apply sends the address alone', async () => {
      await editUntagged();
      choose('Untagged', 'IPv6', 'Static');
      type('Untagged', 'IPv6 address', ' FD00:20::0005/64 ');
      expect(inCard('Untagged').queryByRole('alert')).toBeNull();
      await reviewTickApply();
      expect(puts()).toEqual([STATIC6_CFG]);
      await settle(200000);
    });
  });

  describe('On a change of IPv6 alone', () => {
    it('to Static: the review lists the row and warns that the automatic addresses go', async () => {
      await editUntagged();
      choose('Untagged', 'IPv6', 'Static');
      type('Untagged', 'IPv6 address', 'fd00:20::5');
      fireEvent.click(button('Review changes'));
      expect(reviewRows()).toEqual([
        ['Untagged IPv6', 'Automatic (SLAAC + RDNSS)', 'Static fd00:20::5'],
      ]);
      expect(within(review() as HTMLElement).getByTestId('review-warnings').textContent).toBe(
        'Untagged loses its automatic IPv6 addresses: the board answers at fd00:20::5 and at its IPv4 address there.',
      );
    });

    it('to Off: the review lists the row and warns, and apply goes through the trial', async () => {
      await editUntagged();
      choose('Untagged', 'IPv6', 'Off');
      expect(bar()?.textContent).toContain('1 change not applied yet.');
      fireEvent.click(button('Review changes'));
      expect(reviewRows()).toEqual([['Untagged IPv6', 'Automatic (SLAAC + RDNSS)', 'Off']]);
      expect(within(review() as HTMLElement).getByTestId('review-warnings').textContent).toBe(
        'Untagged will have no IPv6: the page, Home Assistant and other clients reach the board by IPv4 only there.',
      );
      fireEvent.click(within(review() as HTMLElement).getByRole('checkbox'));
      fireEvent.click(applyButton());
      await settle();
      expect(puts()).toEqual([OFF6_CFG]);
      expect(netLine().textContent).toContain('Saved as a trial.');
      await settle(200000);
    });
  });

  describe('On the running cards', () => {
    it('the "IPv6" row has a line per address and one for the mode', async () => {
      const [mgmt, backbone] = NET_ISSUE83.interfaces ?? [];
      const live = { ...backbone, ipv6: ['fe80::1', 'fdaa:1::1'] } as NetworkInterface;
      await open({ ...NET_ISSUE83, interfaces: [mgmt as NetworkInterface, live] });
      expect(ipv6Lines('VLAN 20')).toEqual(['fe80::1', 'fdaa:1::1', 'automatic']);
    });

    it('the "IPv6" row without an address says "none yet" and the mode', async () => {
      await open({ ...NET_ISSUE83, active: STATIC6_CFG });
      expect(ipv6Lines('VLAN 20')).toEqual(['none yet', 'automatic']);
    });

    it('the "IPv6" row has a configured address not in use on its own line', async () => {
      await open({ ...NET_ISSUE83, active: STATIC6_CFG });
      expect(ipv6Lines('Untagged')).toEqual(['none yet', 'static', '(fd00:20::5 not in use)']);
    });

    it('the "IPv6" row of a network with IPv6 off says "off"', async () => {
      await open({ ...NET_ISSUE83, active: OFF6_CFG });
      expect(ipv6Lines('Untagged')).toEqual(['off']);
    });

    it('the backbone\'s card alone has the row "DNS servers"', async () => {
      await open({
        ...NET_ISSUE83,
        active: ISSUE83_CFG,
        dns_servers: ['192.168.1.1', null, 'fd00:49::1'],
      });
      expect(row('VLAN 20', 'DNS servers')).toBe(
        "DNS servers192.168.1.1, then fd00:49::1 (from the router's advertisements)",
      );
      expect(row('Untagged', 'DNS servers')).toBeNull();
    });

    it('no "DNS servers" row when the board does not say', async () => {
      await open(NET_ISSUE83);
      expect(row('VLAN 20', 'DNS servers')).toBeNull();
    });
  });

  describe('On a later network answer', () => {
    it('does not overwrite the draft', async () => {
      await open();
      click('Untagged', 'Edit');
      choose('Untagged', 'IPv4', 'Static');
      type('Untagged', 'Address and prefix length', '10.0.0.2/24');
      act(() => {
        network.value = { ...NETWORK, interfaces: [] };
      });
      expect(
        (inCard('Untagged').getByLabelText('Address and prefix length') as HTMLInputElement).value,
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
        'Untagged IPv4',
        'Automatic (DHCP)',
        'Static 10.0.0.2/24',
      ]);
      expect(r.textContent).toContain('Open the device page again at http://10.0.0.2');
      expect(within(r).queryByRole('checkbox')).toBeNull();
      expect(within(r).queryByTestId('review-warnings')).toBeNull();
      expect(applyButton().disabled).toBe(false);
      expect(bar()).toBeNull();
    });

    it('issue 83: the rows, the backbone warning, and the tick before Apply', async () => {
      await open();
      addBackboneVlan();
      fireEvent.click(button('Review changes'));
      const r = review() as HTMLElement;
      const rows = within(r)
        .getAllByRole('row')
        .slice(1)
        .map((x) => [...x.children].map((c) => c.textContent));
      expect(rows).toEqual([
        ['Networks', 'Untagged', 'Untagged, VLAN 20'],
        ['VLAN 20 IPv4', 'Not in use', 'Automatic (DHCP)'],
        ['Thread backbone', 'Untagged', 'VLAN 20'],
      ]);
      expect(within(r).getByTestId('review-warnings').textContent).toBe(
        'Thread devices and the Matter server must reach VLAN 20 after this. Home Assistant keeps using the address of the network with Thread management.',
      );
      expect(r.textContent).toContain('carries VLAN 20 as tagged VLANs');
      expect(applyButton().disabled).toBe(true);
      fireEvent.click(within(r).getByRole('checkbox'));
      expect(applyButton().disabled).toBe(false);
    });

    it('a later VLAN edit needs a new tick', async () => {
      await open();
      addBackboneVlan();
      fireEvent.click(button('Review changes'));
      fireEvent.click(within(review() as HTMLElement).getByRole('checkbox'));
      fireEvent.click(button('Back to editing'));
      click('VLAN 20', 'Edit');
      type('VLAN 20', VLAN_ID, '30');
      fireEvent.click(button('Review changes'));
      expect(review()?.textContent).toContain('carries VLAN 30 as tagged VLANs');
      expect(
        (within(review() as HTMLElement).getByRole('checkbox') as HTMLInputElement).checked,
      ).toBe(false);
      expect(applyButton().disabled).toBe(true);
    });

    it('Zigbee leaving its last network while it runs is warned about; Apply stays enabled', async () => {
      await open(NET_ISSUE83, { ...STATUS, zigbee_channel: 'builtin-c6' });
      fireEvent.click(cell('Zigbee on Untagged'));
      fireEvent.click(button('Review changes'));
      const r = review() as HTMLElement;
      expect(within(r).getByTestId('review-warnings').textContent).toBe(
        'Zigbee is running and no network will carry it: ZHA loses its connection.',
      );
      fireEvent.click(within(r).getByRole('checkbox'));
      expect(applyButton().disabled).toBe(false);
    });

    it('Zigbee leaving its last network while it does not run: no warning', async () => {
      await open(NET_ISSUE83, { ...STATUS, zigbee_channel: null });
      fireEvent.click(cell('Zigbee on Untagged'));
      fireEvent.click(button('Review changes'));
      expect(within(review() as HTMLElement).queryByTestId('review-warnings')).toBeNull();
    });

    it('removing the second running network: the review shows one network with every role', async () => {
      await open(NET_ISSUE83);
      click('VLAN 20', 'Remove');
      fireEvent.click(button('Review changes'));
      const rows = within(review() as HTMLElement)
        .getAllByRole('row')
        .slice(1)
        .map((x) => [...x.children].map((c) => c.textContent));
      expect(rows).toEqual([
        ['Networks', 'Untagged, VLAN 20', 'Untagged'],
        ['Thread backbone', 'VLAN 20', 'Untagged'],
      ]);
      expect(within(review() as HTMLElement).queryByRole('checkbox')).toBeNull();
    });

    it('the review closes when the running settings change', async () => {
      await open();
      await staticReview();
      act(() => {
        network.value = {
          ...NETWORK,
          active: { vlans: [{ vlan: 5, ipv4: { dhcp: true }, roles: [] }] },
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
          vlans: [
            {
              vlan: 0,
              ipv4: { dhcp: false, addr: '10.0.0.2', mask: '255.255.255.0' },
              roles: ['admin', 'thread-mgmt', 'thread-backbone', 'rcp-proxy', 'usb-ip', 'zigbee'],
            },
          ],
          trel: true,
        },
      ]);
      expect(netLine().textContent).toBe(
        'Saved as a trial. The board is rebooting: open http://10.0.0.2 and press Keep new settings within 5 minutes.',
      );
      expect(operation.value).not.toBeNull();
      expect(applyButton().disabled).toBe(true);
      // Edits are ignored while the board reboots.
      fireEvent.click(button('Add network'));
      expect(iface('New network')).toBeNull();
      await settle(10000);
      expect(netLine().textContent).toBe('Back');
      expect(operation.value).toBeNull();
      expect(calls('/device/network').length).toBeGreaterThan(0);
    });

    it('issue 83: the PUT body is the new shape with the roles in matrix order', async () => {
      await open();
      addBackboneVlan();
      fireEvent.click(button('Review changes'));
      fireEvent.click(within(review() as HTMLElement).getByRole('checkbox'));
      fireEvent.click(applyButton());
      await settle();
      expect(puts()).toEqual([
        {
          vlans: [
            {
              vlan: 0,
              ipv4: { dhcp: true },
              roles: ['admin', 'thread-mgmt', 'rcp-proxy', 'usb-ip', 'zigbee'],
            },
            { vlan: 20, ipv4: { dhcp: true }, roles: ['thread-backbone'] },
          ],
          trel: true,
        },
      ]);
      await settle(200000);
    });

    it('after Back the draft follows the running config again: no change is left', async () => {
      board.diag = () => ({ status: 200, body: { uptime_s: 3 } });
      await open();
      addBackboneVlan();
      fireEvent.click(button('Review changes'));
      fireEvent.click(within(review() as HTMLElement).getByRole('checkbox'));
      board.net = NET_ISSUE83;
      fireEvent.click(applyButton());
      await settle();
      await settle(10000);
      expect(netLine().textContent).toBe('Back');
      expect(region('VLAN 20')).toBeTruthy();
      expect(bar()).toBeNull();
    });
  });

  describe('On a trial the page did not see through (lost answer, or the wait gave up)', () => {
    const trialRuns = () =>
      act(() => {
        network.value = {
          ...NET_ISSUE83,
          trial: { ...(NET_ISSUE83.active as NetworkConfig), remaining_s: 250 },
        };
      });
    /** Issue 83 from one network, reviewed, ticked and applied. */
    async function applyIssue83() {
      await open();
      addBackboneVlan();
      fireEvent.click(button('Review changes'));
      fireEvent.click(within(review() as HTMLElement).getByRole('checkbox'));
      fireEvent.click(applyButton());
      await settle();
    }

    it('an answer lost with the login: still says that the board may have saved', async () => {
      onLostWrite(async () => true);
      board.put = () => 'down';
      await applyIssue83();
      expect(netLine().textContent).toContain('the board needs a login');
      expect(netLine().textContent).toContain('If the board saved the new settings');
    });

    it('no answer to the PUT: once the trial runs, no change is left and VLAN 20 shows its live state', async () => {
      board.put = () => 'down';
      await applyIssue83();
      expect(netLine().textContent).toContain('If the board saved the new settings');
      trialRuns();
      expect(bar()).toBeNull();
      expect(review()).toBeNull();
      expect(region('VLAN 20').textContent).toContain('Link up');
      expect(region('VLAN 20').textContent).not.toContain('Not in use yet');
    });

    it('the wait gave up: once the trial runs, no change is left and VLAN 20 shows its live state', async () => {
      board.diag = () => 'down';
      await applyIssue83();
      await settle(190000);
      expect(netLine().textContent).toContain('did not come back at this address');
      trialRuns();
      expect(bar()).toBeNull();
      expect(region('VLAN 20').textContent).toContain('Link up');
      expect(region('VLAN 20').textContent).not.toContain('Not in use yet');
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
        { error: 'invalid_config', detail: 'vlans[0].roles' },
        'Request failed (HTTP 400): vlans[0].roles',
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
          vlans: [
            {
              vlan: 0,
              ipv4: {
                dhcp: false,
                addr: '192.168.1.117',
                mask: '255.255.255.0',
                gw: '0.0.0.0',
                dns: '0.0.0.0',
              },
              roles: NETWORK.active?.vlans[0]?.roles ?? [],
            },
          ],
        },
      });
      expect(region('Untagged').textContent).toContain('no gateway or DNS server');
      expect(bar()).toBeNull();
    });

    it('errors stay visible when the editor is closed', async () => {
      await open();
      click('Untagged', 'Edit');
      choose('Untagged', 'IPv4', 'Static');
      type('Untagged', 'Address and prefix length', '10.0.0.2');
      click('Untagged', 'Done');
      expect(inCard('Untagged').queryByLabelText('Address and prefix length')).toBeNull();
      expect(region('Untagged').textContent).toContain('192.168.1.10/24');
    });

    it('error messages are not rebuilt while unchanged', async () => {
      await open();
      click('Untagged', 'Edit');
      choose('Untagged', 'IPv4', 'Static');
      type('Untagged', 'Address and prefix length', '10.0.0.2');
      const first = inCard('Untagged').getByRole('alert');
      act(() => {
        network.value = { ...NETWORK };
      });
      expect(inCard('Untagged').getByRole('alert')).toBe(first);
    });

    it('server text is rendered as text', async () => {
      await open({
        ...NETWORK,
        interfaces: [{ name: 'eth', vlan: 0, link: true, ipv4: '<b>x</b>', ipv6: [] }],
      });
      expect(region('Untagged').querySelector('b')).toBeNull();
      expect(region('Untagged').textContent).toContain('<b>x</b>');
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
