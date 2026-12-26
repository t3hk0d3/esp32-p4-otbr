import { useEffect, useState } from 'preact/hooks';
import styles from './shell.module.css';

/** A board that answers at once never shows the text. */
const SHOW_AFTER_MS = 500;

/** In place of the page until the board's first answer. The live region is there before its text, so it is announced. */
export function Connecting() {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), SHOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <p class={styles.connecting} role="status">
      {late ? 'Connecting to the board…' : ''}
    </p>
  );
}
