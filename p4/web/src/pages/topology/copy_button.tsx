import { useEffect, useState } from 'preact/hooks';
import { type CopyResult, copyMessage, copyText } from '../../lib/copy';
import { Button } from '../../ui/button';

/** How long the button shows the copy result. */
const COPY_RESET_MS = 2000;

/**
 * A small `Copy` button for an address. It reads `Copied` or `Select and copy` for 2 s. Inside a <dialog> the
 * fallback's hidden field goes into that dialog: a field outside an open modal dialog cannot be selected.
 */
export function CopyButton({ text }: { text: string }) {
  const [result, setResult] = useState<CopyResult | null>(null);

  useEffect(() => {
    if (result === null) return;
    const timer = setTimeout(() => setResult(null), COPY_RESET_MS);
    return () => clearTimeout(timer);
  }, [result]);

  const onCopy = async (e: MouseEvent) => {
    const host = (e.currentTarget as HTMLElement).closest('dialog');
    setResult(await copyText(text, document, navigator, host));
  };

  return <Button onClick={onCopy}>{result === null ? 'Copy' : copyMessage(result)}</Button>;
}
