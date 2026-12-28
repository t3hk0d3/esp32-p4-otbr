import styles from './address.module.css';

/** The last two groups of an IPv6 address or an EUI64: mostly the part that tells devices apart. */
const END = /(?::[^:]*){2}$/;

/** An address that is cut in its middle where there is no room for all of it. */
export function Address({ text }: { text: string }) {
  const end = END.exec(text)?.[0];
  if (!end) return <span>{text}</span>;
  return (
    <span class={styles.address}>
      <span class={styles.start}>{text.slice(0, -end.length)}</span>
      <span data-end>{end}</span>
    </span>
  );
}
