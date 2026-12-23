import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyMessage, copyText } from '../../src/lib/copy';

type ExecDoc = Document & { execCommand: (cmd: string) => boolean };

/** A navigator with or without a clipboard whose writeText resolves or rejects. */
function nav(clipboard: 'ok' | 'fails' | 'none'): Navigator & { written: string[] } {
  const written: string[] = [];
  if (clipboard === 'none') return { written } as unknown as Navigator & { written: string[] };
  const writeText = vi.fn(async (text: string) => {
    if (clipboard === 'fails') throw new Error('not allowed');
    written.push(text);
  });
  return { clipboard: { writeText }, written } as unknown as Navigator & { written: string[] };
}

/** Stubs document.execCommand; records what was selected when 'copy' ran. */
function execCommand(result: boolean | 'throws') {
  const seen: { cmd: string; selected: string | null }[] = [];
  const doc = document as ExecDoc;
  doc.execCommand = (cmd: string) => {
    const field = document.activeElement as HTMLTextAreaElement | null;
    seen.push({ cmd, selected: field?.value ?? null });
    if (result === 'throws') throw new Error('not supported');
    return result;
  };
  return seen;
}

const leftovers = () => document.body.querySelectorAll('textarea').length;

afterEach(() => {
  delete (document as Partial<ExecDoc>).execCommand;
  document.body.innerHTML = '';
});

describe('copy', () => {
  describe('copyText', () => {
    describe('on navigator.clipboard available', () => {
      it("writes through it and returns 'clipboard'", async () => {
        const n = nav('ok');
        const seen = execCommand(true);
        expect(await copyText('ws://board.lan/zigbee', document, n)).toBe('clipboard');
        expect(n.written).toEqual(['ws://board.lan/zigbee']);
        expect(seen).toEqual([]);
      });
    });

    describe("on no clipboard (plain http) and execCommand('copy') succeeding", () => {
      it("copies via a selected hidden field and returns 'selection'", async () => {
        const seen = execCommand(true);
        expect(await copyText('http://192.168.1.117', document, nav('none'))).toBe('selection');
        expect(seen).toEqual([{ cmd: 'copy', selected: 'http://192.168.1.117' }]);
        expect(leftovers()).toBe(0);
      });

      it('gives keyboard focus back to the element that had it', async () => {
        execCommand(true);
        const button = document.createElement('button');
        document.body.appendChild(button);
        button.focus();
        await copyText('x', document, nav('none'));
        expect(document.activeElement).toBe(button);
      });

      it('never hides the focused field from assistive technology (no aria-hidden)', async () => {
        const hidden: (string | null)[] = [];
        (document as ExecDoc).execCommand = () => {
          hidden.push((document.activeElement as HTMLElement).getAttribute('aria-hidden'));
          return true;
        };
        await copyText('x', document, nav('none'));
        expect(hidden).toEqual([null]);
      });

      it('falls back to the selection when the clipboard refuses', async () => {
        const seen = execCommand(true);
        expect(await copyText('x', document, nav('fails'))).toBe('selection');
        expect(seen.map((s) => s.cmd)).toEqual(['copy']);
      });
    });

    describe('On no clipboard and a host element', () => {
      it('puts the hidden field into the host, selects it, and removes it afterwards', async () => {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const parents: (Element | null)[] = [];
        const seen = execCommand(true);
        const exec = (document as ExecDoc).execCommand;
        (document as ExecDoc).execCommand = (cmd: string) => {
          parents.push((document.activeElement as HTMLElement).parentElement);
          return exec(cmd);
        };
        expect(await copyText('fd7a::1', document, nav('none'), host)).toBe('selection');
        expect(parents).toEqual([host]);
        expect(seen).toEqual([{ cmd: 'copy', selected: 'fd7a::1' }]);
        expect(leftovers()).toBe(0);
      });
    });

    describe('On no clipboard and no host', () => {
      it('puts the hidden field into the body, selects it, and removes it afterwards (unchanged)', async () => {
        const parents: (Element | null)[] = [];
        const seen = execCommand(true);
        const exec = (document as ExecDoc).execCommand;
        (document as ExecDoc).execCommand = (cmd: string) => {
          parents.push((document.activeElement as HTMLElement).parentElement);
          return exec(cmd);
        };
        expect(await copyText('fd7a::1', document, nav('none'), null)).toBe('selection');
        expect(parents).toEqual([document.body]);
        expect(seen).toEqual([{ cmd: 'copy', selected: 'fd7a::1' }]);
        expect(leftovers()).toBe(0);
      });
    });

    describe('on both failing', () => {
      it("returns 'failed' and leaves no hidden field behind", async () => {
        execCommand(false);
        expect(await copyText('x', document, nav('fails'))).toBe('failed');
        expect(leftovers()).toBe(0);
      });

      it("returns 'failed' when execCommand throws, and leaves no hidden field behind", async () => {
        execCommand('throws');
        expect(await copyText('x', document, nav('none'))).toBe('failed');
        expect(leftovers()).toBe(0);
      });

      it('gives keyboard focus back after a failed copy too', async () => {
        execCommand('throws');
        const button = document.createElement('button');
        document.body.appendChild(button);
        button.focus();
        await copyText('x', document, nav('none'));
        expect(document.activeElement).toBe(button);
      });

      it("returns 'failed' without execCommand at all", async () => {
        expect(await copyText('x', document, nav('none'))).toBe('failed');
        expect(leftovers()).toBe(0);
      });
    });
  });

  describe('copyMessage', () => {
    describe('on a copy through the clipboard or the selection', () => {
      it('says "Copied"', () => {
        expect(copyMessage('clipboard')).toBe('Copied');
        expect(copyMessage('selection')).toBe('Copied');
      });
    });

    describe('on a failed copy', () => {
      it('asks the person to select and copy', () => {
        expect(copyMessage('failed')).toBe('Select and copy');
      });
    });

    describe('on no copy yet', () => {
      it('says nothing', () => {
        expect(copyMessage(null)).toBe('');
      });
    });
  });
});
