import { act, cleanup, fireEvent, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RCP_MAX_BYTES, REBOOT_TEXT } from '../../../src/pages/firmware/logic';
import { operation } from '../../../src/state/operation';
import { u } from './fixtures';
import {
  board,
  card,
  FW_STATUS,
  fetchMock,
  line,
  open,
  posts,
  reload,
  settle,
  setup,
} from './harness';

beforeEach(() => {
  setup();
  board.updates = [u({ checked_age_s: 30 })];
});
afterEach(() => {
  act(() => cleanup());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const ota = () => card('Border Router');
const rcp = () => card('Radio Co-Processor');
const region = (n: string) => screen.getByRole('region', { name: n });
const pick = (w: ReturnType<typeof ota>, label: string, file: File) => {
  const input = w.getByLabelText(label) as HTMLInputElement;
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  fireEvent.change(input);
};
async function go(w: ReturnType<typeof ota>, name: string) {
  fireEvent.click(w.getByRole('button', { name }));
  await settle();
  const dialog = screen.queryByRole('dialog');
  if (dialog) {
    fireEvent.click(within(dialog).getAllByRole('button').at(-1) as HTMLElement);
    await settle();
  }
  return dialog;
}
const lastInit = () =>
  fetchMock.mock.calls
    .filter((c) => (c[1] as RequestInit)?.method === 'POST')
    .at(-1)?.[1] as RequestInit;

describe('InstallCard', () => {
  describe('On status', () => {
    it('fills both cards', async () => {
      await open();
      expect(region('Border Router').textContent).toContain('1.0');
      expect(region('Border Router').textContent).toContain('Slot 0');
      expect(region('Radio Co-Processor').textContent).toContain('2.1');
      expect(region('Radio Co-Processor').textContent).toContain('Yes');
    });

    it.each([
      [null, 'unknown (probe failed)'],
      ['', 'none (no valid RCP firmware)'],
    ])('the installed radio firmware %j reads %s', async (installed, text) => {
      await open({ ...FW_STATUS, rcp: { installed } });
      expect(region('Radio Co-Processor').textContent).toContain(text);
    });

    it('names the radio files of the status radio chip', async () => {
      await open({ ...FW_STATUS, radio_chip: 'esp32c5' });
      const t = region('Radio Co-Processor').textContent ?? '';
      expect(t).toContain('ESP32-C5');
      expect(t).toContain('c5_installer.bin');
      expect(t).toContain('c5_rcp.bin');
    });

    it('names the bundle file of the update state', async () => {
      await open();
      expect(region('Border Router').textContent).toContain(
        'ESP32-P4-WIFI6-POE-ETH_ESP32-P4-rev3.0.ota',
      );
    });
  });

  describe('On the radio in fault', () => {
    it('highlights the radio card with the hint', async () => {
      await open({ ...FW_STATUS, mode: 'RADIO_FAULT', fault_reason: 'no rcp firmware' });
      expect(region('Radio Co-Processor').querySelector('[data-highlight]')).not.toBeNull();
      expect(region('Radio Co-Processor').textContent).toContain('has no valid firmware');
    });

    it('shows the wrong radio chip hint without the highlight', async () => {
      await open({ ...FW_STATUS, mode: 'RADIO_FAULT', fault_reason: 'wrong radio chip' });
      expect(region('Radio Co-Processor').querySelector('[data-highlight]')).toBeNull();
      expect(region('Radio Co-Processor').textContent).toContain('Flash page');
    });
  });

  describe('On bad input', () => {
    it('no file, an empty file, an oversize file and a bad URL send nothing and take no lock', async () => {
      await open();
      await go(ota(), 'Install and reboot');
      expect(line('ota-message').textContent).toBe('Choose a file first.');
      pick(rcp(), 'Radio firmware file', new File([], 'c6_rcp.bin'));
      await go(rcp(), 'Install radio firmware');
      expect(line('rcp-message').textContent).toBe('The file is empty.');
      pick(
        rcp(),
        'Radio firmware file',
        new File([new Uint8Array(RCP_MAX_BYTES + 1)], 'c6_rcp.bin'),
      );
      await go(rcp(), 'Install radio firmware');
      expect(line('rcp-message').textContent).toContain('Too large');
      fireEvent.click(ota().getByRole('button', { name: 'From a URL' }));
      fireEvent.input(ota().getByLabelText('Download address (http or https)'), {
        target: { value: 'ftp://h/b' },
      });
      await go(ota(), 'Install and reboot');
      expect(line('ota-message').textContent).toContain('http');
      expect(posts()).toEqual([]);
      expect(operation.value).toBeNull();
    });
  });

  describe('On the bundle from a file', () => {
    it('POSTs the file as octet-stream, says so, waits and reloads once', async () => {
      let answer: (r: Response) => void = () => {};
      board.post = () => new Promise<Response>((r) => (answer = r));
      let probes = 0;
      board.diag = () => {
        probes += 1;
        return probes === 2 ? 'down' : { status: 200, body: { uptime_s: probes === 1 ? 101 : 3 } };
      };
      await open();
      const file = new File(['abc'], 'otbr.bundle');
      pick(ota(), 'Bundle file', file);
      const dialog = await go(ota(), 'Install and reboot');
      expect(dialog?.textContent).toContain(
        'Install otbr.bundle and reboot? The board now runs 1.0',
      );
      expect(posts()).toEqual(['POST /device/ota']);
      expect(lastInit().body).toBe(file);
      expect(lastInit().headers).toEqual({ 'Content-Type': 'application/octet-stream' });
      expect(line('ota-message').textContent).toBe('Uploading otbr.bundle (3 bytes)...');
      answer(new Response('{}', { status: 200 }));
      await settle();
      expect(line('ota-message').textContent).toBe(REBOOT_TEXT);
      await settle(10000);
      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('a lost connection during the upload says the board likely rejected it', async () => {
      board.post = () => 'down';
      await open();
      pick(ota(), 'Bundle file', new File(['abc'], 'otbr.bundle'));
      await go(ota(), 'Install and reboot');
      expect(line('ota-message').textContent).toBe(
        'The board closed the connection (likely rejected the upload: check size and busy state).',
      );
      expect(operation.value).toBeNull();
    });

    it.each([
      [409, { error: 'busy', detail: 'update running' }, 'The device is busy: update running'],
      [412, { error: 'no_jumper' }, 'Not possible without the maintenance jumper: no_jumper'],
      [413, { error: 'payload_too_large' }, 'Too large: payload_too_large'],
      [502, { error: 'transfer_failed', detail: 'x' }, 'Transfer failed: x'],
    ])('a %i shows errorMessage and releases the lock', async (code, body, text) => {
      board.post = () => ({ status: code, body });
      await open();
      pick(ota(), 'Bundle file', new File(['abc'], 'otbr.bundle'));
      await go(ota(), 'Install and reboot');
      expect(line('ota-message').textContent).toBe(text);
      expect(operation.value).toBeNull();
      expect(
        (ota().getByRole('button', { name: 'Install and reboot' }) as HTMLButtonElement).disabled,
      ).toBe(false);
    });
  });

  describe('On the bundle from a URL', () => {
    it('sends the trimmed URL as JSON', async () => {
      board.post = () => ({ status: 200, body: {} });
      await open();
      fireEvent.click(ota().getByRole('button', { name: 'From a URL' }));
      fireEvent.input(ota().getByLabelText('Download address (http or https)'), {
        target: { value: ' http://h/b.bin ' },
      });
      await go(ota(), 'Install and reboot');
      expect(posts()).toEqual(['POST /device/ota/url']);
      expect(JSON.parse(String(lastInit().body))).toEqual({ url: 'http://h/b.bin' });
    });
  });

  describe('On the radio firmware', () => {
    it('from a URL: an empty body and the encoded query; says what is installed', async () => {
      board.post = () => ({ status: 200, body: { installed: '2.2' } });
      await open();
      fireEvent.click(rcp().getByRole('button', { name: 'From a URL' }));
      fireEvent.input(rcp().getByLabelText('Download address (http or https)'), {
        target: { value: 'http://h/c6 rcp.bin' },
      });
      await go(rcp(), 'Install radio firmware');
      expect(posts()).toEqual([
        'POST /device/radio/firmware?from_url=http%3A%2F%2Fh%2Fc6%20rcp.bin',
      ]);
      expect(lastInit().body).toBeUndefined();
      expect(line('rcp-message').textContent).toBe('Radio firmware installed: 2.2.');
      expect(operation.value).toBeNull();
    });

    it('while one install runs, every install is disabled', async () => {
      board.post = () => new Promise<Response>(() => {});
      await open();
      pick(rcp(), 'Radio firmware file', new File(['x'], 'c6_rcp.bin'));
      await go(rcp(), 'Install radio firmware');
      expect(
        (ota().getByRole('button', { name: 'Install and reboot' }) as HTMLButtonElement).disabled,
      ).toBe(true);
      expect(
        (rcp().getByRole('button', { name: 'Install radio firmware' }) as HTMLButtonElement)
          .disabled,
      ).toBe(true);
      expect(posts()).toHaveLength(1);
    });
  });
});
