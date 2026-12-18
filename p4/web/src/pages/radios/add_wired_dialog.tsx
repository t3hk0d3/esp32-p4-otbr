import { useEffect, useRef, useState } from 'preact/hooks';
import type { PinRole } from '../../api/types';
import { operation } from '../../state/operation';
import { Button } from '../../ui/button';
import { Field } from '../../ui/field';
import { MessageLine } from '../../ui/message_line';
import { Modal } from '../../ui/modal';
import { checkWiring, emptyDraft, type WiringDraft } from './wired_logic';
import { addWired, loadPins, wired } from './wired_state';
import styles from './wiring.module.css';
import { WiringFields } from './wiring_fields';

export const WIRING_GUIDE =
  'https://github.com/t3hk0d3/esp32-p4-otbr/blob/master/docs/wired-radios.md';

type Line = { text: string; tone: 'plain' | 'error' };

/** Add a wired radio: its name and its pins. The board checks the pins again and then looks for the firmware. */
export function AddWiredDialog({ onClose }: { onClose: () => void }) {
  const [draft, setDraft] = useState<WiringDraft>(emptyDraft);
  const [line, setLine] = useState<Line>({ text: '', tone: 'plain' });
  const [invalid, setInvalid] = useState<PinRole | 'name' | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const table = wired.pins.value;
  const readError = wired.pinsError.value;
  const busy = operation.value !== null;

  useEffect(() => {
    void loadPins();
    nameRef.current?.focus();
  }, []);

  const change = (next: WiringDraft) => {
    setDraft(next);
    setInvalid(null);
  };

  const add = async () => {
    if (busy) return;
    const problem = checkWiring(draft);
    if (problem) {
      setLine({ text: problem.text, tone: 'error' });
      setInvalid(problem.field);
      return;
    }
    setLine({ text: 'Adding...', tone: 'plain' });
    setInvalid(null);
    const refusal = await addWired(draft);
    if (refusal === null) {
      onClose();
      return;
    }
    setLine({ text: refusal.text, tone: 'error' });
    setInvalid(refusal.role);
  };

  const unmapped = !!table && !table.mapped;
  const shown: Line = line.text
    ? line
    : readError
      ? { text: `The board's pins could not be read: ${readError}`, tone: 'error' }
      : unmapped
        ? { text: "This board's header is not mapped yet.", tone: 'error' }
        : line;

  return (
    <Modal
      open={true}
      title="Add a wired radio"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={busy || !table || unmapped}
            onClick={() => void add()}
          >
            Add radio
          </Button>
        </>
      }
    >
      <Field label="Name" invalid={invalid === 'name'}>
        <input
          ref={nameRef}
          class={styles.name}
          type="text"
          autocomplete="off"
          value={draft.name}
          onInput={(e) => change({ ...draft, name: (e.currentTarget as HTMLInputElement).value })}
        />
      </Field>
      {(table || !readError) && (
        <WiringFields
          table={table}
          draft={draft}
          ownId={null}
          disabled={false}
          invalid={invalid}
          onChange={change}
        />
      )}
      <p class={styles.note}>
        Power the radio from the header's 3V3 and GND. After adding, the board checks which firmware
        answers (about 3 s).{' '}
        <a href={WIRING_GUIDE} target="_blank" rel="noopener noreferrer">
          Wiring guide
        </a>
      </p>
      <div data-testid="add-message">
        <MessageLine text={shown.text} tone={shown.tone} />
      </div>
    </Modal>
  );
}
