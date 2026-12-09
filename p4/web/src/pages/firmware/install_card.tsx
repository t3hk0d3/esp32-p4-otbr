import { useState } from 'preact/hooks';
import { compatText } from '../../pages/board/logic';
import { status, update } from '../../state/board';
import { operation } from '../../state/operation';
import { Button } from '../../ui/button';
import { ConfirmDialog } from '../../ui/confirm_dialog';
import { Field } from '../../ui/field';
import { FileDrop } from '../../ui/file_drop';
import { MessageLine } from '../../ui/message_line';
import { Row } from '../../ui/row';
import { Segmented } from '../../ui/segmented';
import styles from './firmware_page.module.css';
import { fw, installBundle, installRadio, sourceProblem } from './firmware_state';
import {
  BUNDLE_MAX_BYTES,
  faultHint,
  installQuestion,
  RCP_MAX_BYTES,
  radioFiles,
  rcpInstalledText,
} from './logic';

/**
 * One manual install: the Border Router bundle (`ota`) or the radio firmware (`rcp`), from a file or a URL. The
 * radio card names the files of the board's radio chip and says what a radio fault needs.
 */
export function InstallCard({ kind }: { kind: 'ota' | 'rcp' }) {
  const s = status.value;
  const busy = operation.value !== null;
  const [mode, setMode] = useState<'file' | 'url'>('file');
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState('');
  const [asking, setAsking] = useState(false);
  const line = fw.lines[kind].value;
  const files = radioFiles(s?.radio_chip);
  const fileName = kind === 'ota' ? update.value?.bundle || 'otbr.bundle' : files.rcp;
  const source = mode === 'file' ? { file } : { url };
  const what = mode === 'file' ? (file?.name ?? '') : url.trim();
  const hint = kind === 'rcp' ? faultHint(s?.fault_reason, s?.otbr_channel, s?.radio_chip) : null;

  const start = () => {
    const problem = sourceProblem(kind === 'ota' ? 'bundle' : 'rcp', source);
    if (problem) {
      fw.lines[kind].value = { text: problem, tone: 'error' };
      return;
    }
    fw.lines[kind].value = { text: '', tone: 'plain' };
    setAsking(true);
  };

  return (
    <div class={styles.card} data-highlight={hint?.highlight ? true : undefined}>
      {kind === 'ota' ? (
        <>
          <p class={styles.text}>
            Application and web interface, installed together as one bundle.
          </p>
          <Row label="Installed" value={s?.app?.version || '-'} />
          <Row label="Running from" value={s ? `Slot ${s.app.slot}` : '-'} />
        </>
      ) : (
        <>
          <p class={styles.text}>
            The 802.15.4 radio firmware, sent to the {files.chip} over SPI. The one-time{' '}
            <code>{files.installer}</code> goes over SDIO, through its factory firmware.
          </p>
          {hint?.text && <p class={hint.highlight ? styles.highlight : styles.warn}>{hint.text}</p>}
          <Row label="Installed" value={rcpInstalledText(s?.rcp?.installed)} />
          <Row label="Matches this build" value={compatText(s?.rcp)} />
        </>
      )}
      <h3 class={styles.sub}>Install an update</h3>
      <Segmented
        label="Source"
        options={[
          { value: 'file', text: 'From a file' },
          { value: 'url', text: 'From a URL' },
        ]}
        value={mode}
        onChange={setMode}
      />
      {mode === 'file' ? (
        <>
          <FileDrop
            label={kind === 'ota' ? 'Bundle file' : 'Radio firmware file'}
            maxBytes={kind === 'ota' ? BUNDLE_MAX_BYTES : RCP_MAX_BYTES}
            file={file}
            onFile={setFile}
            disabled={busy}
          />
          <p class={styles.hint}>
            The release file is <code>{fileName}</code>.
            {kind === 'rcp' && (
              <>
                {' '}
                On a radio with its factory firmware: <code>{files.installer}</code> first, once.
              </>
            )}
          </p>
        </>
      ) : (
        <Field label="Download address (http or https)">
          <input
            type="text"
            placeholder={`https://host/${fileName}`}
            value={url}
            disabled={busy}
            onInput={(e) => setUrl((e.currentTarget as HTMLInputElement).value)}
          />
        </Field>
      )}
      <p class={styles.hint}>
        {kind === 'ota'
          ? 'The board writes the bundle to the other slot and reboots into it.'
          : 'The Thread network stops for about half a minute while the radio is rewritten. Not possible during a packet capture.'}
      </p>
      <div class={styles.actions}>
        <Button disabled={busy} onClick={start}>
          {kind === 'ota' ? 'Install and reboot' : 'Install radio firmware'}
        </Button>
      </div>
      <div data-testid={`${kind}-message`}>
        <MessageLine text={line.text} tone={line.tone} />
      </div>
      {asking && (
        <ConfirmDialog
          open={true}
          title={kind === 'ota' ? 'Install the bundle' : 'Install the radio firmware'}
          confirmLabel={kind === 'ota' ? 'Install and reboot' : 'Install radio firmware'}
          onConfirm={() => {
            setAsking(false);
            void (kind === 'ota' ? installBundle(source) : installRadio(source));
          }}
          onCancel={() => setAsking(false)}
        >
          <p>{installQuestion(kind, what, s?.app?.version, s?.fault_reason)}</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
