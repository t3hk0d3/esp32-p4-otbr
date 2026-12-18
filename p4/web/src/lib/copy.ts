export type CopyResult = 'clipboard' | 'selection' | 'failed';

/**
 * execCommand('copy') on a hidden field holding `text`, put into `host` (else the body). The field is gone afterwards
 * whatever happens, and keyboard focus goes back to the element that had it (the Copy button).
 */
function copyBySelection(text: string, doc: Document, host: Element | null): boolean {
  const parent = host ?? doc.body;
  if (typeof doc.execCommand !== 'function' || !parent) return false;
  const previous = doc.activeElement as HTMLElement | null;
  const area = doc.createElement('textarea');
  area.className = 'visually-hidden';
  area.value = text;
  area.setAttribute('readonly', '');
  area.tabIndex = -1;
  parent.appendChild(area);
  try {
    area.focus();
    area.select();
    return doc.execCommand('copy') === true;
  } catch {
    return false;
  } finally {
    area.remove();
    if (previous && previous !== doc.body && typeof previous.focus === 'function') previous.focus();
  }
}

/**
 * Puts `text` on the clipboard. The Clipboard API needs a secure context and the board serves plain http, so a refused
 * or missing clipboard falls back to execCommand('copy') on a selected hidden field. That field goes into `host` when
 * given: inside an open modal <dialog>, a field outside it cannot be selected. Never throws.
 */
export async function copyText(
  text: string,
  doc: Document,
  nav: Navigator,
  host?: Element | null,
): Promise<CopyResult> {
  const clip = nav.clipboard;
  if (clip && typeof clip.writeText === 'function') {
    try {
      await clip.writeText(text);
      return 'clipboard';
    } catch {
      // falls back to the selection
    }
  }
  return copyBySelection(text, doc, host ?? null) ? 'selection' : 'failed';
}

/** What a Copy button says after a copy: the person copies by hand when no way worked. */
export function copyMessage(result: CopyResult | null): string {
  if (result === null) return '';
  return result === 'failed' ? 'Select and copy' : 'Copied';
}
