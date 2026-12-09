import { useState } from 'preact/hooks';
import { status } from '../../state/board';
import { operation } from '../../state/operation';
import { Button } from '../../ui/button';
import { ConfirmDialog } from '../../ui/confirm_dialog';
import { MessageLine } from '../../ui/message_line';
import { Switch } from '../../ui/switch';
import styles from './configure_dialog.module.css';
import { radios } from './radios_state';
import { jumperDisables, jumperView } from './wired_logic';
import { restartForJumper, setJumper, wired } from './wired_state';

const JUMPER_DOC =
  'https://github.com/t3hk0d3/esp32-p4-otbr/blob/master/docs/maintenance-jumper.md#the-setting';

/**
 * The maintenance jumper setting, in the built-in radio's dialog: whether the board listens on the jumper's pins
 * (GPIO 4, 5 and 22). It applies at the next restart. Nothing on firmware without the setting.
 */
export function JumperPanel() {
  const view = jumperView(status.value);
  const [asking, setAsking] = useState<'on' | 'off' | 'restart' | null>(null);
  const [error, setError] = useState('');
  if (!view.show) return null;
  const busy = operation.value !== null;
  // The wired radios the next restart switches off and locks when the jumper is turned on.
  const disables = jumperDisables(radios.snap.value);
  const line = error ? { text: error, tone: 'error' as const } : wired.jumperLine.value;

  const apply = async (enabled: boolean) => {
    setAsking(null);
    setError('');
    setError((await setJumper(enabled)) ?? '');
  };
  const toggle = (next: boolean) => {
    if (!next) setAsking('off');
    else if (disables.length > 0) setAsking('on');
    else void apply(true);
  };

  return (
    <div class={styles.panel}>
      <h3 class={styles.panelTitle}>Maintenance jumper</h3>
      <Switch
        label="Listen on the maintenance jumper's pins"
        checked={view.enabled}
        disabled={busy}
        onChange={toggle}
      />
      <p class={styles.hint}>
        On: the board can recover the built-in radio and show its console through the jumper, and
        GPIO 4, 5 and 22 are kept for it. Off: wired radios may use those pins.{' '}
        <a href={JUMPER_DOC} target="_blank" rel="noopener noreferrer">
          Maintenance jumper guide
        </a>
      </p>
      {view.restartRequired && (
        <div class={styles.row}>
          <span>Applies after a restart.</span>
          <Button disabled={busy} onClick={() => setAsking('restart')}>
            Restart now
          </Button>
        </div>
      )}
      <div data-testid="jumper-message">
        <MessageLine text={line.text} tone={line.tone} />
      </div>
      {asking === 'off' && (
        <ConfirmDialog
          open={true}
          title="Turn the maintenance jumper off?"
          confirmLabel="Turn off"
          onConfirm={() => void apply(false)}
          onCancel={() => setAsking(null)}
        >
          <p>
            {view.seen && 'The board sees the jumper fitted now. '}
            Remove the jumper wires first. With the wires fitted, a wired radio on these pins can
            disturb the built-in radio.
          </p>
        </ConfirmDialog>
      )}
      {asking === 'on' && (
        <ConfirmDialog
          open={true}
          title="Turn the maintenance jumper on?"
          confirmLabel="Turn on"
          onConfirm={() => void apply(true)}
          onCancel={() => setAsking(null)}
        >
          <p>
            {`At the next restart these wired radios are switched off and locked, because they use its pins: ${disables.map((c) => c.label).join(', ')}.`}
          </p>
        </ConfirmDialog>
      )}
      {asking === 'restart' && (
        <ConfirmDialog
          open={true}
          title="Restart the board"
          confirmLabel="Restart now"
          onConfirm={() => {
            setAsking(null);
            setError('');
            void restartForJumper();
          }}
          onCancel={() => setAsking(null)}
        >
          <p>Restart the board now? Thread devices lose the border router for about 20 s.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
