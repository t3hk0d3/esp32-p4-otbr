import { signal } from '@preact/signals';
import { Button } from '../../ui/button';
import { Modal } from '../../ui/modal';
import { KeyLists } from './keys_panel';

const open = signal(false);
const close = () => {
  open.value = false;
};

/** Shows the keys over the frames. */
export function openKeys(): void {
  open.value = true;
}

/** The keys during and after a capture: a change decodes the frames again. */
export function KeysDialog() {
  return (
    <Modal
      open={open.value}
      title="Keys"
      onClose={close}
      footer={<Button onClick={close}>Close</Button>}
    >
      <KeyLists />
    </Modal>
  );
}
