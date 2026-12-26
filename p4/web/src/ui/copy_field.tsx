import { useEffect, useRef, useState } from 'preact/hooks';
import { type CopyResult, copyMessage, copyText } from '../lib/copy';
import { Button } from './button';
import styles from './copy_field.module.css';

/** How long the copy result stays next to the button. */
const COPY_RESET_MS = 2000;

/**
 * A value to copy, such as a URL to enter in Home Assistant: its label, the value and a Copy button. Inside a <dialog>
 * the fallback's hidden field goes into that dialog: a field outside an open modal dialog cannot be selected.
 */
export function CopyField({ value, label }: { value: string; label: string }) {
  const [result, setResult] = useState<CopyResult | null>(null);
  const valueRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (result === null) return;
    const timer = setTimeout(() => setResult(null), COPY_RESET_MS);
    return () => clearTimeout(timer);
  }, [result]);

  const onCopy = async () => {
    const r = await copyText(value, document, navigator, valueRef.current?.closest('dialog'));
    // No way to copy worked: the value is selected, so Ctrl+C or the long-press menu copies it.
    if (r === 'failed' && valueRef.current)
      window.getSelection()?.selectAllChildren(valueRef.current);
    setResult(r);
  };

  return (
    <div class={styles.field}>
      <span class={styles.label}>{label}</span>
      <code ref={valueRef} class={styles.value}>
        {value}
      </code>
      <span class={styles.result} role="status">
        {copyMessage(result)}
      </span>
      <Button onClick={onCopy}>Copy</Button>
    </div>
  );
}
