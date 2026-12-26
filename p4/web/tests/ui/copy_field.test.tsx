import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CopyField } from '../../src/ui/copy_field';

type ExecDoc = Document & { execCommand?: (cmd: string) => boolean };

let written: string[];

function clipboard(mode: 'ok' | 'none') {
  const value =
    mode === 'ok'
      ? {
          writeText: async (t: string) => {
            written.push(t);
          },
        }
      : undefined;
  Object.defineProperty(navigator, 'clipboard', { value, configurable: true });
}

async function copy() {
  fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  written = [];
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Reflect.deleteProperty(document, 'execCommand');
  Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
});

describe('CopyField', () => {
  describe('on render', () => {
    it('shows the label, the value and a Copy button', () => {
      render(<CopyField label="URL to enter" value="http://192.168.1.117" />);
      expect(screen.getByText('URL to enter')).toBeTruthy();
      expect(screen.getByText('http://192.168.1.117')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Copy' })).toBeTruthy();
    });
  });

  describe('on Copy with the clipboard working', () => {
    it('puts the value on the clipboard and says "Copied", then clears it after 2 s', async () => {
      clipboard('ok');
      render(<CopyField label="URL for ZHA" value="ws://board.lan/zigbee" />);
      await copy();
      expect(written).toEqual(['ws://board.lan/zigbee']);
      expect(screen.getByRole('status').textContent).toBe('Copied');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      expect(screen.getByRole('status').textContent).toBe('');
    });
  });

  describe('on Copy over plain http (selection copy)', () => {
    it('says "Copied"', async () => {
      clipboard('none');
      (document as ExecDoc).execCommand = () => true;
      render(<CopyField label="URL" value="x" />);
      await copy();
      expect(screen.getByRole('status').textContent).toBe('Copied');
    });

    it('keeps keyboard focus on the Copy button', async () => {
      clipboard('none');
      (document as ExecDoc).execCommand = () => true;
      render(<CopyField label="URL" value="x" />);
      const button = screen.getByRole('button', { name: 'Copy' });
      button.focus();
      await copy();
      expect(document.activeElement).toBe(button);
    });
  });

  describe('on Copy over plain http inside a dialog', () => {
    it('selects from a field inside that dialog: one outside it cannot be selected', async () => {
      clipboard('none');
      let host: Element | null | undefined;
      (document as ExecDoc).execCommand = () => {
        host = document.querySelector('textarea')?.parentElement;
        return true;
      };
      render(
        <dialog open>
          <CopyField label="URL" value="x" />
        </dialog>,
      );
      await copy();
      expect(host?.tagName).toBe('DIALOG');
    });
  });

  describe('on no way to copy', () => {
    it('says "Select and copy" and selects the value for the person to copy', async () => {
      clipboard('none');
      (document as ExecDoc).execCommand = () => false;
      render(<CopyField label="URL" value="http://192.168.1.117" />);
      await copy();
      expect(screen.getByRole('status').textContent).toBe('Select and copy');
      expect(window.getSelection()?.toString()).toBe('http://192.168.1.117');
    });
  });
});
