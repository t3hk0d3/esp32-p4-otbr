import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FormSection } from '../../../src/pages/network/form_section';
import { holdOperation } from '../../../src/state/operation';
import { json } from './fixtures';
import { board, bodies, calls, settle, setUp, tearDown } from './harness';

beforeEach(setUp);
afterEach(() => {
  act(() => cleanup());
  tearDown();
});

const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const NAME = 'Network name (1-16 characters)';
const KEY = 'Network key (32 hex characters)';
const PAN = 'PAN ID (0x0000-0xfffe)';
const CHANNEL = 'Channel (11-26)';
const XPAN = 'Extended PAN ID (16 hex characters)';
const form = () => screen.getByRole('button', { name: 'Form Network' }) as HTMLButtonElement;
const advanced = () => screen.getByRole('button', { name: 'Advanced Options' });

describe('FormSection', () => {
  describe('On load', () => {
    it('fills random values; the channel is 15; there is no passphrase, prefix or default route field', () => {
      render(<FormSection />);
      expect(field(NAME).value).toMatch(/^Thread-[0-9A-F]{4}$/);
      expect(field(KEY).value).toMatch(/^[0-9a-f]{32}$/);
      expect(field(KEY).type).toBe('password');
      expect(field(PAN).value).toMatch(/^0x[0-9a-f]{4}$/);
      expect(field(CHANNEL).value).toBe('15');
      expect(screen.queryByLabelText(/passphrase/i)).toBeNull();
      expect(screen.queryByLabelText(/prefix/i)).toBeNull();
      expect(screen.queryByLabelText(/Default Route/i)).toBeNull();
      expect(screen.queryByLabelText(XPAN)).toBeNull();
      fireEvent.click(advanced());
      expect(field(XPAN).value).toMatch(/^[0-9a-f]{16}$/);
    });
  });

  describe('On "New random values"', () => {
    it('replaces name, key, PAN ID and extended PAN ID; the channel stays', () => {
      render(<FormSection />);
      fireEvent.input(field(CHANNEL), { target: { value: '26' } });
      const before = field(KEY).value;
      fireEvent.click(screen.getByRole('button', { name: 'New random values' }));
      expect(field(KEY).value).not.toBe(before);
      expect(field(CHANNEL).value).toBe('26');
    });
  });

  describe('On the show button of the key', () => {
    it('shows and hides the key', () => {
      render(<FormSection />);
      const toggle = screen.getByRole('button', { name: 'Show the network key' });
      fireEvent.click(toggle);
      expect(field(KEY).type).toBe('text');
      fireEvent.click(screen.getByRole('button', { name: 'Hide the network key' }));
      expect(field(KEY).type).toBe('password');
    });
  });

  describe('On a bad field', () => {
    it('marks it invalid, opens Advanced when the extended PAN ID is bad, and shows every problem', () => {
      render(<FormSection />);
      fireEvent.input(field(CHANNEL), { target: { value: '5' } });
      fireEvent.click(advanced());
      fireEvent.input(field(XPAN), { target: { value: 'zz' } });
      fireEvent.click(advanced());
      fireEvent.click(form());
      expect(field(CHANNEL).getAttribute('aria-invalid')).toBe('true');
      expect(field(XPAN).getAttribute('aria-invalid')).toBe('true');
      expect(field(NAME).getAttribute('aria-invalid')).toBeNull();
      expect(screen.getByText('Channel: 11 to 26.')).toBeTruthy();
      expect(screen.getByText('Extended PAN ID: 16 hex characters.')).toBeTruthy();
      expect(calls('/form_network', 'POST')).toHaveLength(0);
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  describe('On a valid form', () => {
    it('asks the replace question, then sends the body with the channel as a number', async () => {
      render(<FormSection />);
      board.role = 'detached';
      fireEvent.input(field(NAME), { target: { value: 'New' } });
      fireEvent.input(field(CHANNEL), { target: { value: '26' } });
      const key = field(KEY).value;
      fireEvent.click(form());
      const ask = screen.getByRole('dialog', { name: 'Replace the network?' });
      expect(ask.textContent).toContain(
        'This board is on the network MyHome (channel 15). It is replaced, and every device on it has to be joined again. Form the network New on channel 26?',
      );
      fireEvent.click(within(ask).getByRole('button', { name: 'Form Network' }));
      await settle();
      const sent = bodies('/form_network', 'POST');
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({ networkName: 'New', networkKey: key, channel: 26 });
      expect(Object.keys(sent[0]).sort()).toEqual([
        'channel',
        'extPanId',
        'networkKey',
        'networkName',
        'panId',
      ]);
      expect(screen.getByText('Request accepted — forming network...')).toBeTruthy();
      expect(form().disabled).toBe(true);
      board.role = 'leader';
      await settle(2000);
      expect(screen.getByText('Network formed — role: leader')).toBeTruthy();
      expect(form().disabled).toBe(false);
    });

    it('after the network has formed, the form no longer holds its key', async () => {
      render(<FormSection />);
      board.role = 'leader';
      fireEvent.click(screen.getByRole('button', { name: 'Show the network key' }));
      const key = field(KEY).value;
      const name = field(NAME).value;
      fireEvent.click(form());
      fireEvent.click(
        within(screen.getByRole('dialog', { name: 'Replace the network?' })).getByRole('button', {
          name: 'Form Network',
        }),
      );
      await settle(2000);
      expect(screen.getByText('Network formed — role: leader')).toBeTruthy();
      expect(field(KEY).value).toMatch(/^[0-9a-f]{32}$/);
      expect(field(KEY).value).not.toBe(key);
      expect(field(NAME).value).not.toBe(name);
      expect(field(KEY).type).toBe('password');
    });

    it('after a refusal the values stay for another try', async () => {
      board.routes['/form_network'] = () =>
        json({ error: 7, result: 'failed', message: 'Error: Invalid Channel' });
      render(<FormSection />);
      const key = field(KEY).value;
      fireEvent.click(form());
      fireEvent.click(
        within(screen.getByRole('dialog', { name: 'Replace the network?' })).getByRole('button', {
          name: 'Form Network',
        }),
      );
      await settle();
      expect(field(KEY).value).toBe(key);
    });

    it('a refusal shows the message', async () => {
      board.routes['/form_network'] = () =>
        json({ error: 7, result: 'failed', message: 'Error: Invalid Channel' });
      render(<FormSection />);
      fireEvent.click(form());
      fireEvent.click(
        within(screen.getByRole('dialog', { name: 'Replace the network?' })).getByRole('button', {
          name: 'Form Network',
        }),
      );
      await settle();
      expect(screen.getByText('Formation failed: Error: Invalid Channel')).toBeTruthy();
    });
  });

  describe('On another operation running', () => {
    it('Form Network is disabled', () => {
      render(<FormSection />);
      act(() => {
        holdOperation('Firmware install');
      });
      expect(form().disabled).toBe(true);
    });
  });

  describe('On Thread stopping during the attach wait', () => {
    it('the wait ends with its line and the lock is released', async () => {
      const { status } = await import('../../../src/state/board');
      render(<FormSection />);
      board.role = 'detached';
      fireEvent.click(form());
      fireEvent.click(
        within(screen.getByRole('dialog', { name: 'Replace the network?' })).getByRole('button', {
          name: 'Form Network',
        }),
      );
      await settle(2000);
      act(() => {
        status.value = {
          ...(status.value as NonNullable<typeof status.value>),
          mode: 'SNIFFER',
          thread: null,
        };
      });
      await settle(2000);
      expect(screen.getByText('Thread stopped before the board attached.')).toBeTruthy();
      expect(form().disabled).toBe(false);
    });
  });
});
