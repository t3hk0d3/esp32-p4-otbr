import { signal } from '@preact/signals';
import { Button } from '../../ui/button';
import { Modal } from '../../ui/modal';
import { setFilter } from './capture_decode';
import styles from './filter_help.module.css';
import { FILTER_EXAMPLES } from './filters';

const MANUAL =
  'https://www.wireshark.org/docs/wsug_html_chunked/ChWorkBuildDisplayFilterSection.html';

const open = signal(false);
const close = () => {
  open.value = false;
};

/** Shows over the frames what can be typed as a filter. */
export function openFilterHelp(): void {
  open.value = true;
}

/** What the filter field takes, with examples to use. */
export function FilterHelp() {
  return (
    <Modal
      open={open.value}
      title="Filter help"
      onClose={close}
      footer={<Button onClick={close}>Close</Button>}
    >
      <p class={styles.text}>
        Type a protocol, or compare a field with a value. Join them with "and", "or" and "not". The
        quick filters below the field apply as well.
      </p>
      <h3 class={styles.title}>Press an example to use it</h3>
      <ul class={styles.examples}>
        {FILTER_EXAMPLES.map(({ expression, meaning }) => (
          <li key={expression}>
            <button
              type="button"
              class={styles.example}
              onClick={() => {
                setFilter(expression);
                close();
              }}
            >
              <code>{expression}</code> <span class={styles.meaning}>{meaning}</span>
            </button>
          </li>
        ))}
      </ul>
      <p class={styles.text}>
        These are Wireshark's display filters.{' '}
        <a href={MANUAL} target="_blank" rel="noopener noreferrer">
          Read its manual
        </a>{' '}
        for all of them.
      </p>
    </Modal>
  );
}
