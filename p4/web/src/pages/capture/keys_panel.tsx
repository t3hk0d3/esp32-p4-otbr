import type { ComponentChildren } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { PHONE_QUERY, useMedia } from '../../lib/media';
import { Button } from '../../ui/button';
import { Chip } from '../../ui/chip';
import { Panel } from '../../ui/panel';
import { type BoardNetwork, captureSession, removeNetworkKey } from './capture_session';
import { KeyDialog } from './key_dialog';
import type { KeyKind, NetworkKey } from './keys';
import styles from './keys_panel.module.css';

const KIND_TEXT: Record<KeyKind, { list: string; add: string }> = {
  thread: { list: 'Thread network keys', add: 'Add Thread key' },
  zigbee: { list: 'Zigbee network keys', add: 'Add Zigbee key' },
};
const LAST_DIGITS = 4;

function BoardRow({ network }: { network: BoardNetwork }) {
  if (network.state === 'known')
    return (
      <li class={styles.row}>
        <span class={styles.what}>
          <bdi class={styles.name}>{network.name}</bdi>
          <span class={styles.muted}>, read from this board</span>
        </span>
        <Chip tone="plain">Always used</Chip>
      </li>
    );
  return (
    <li class={styles.row}>
      <span class={styles.what}>
        {network.state === 'unread' && (
          <>
            <span class={styles.name}>This board</span>:{' '}
          </>
        )}
        <span class={styles.muted}>
          {network.state === 'unread' && 'Key read when the analyzer loads.'}
          {network.state === 'none' && 'This board has no Thread network.'}
          {network.state === 'unreadable' &&
            "This board's key could not be read. Its frames may stay encrypted. You can add the key yourself."}
        </span>
      </span>
    </li>
  );
}

function KeyRow({ value, onRemove }: { value: NetworkKey; onRemove: () => void }) {
  const origin = value.remembered ? 'remembered in this browser' : 'added by you';
  return (
    <li class={styles.row}>
      <span class={styles.what}>
        <bdi class={styles.name}>{value.name}</bdi>
        <span class={styles.muted}>
          , {origin}, ends in {value.hex.slice(-LAST_DIGITS)}
        </span>
      </span>
      <Button aria-label={`Remove ${value.name}`} data-remove onClick={onRemove}>
        Remove
      </Button>
    </li>
  );
}

function KeyList({ kind, first }: { kind: KeyKind; first?: ComponentChildren }) {
  const [adding, setAdding] = useState(false);
  const phone = useMedia(PHONE_QUERY);
  const section = useRef<HTMLDivElement>(null);
  const keys = captureSession.keys.value.filter((key) => key.kind === kind);
  const text = KIND_TEXT[kind];

  const remove = (key: NetworkKey, index: number) => {
    // The row goes away with its button: the next one takes the focus, else the add button.
    const buttons = section.current?.querySelectorAll<HTMLElement>('[data-remove]');
    const next =
      buttons?.[index + 1] ?? section.current?.querySelector<HTMLElement>('[data-add] button');
    next?.focus();
    removeNetworkKey(key.id);
  };

  const add = (
    <div class={styles.add} data-add>
      <Button onClick={() => setAdding(true)}>{text.add}</Button>
    </div>
  );
  return (
    <div ref={section} class={styles.section}>
      <div class={styles.head}>
        <h3 class={styles.title}>{text.list}</h3>
        {!phone && add}
      </div>
      {(first || keys.length > 0) && (
        <ul class={styles.list} aria-label={text.list}>
          {first}
          {keys.map((key, i) => (
            <KeyRow key={key.id} value={key} onRemove={() => remove(key, i)} />
          ))}
        </ul>
      )}
      {phone && add}
      {adding && <KeyDialog kind={kind} onClose={() => setAdding(false)} />}
    </div>
  );
}

/** The Thread and the Zigbee keys, each with its add button. A key is never shown whole. */
export function KeyLists() {
  return (
    <>
      <p class={`${styles.intro} ${styles.muted}`}>
        The packet analyzer needs a network's key to show what is inside its frames. Keys are never
        sent anywhere. They are forgotten when you reload this page, unless you choose to remember
        them.
      </p>
      <KeyList kind="thread" first={<BoardRow network={captureSession.boardNetwork.value} />} />
      <KeyList kind="zigbee" />
    </>
  );
}

export function KeysPanel() {
  return (
    <Panel title="Keys">
      <KeyLists />
    </Panel>
  );
}
