import { useEffect, useState } from 'preact/hooks';
import { type CopyResult, copyMessage, copyText } from '../../lib/copy';
import styles from './copy_address.module.css';

/** How long the result of a copy shows beside the address. */
const COPY_RESET_MS = 2000;

/**
 * An address that copies itself on a click (tooltip `Click to copy`). `Copied` or `Select and copy` shows beside it
 * for 2 s. Inside a <dialog> the fallback's hidden field goes into that dialog: a field outside an open modal dialog
 * cannot be selected.
 */
export function CopyAddress({ text }: { text: string }) {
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

  return (
    <>
      <button type="button" class={styles.address} title="Click to copy" onClick={onCopy}>
        {text}
      </button>
      {result !== null && (
        <span role="status" class={styles.result}>
          {copyMessage(result)}
        </span>
      )}
    </>
  );
}
