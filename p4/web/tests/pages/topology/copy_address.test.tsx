import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CopyAddress } from '../../../src/pages/topology/copy_address';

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

const ADDR = '2001:db8:4a2:1::1';
const link = () => screen.getByRole('button', { name: ADDR });
const status = () => screen.queryByRole('status')?.textContent ?? null;

describe('CopyAddress', () => {
  describe('On an address', () => {
    it('is a button that reads the address, with the tooltip "Click to copy" and no status', () => {
      render(<CopyAddress text={ADDR} />);
      expect(link().textContent).toBe(ADDR);
      expect(link().getAttribute('title')).toBe('Click to copy');
      expect(status()).toBeNull();
      expect(screen.queryByRole('button', { name: 'Copy' })).toBeNull();
    });
  });

  describe('On a click with a working clipboard', () => {
    it('writes the address, says "Copied" beside it for 2000 ms, and still reads the address', async () => {
      clipboard('ok');
      render(<CopyAddress text={ADDR} />);
      await click(link());
      expect(written).toEqual([ADDR]);
      expect([link().textContent, status()]).toEqual([ADDR, 'Copied']);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1999);
      });
      expect(status()).toBe('Copied');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect([link().textContent, status()]).toEqual([ADDR, null]);
    });
  });

  describe('On a clipboard that refuses and no selection fallback', () => {
    it('says "Select and copy"', async () => {
      clipboard('refuses');
      render(<CopyAddress text={ADDR} />);
      await click(link());
      expect(status()).toBe('Select and copy');
    });
  });

  describe('On a click inside a <dialog> with no clipboard', () => {
    it('the hidden field of the fallback goes into that dialog', async () => {
      clipboard('none');
      const parents = selectionCopy();
      render(
        <dialog open>
          <CopyAddress text={ADDR} />
        </dialog>,
      );
      await click(link());
      expect(parents).toEqual([document.querySelector('dialog')]);
    });
  });

  describe('On a click outside any dialog with no clipboard', () => {
    it('the hidden field goes into the body', async () => {
      clipboard('none');
      const parents = selectionCopy();
      render(<CopyAddress text={ADDR} />);
      await click(link());
      expect(parents).toEqual([document.body]);
    });
  });
});
