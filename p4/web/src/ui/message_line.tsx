import styles from './message_line.module.css';

/** An action's result line: always in the page (empty when there is nothing to say), announced politely. */
export function MessageLine({ text, tone }: { text: string; tone: 'plain' | 'error' }) {
  return (
    <p class={`${styles.line} ${styles[tone]}`} role="status" aria-live="polite" data-tone={tone}>
      {text}
    </p>
  );
}
