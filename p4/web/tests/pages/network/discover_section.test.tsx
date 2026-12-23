import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DiscoverSection } from '../../../src/pages/network/discover_section';
import { status } from '../../../src/state/board';
import { holdOperation } from '../../../src/state/operation';
import { gui, json, STATUS } from './fixtures';
import { board, bodies, calls, settle, setUp, tearDown } from './harness';

beforeEach(setUp);
afterEach(() => {
  act(() => cleanup());
  tearDown();
});

const KEY = '00112233445566778899aabbccddeeff';
const scan = () => screen.getByRole('button', { name: /^Scan/ }) as HTMLButtonElement;
const dialog = (name: string) => screen.queryByRole('dialog', { name });
const keyField = () =>
  screen.getByLabelText('Network key of that network (32 hex characters)') as HTMLInputElement;

async function scanned() {
  render(<DiscoverSection />);
  fireEvent.click(scan());
  await settle();
}

describe('DiscoverSection', () => {
  describe('On load', () => {
    it('asks to scan and sends nothing', () => {
      render(<DiscoverSection />);
      expect(screen.getByText('Click Scan to discover networks')).toBeTruthy();
      expect(calls('/available_network')).toHaveLength(0);
    });
  });

  describe('On Scan', () => {
    it('disables the button and says it scans, then shows the rows', async () => {
      let release: (r: Response) => void = () => {};
      board.routes['/available_network'] = () =>
        new Promise<Response>((resolve) => (release = resolve));
      render(<DiscoverSection />);
      fireEvent.click(scan());
      await settle();
      expect(scan().disabled).toBe(true);
      expect(scan().textContent).toBe('Scanning...');
      expect(screen.getByText('Scanning for Thread networks...')).toBeTruthy();
      release(
        json(gui([{ id: 0, nn: 'Other', ch: 20, pi: '0xbeef', ep: 'dead00beef00cafe', ri: -61 }])),
      );
      await settle();
      expect(scan().disabled).toBe(false);
      expect(screen.getByText('Found 1 network(s)')).toBeTruthy();
      const row = screen.getAllByRole('row')[1] as HTMLElement;
      expect(row.textContent).toContain('Other');
      expect(row.textContent).toContain('0xbeef');
      expect(row.textContent).toContain('-61 dBm');
      expect(within(row).getByRole('button', { name: 'Join Other' })).toBeTruthy();
    });

    it('says when none was found', async () => {
      board.routes['/available_network'] = () => json(gui([]));
      await scanned();
      expect(screen.getByText('No networks found')).toBeTruthy();
    });

    it('says the scan failed', async () => {
      board.routes['/available_network'] = () =>
        json({ error: 1, result: null, message: 'Networks: Failure' });
      await scanned();
      expect(screen.getByText('Scan failed: Networks: Failure')).toBeTruthy();
      expect(screen.getByText('Scan failed')).toBeTruthy();
    });
  });

  describe('On Join in a row', () => {
    it('opens the key dialog for that network, with an empty key field', async () => {
      await scanned();
      fireEvent.click(screen.getByRole('button', { name: 'Join Other' }));
      const d = dialog('Join Thread Network') as HTMLElement;
      expect(d.textContent).toContain('Other');
      expect(keyField().value).toBe('');
      expect(keyField().type).toBe('password');
    });

    it('the key field is empty again for the next network', async () => {
      await scanned();
      fireEvent.click(screen.getByRole('button', { name: 'Join Other' }));
      fireEvent.input(keyField(), { target: { value: KEY } });
      fireEvent.click(
        within(dialog('Join Thread Network') as HTMLElement).getByRole('button', {
          name: 'Cancel',
        }),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Join Third' }));
      expect(keyField().value).toBe('');
    });
  });

  describe('On a bad key', () => {
    it('shows the problem in the dialog and sends nothing', async () => {
      await scanned();
      fireEvent.click(screen.getByRole('button', { name: 'Join Other' }));
      fireEvent.input(keyField(), { target: { value: '0011' } });
      fireEvent.click(
        within(dialog('Join Thread Network') as HTMLElement).getByRole('button', { name: 'Join' }),
      );
      expect(screen.getByRole('alert').textContent).toBe('The network key has 32 hex characters.');
      expect(dialog('Join Thread Network')).not.toBeNull();
      expect(calls('/join_network', 'POST')).toHaveLength(0);
    });
  });

  describe('On a valid key', () => {
    it("asks the replace question with the current network's name; Cancel sends nothing", async () => {
      await scanned();
      fireEvent.click(screen.getByRole('button', { name: 'Join Other' }));
      fireEvent.input(keyField(), { target: { value: KEY } });
      fireEvent.click(
        within(dialog('Join Thread Network') as HTMLElement).getByRole('button', { name: 'Join' }),
      );
      const ask = dialog('Replace the network?') as HTMLElement;
      expect(ask.textContent).toContain(
        'This board is on the network MyHome (channel 15). It is replaced, and every device on it has to be joined again. Join Other on channel 20?',
      );
      fireEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
      expect(calls('/join_network', 'POST')).toHaveLength(0);
    });

    it('confirming sends the join, shows the progress and the result', async () => {
      await scanned();
      board.role = 'detached';
      fireEvent.click(screen.getByRole('button', { name: 'Join Other' }));
      fireEvent.input(keyField(), { target: { value: KEY } });
      fireEvent.click(
        within(dialog('Join Thread Network') as HTMLElement).getByRole('button', { name: 'Join' }),
      );
      fireEvent.click(
        within(dialog('Replace the network?') as HTMLElement).getByRole('button', { name: 'Join' }),
      );
      await settle();
      expect(bodies('/join_network', 'POST')).toEqual([
        { index: 0, credentialType: 'networkKeyType', networkKey: KEY, pskd: '' },
      ]);
      expect(screen.getByText('Request accepted — attaching to network...')).toBeTruthy();
      expect(scan().disabled).toBe(true);
      board.role = 'child';
      act(() => {
        status.value = { ...STATUS, thread: { ...STATUS.thread, network_name: 'Other' } as never };
      });
      await settle(2000);
      expect(screen.getByText('Joined Other as child.')).toBeTruthy();
      expect(screen.getByText('Click Scan to discover networks')).toBeTruthy();
    });
  });

  describe('On a hostile network name from a beacon', () => {
    it('renders it as text in the table, the dialog and the question', async () => {
      board.routes['/available_network'] = () =>
        json(
          gui([{ id: 0, nn: '<img src=x onerror=1>', ch: 20, pi: '0xbeef', ep: 'aa', ri: -61 }]),
        );
      const { container } = render(<DiscoverSection />);
      fireEvent.click(scan());
      await settle();
      expect(container.querySelector('img')).toBeNull();
      expect(screen.getByText('<img src=x onerror=1>')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Join <img src=x onerror=1>' }));
      fireEvent.input(keyField(), { target: { value: KEY } });
      fireEvent.click(
        within(dialog('Join Thread Network') as HTMLElement).getByRole('button', { name: 'Join' }),
      );
      expect(document.querySelector('img')).toBeNull();
      expect((dialog('Replace the network?') as HTMLElement).textContent).toContain(
        'Join <img src=x onerror=1> on channel 20?',
      );
    });
  });

  describe('On another operation running', () => {
    it('Scan and the row buttons are disabled', async () => {
      await scanned();
      act(() => {
        holdOperation('Firmware install');
      });
      expect(scan().disabled).toBe(true);
      expect(
        (screen.getByRole('button', { name: 'Join Other' }) as HTMLButtonElement).disabled,
      ).toBe(true);
    });
  });

  describe('On leaving the page during an attach wait and coming back', () => {
    it('the progress line is still shown and the controls stay disabled', async () => {
      await scanned();
      board.role = 'detached';
      fireEvent.click(screen.getByRole('button', { name: 'Join Other' }));
      fireEvent.input(keyField(), { target: { value: KEY } });
      fireEvent.click(
        within(dialog('Join Thread Network') as HTMLElement).getByRole('button', { name: 'Join' }),
      );
      fireEvent.click(
        within(dialog('Replace the network?') as HTMLElement).getByRole('button', { name: 'Join' }),
      );
      await settle(2000);
      act(() => cleanup());
      await settle(2000);
      render(<DiscoverSection />);
      expect(screen.getByText('Attaching to network... (detached)')).toBeTruthy();
      expect(scan().disabled).toBe(true);
      await settle(60000);
    });
  });
});
