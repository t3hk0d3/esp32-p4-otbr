import { act, cleanup, fireEvent, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { USB_KIT } from './fixtures';
import { board, open, settle, setup, writes } from './harness';

beforeEach(setup);
afterEach(() => {
  act(() => cleanup());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const cardEl = () => screen.queryByRole('region', { name: 'USB port speed' });
const speed = (name: string) =>
  within(cardEl() as HTMLElement).getByRole('button', { name }) as HTMLButtonElement;
const restart = () =>
  within(cardEl() as HTMLElement).queryByRole('button', { name: 'Restart now' });
const line = () => screen.getByTestId('usb-message');

describe('UsbSpeedCard', () => {
  describe('On /device/usb 404 or an invalid body', () => {
    it('the card is hidden', async () => {
      await open();
      expect(cardEl()).toBeNull();
      act(() => cleanup());
      board.usb = { speed: 'warp' };
      await open();
      expect(cardEl()).toBeNull();
    });
  });

  describe('On a valid body', () => {
    it('shows the stored speed and the cost line; no restart or hub note', async () => {
      board.usb = USB_KIT;
      await open();
      expect(speed('Full-Speed').getAttribute('aria-pressed')).toBe('true');
      expect(speed('High-Speed').getAttribute('aria-pressed')).toBe('false');
      expect(cardEl()?.textContent).toContain('12 Mbit/s');
      expect(cardEl()?.textContent).toContain('Board default: Full-Speed');
      expect(restart()).toBeNull();
      expect(cardEl()?.textContent).not.toContain('behind a hub');
    });

    it('a stored speed that differs from the active one offers a restart', async () => {
      board.usb = { ...USB_KIT, active: 'high' };
      await open();
      expect(restart()).not.toBeNull();
    });
  });

  describe('On a hub behind High-Speed', () => {
    it('says radios behind a hub need Full-Speed', async () => {
      board.usb = { ...USB_KIT, speed: 'high', active: 'high', hub: true };
      await open();
      expect(
        within(cardEl() as HTMLElement).getByText(
          'Radios behind a hub need USB port speed Full-Speed',
        ),
      ).toBeTruthy();
      act(() => cleanup());
      board.usb = { ...USB_KIT, hub: true };
      await open();
      expect(cardEl()?.textContent).not.toContain('behind a hub');
    });
  });

  describe('On a speed click', () => {
    it('PUTs {speed} and offers a restart when the board asks for one', async () => {
      board.usb = { ...USB_KIT, speed: 'high', active: 'high' };
      board.write = () => ({ status: 200, body: { restart_required: true } });
      await open();
      board.usb = { ...USB_KIT, active: 'high' };
      fireEvent.click(speed('Full-Speed'));
      await settle();
      expect(writes()).toEqual([['PUT', '/device/usb', { speed: 'full' }]]);
      expect(line().textContent).toBe('Saved Full-Speed. It applies after a restart.');
      expect(restart()).not.toBeNull();
    });

    it('the active speed answering no restart offers none', async () => {
      board.usb = { ...USB_KIT, speed: 'high', active: 'full' };
      board.write = () => ({ status: 200, body: { restart_required: false } });
      await open();
      board.usb = USB_KIT;
      fireEvent.click(speed('Full-Speed'));
      await settle();
      expect(line().textContent).toBe('Saved Full-Speed. The port already runs at this speed.');
      expect(restart()).toBeNull();
    });

    it('a refusal shows the reason and no restart', async () => {
      board.usb = USB_KIT;
      board.write = () => ({
        status: 400,
        body: { error: 'invalid_request', detail: 'send exactly speed' },
      });
      await open();
      fireEvent.click(speed('High-Speed'));
      await settle();
      expect(line().textContent).toBe('Request failed (HTTP 400): send exactly speed');
      expect(restart()).toBeNull();
    });
  });

  describe('On Restart now confirmed and 200', () => {
    it('asks, posts the reboot and waits for the board', async () => {
      board.usb = { ...USB_KIT, active: 'high' };
      board.write = () => ({ status: 200, body: {} });
      board.diag = () => ({ status: 200, body: { uptime_s: 101 } }); // not back yet
      await open();
      fireEvent.click(restart() as HTMLElement);
      await settle();
      const ask = screen.getByRole('dialog', { name: 'Restart the board' });
      expect(ask.textContent).toContain(
        'Restart the board now? Thread devices lose the border router for about 20 s.',
      );
      fireEvent.click(within(ask).getByRole('button', { name: 'Restart now' }));
      await settle();
      expect(writes()).toEqual([['POST', '/device/reboot', null]]);
      expect(line().textContent).toBe('Restarting; this page updates when the board is back.');
      board.diag = () => ({ status: 200, body: { uptime_s: 3 } });
      await settle(2000);
      expect(line().textContent).toBe('Back');
    });
  });

  describe('On hostile text', () => {
    it('the card writes text only', async () => {
      board.usb = USB_KIT;
      await open();
      expect(cardEl()?.querySelector('img,script')).toBeNull();
    });
  });
});
