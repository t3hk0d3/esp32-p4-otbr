import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CopyButton } from '../../../src/pages/topology/copy_button';

type ExecDoc = Document & { execCommand?: (cmd: string) => boolean };

let written: string[];

function clipboard(mode: 'ok' | 'refuses' | 'none') {
  const value =
    mode === 'none'
      ? undefined
      : {
          writeText: async (t: string) => {
            if (mode === 'refuses') throw new Error('not allowed');
            written.push(t);
          },
        };
  Object.defineProperty(navigator, 'clipboard', { value, configurable: true });
}

/** Stubs execCommand('copy'): it works, and records the parent of the field it copied from. */
function selectionCopy(): (Element | null)[] {
  const parents: (Element | null)[] = [];
  (document as ExecDoc).execCommand = () => {
    parents.push((document.activeElement as HTMLElement).parentElement);
    return true;
  };
  return parents;
}

async function click(button: HTMLElement) {
  fireEvent.click(button);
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

describe('CopyButton', () => {
  describe('On a click with a working clipboard', () => {
    it('writes the text, reads "Copied", and "Copy" again after 2000 ms', async () => {
      clipboard('ok');
      render(<CopyButton text="2001:db8:4a2:1::1" />);
      const button = screen.getByRole('button', { name: 'Copy' });
      await click(button);
      expect(written).toEqual(['2001:db8:4a2:1::1']);
      expect(button.textContent).toBe('Copied');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1999);
      });
      expect(button.textContent).toBe('Copied');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(button.textContent).toBe('Copy');
    });
  });

  describe('On a clipboard that refuses and no selection fallback', () => {
    it('reads "Select and copy"', async () => {
      clipboard('refuses');
      render(<CopyButton text="x" />);
      const button = screen.getByRole('button', { name: 'Copy' });
      await click(button);
      expect(button.textContent).toBe('Select and copy');
    });
  });

  describe('On a click inside a <dialog> with no clipboard', () => {
    it('the hidden field of the fallback goes into that dialog', async () => {
      clipboard('none');
      const parents = selectionCopy();
      render(
        <dialog open>
          <CopyButton text="x" />
        </dialog>,
      );
      await click(screen.getByRole('button', { name: 'Copy' }));
      expect(parents).toEqual([document.querySelector('dialog')]);
    });
  });

  describe('On a click outside any dialog with no clipboard', () => {
    it('the hidden field goes into the body', async () => {
      clipboard('none');
      const parents = selectionCopy();
      render(<CopyButton text="x" />);
      await click(screen.getByRole('button', { name: 'Copy' }));
      expect(parents).toEqual([document.body]);
    });
  });
});
