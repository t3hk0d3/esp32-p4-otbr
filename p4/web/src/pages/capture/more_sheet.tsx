import { useEffect, useRef, useState } from 'preact/hooks';
import { Button } from '../../ui/button';
import { Icon, type IconName } from '../../ui/icons';
import { Modal } from '../../ui/modal';
import { captureDecode, setFollowing } from './capture_decode';
import { captureSession, savePcap } from './capture_session';
import { Fact } from './capture_status';
import { openFilterHelp } from './filter_help';
import type { KeyKind } from './keys';
import { openKeys } from './keys_dialog';
import styles from './more_sheet.module.css';
import { frames, number } from './texts';

const keysText = (kind: KeyKind, name: string, more = 0) => {
  const count = captureSession.keys.value.filter((key) => key.kind === kind).length + more;
  return `${count} ${name} ${count === 1 ? 'key' : 'keys'}`;
};

/** "More" on a phone: what the wide screen shows beside the list. */
export function MoreSheet() {
  const [open, setOpen] = useState(false);
  /** What was chosen. It runs once the sheet is closed, so that a dialog gives the focus back to "More". */
  const chosen = useRef<(() => void) | null>(null);
  const { received, held, notDecrypted } = captureDecode.counts.value;
  const follow = captureDecode.following.value;
  const board = captureSession.boardNetwork.value.state === 'known' ? 1 : 0;

  useEffect(() => {
    if (open) return;
    chosen.current?.();
    chosen.current = null;
  }, [open]);

  const choice = (icon: IconName, name: string, hint: string, action: () => void) => (
    <li>
      <button
        type="button"
        class={styles.choice}
        onClick={() => {
          chosen.current = action;
          setOpen(false);
        }}
      >
        <Icon name={icon} />
        <span class={styles.name}>{name}</span>
        <span class={styles.hint}>{hint}</span>
      </button>
    </li>
  );

  return (
    <>
      <Button aria-haspopup="dialog" onClick={() => setOpen(true)}>
        More
      </Button>
      <Modal open={open} title="This capture" sheet onClose={() => setOpen(false)}>
        <dl class={styles.facts}>
          <Fact label="Frames">{number(received)}</Fact>
          <Fact label="Dropped">{number(captureSession.drops.value)}</Fact>
          <Fact label="Not decrypted">{number(notDecrypted)}</Fact>
        </dl>
        <ul class={styles.choices}>
          {follow
            ? choice(
                'pause',
                'Pause list',
                'New frames keep arriving. The list stops moving.',
                () => setFollowing(false),
              )
            : choice('follow', 'Follow new frames', 'The list moves on to the newest frames.', () =>
                setFollowing(true),
              )}
          {choice(
            'firmware',
            'Save .pcap',
            `The ${frames(held)} on this page, for Wireshark.`,
            savePcap,
          )}
          {choice(
            'key',
            'Keys',
            `${keysText('thread', 'Thread', board)}, ${keysText('zigbee', 'Zigbee')}`,
            openKeys,
          )}
          {choice('about', 'Filter help', 'What you can type, with examples.', openFilterHelp)}
        </ul>
      </Modal>
    </>
  );
}
