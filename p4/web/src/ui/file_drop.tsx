import { useEffect, useId, useState } from 'preact/hooks';
import { bytesText } from '../lib/format';
import styles from './file_drop.module.css';

type FileDropProps = {
  label: string;
  accept?: string;
  maxBytes: number;
  file: File | null;
  onFile: (file: File) => void;
  disabled: boolean;
};

/**
 * A drop zone with a file input inside. A file dropped beside the zone does not make the browser open it. The size
 * check is the page's: this only says the limit.
 */
export function FileDrop({ label, accept, maxBytes, file, onFile, disabled }: FileDropProps) {
  const id = useId();
  const [over, setOver] = useState(false);

  useEffect(() => {
    const stop = (e: Event) => e.preventDefault();
    window.addEventListener('dragover', stop);
    window.addEventListener('drop', stop);
    return () => {
      window.removeEventListener('dragover', stop);
      window.removeEventListener('drop', stop);
    };
  }, []);

  const take = (files: FileList | File[] | null | undefined) => {
    const f = files?.[0];
    if (f && !disabled) onFile(f);
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a drop target for the mouse; the file input inside is the keyboard path
    <div
      class={styles.zone}
      data-drop
      data-over={over ? true : undefined}
      data-disabled={disabled ? true : undefined}
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        take(e.dataTransfer?.files);
      }}
    >
      <label class={styles.label} for={id}>
        {label}
      </label>
      <input
        id={id}
        class={styles.input}
        type="file"
        accept={accept}
        disabled={disabled}
        onChange={(e) => take((e.currentTarget as HTMLInputElement).files)}
      />
      <span class={styles.hint}>
        {file ? file.name : `Drop a file here. Up to ${bytesText(maxBytes)}.`}
      </span>
    </div>
  );
}
