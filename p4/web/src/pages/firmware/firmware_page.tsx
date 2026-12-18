import { useEffect } from 'preact/hooks';
import { status } from '../../state/board';
import { operation } from '../../state/operation';
import { usePagePoller } from '../../state/use_page_poller';
import { PageSections } from '../../ui/page_sections';
import styles from './firmware_page.module.css';
import { followCheck, fw, openUpdates, showAfterReboot } from './firmware_state';
import { InstallCard } from './install_card';
import { RecoveryCard } from './recovery_card';
import { UpdatesCard } from './updates_card';

const CHECK_POLL_MS = 5000;

/**
 * Firmware: updates from GitHub (checked only while this page is open, at most once an hour), manual installs of the
 * bundle and the radio firmware, and radio recovery. Status comes from the board store; nothing waits on Thread.
 */
export function FirmwarePage() {
  usePagePoller(followCheck, CHECK_POLL_MS);
  useEffect(() => {
    void openUpdates();
  }, []);
  const version = status.value?.app?.version;
  const busy = operation.value !== null;
  // After the reload of an install: say how it went, once the new image's status is in.
  useEffect(() => {
    if (version && !busy) showAfterReboot(version);
  }, [version, busy]);

  return (
    <div class={styles.page}>
      <h1 class={styles.title}>Firmware</h1>
      <p class={styles.lead}>
        The board runs two pieces of firmware: the Border Router and the Radio Co-Processor. Install
        both from the same release.
      </p>
      <PageSections
        sections={[
          {
            id: 'updates',
            title: 'Updates from GitHub',
            content: <UpdatesCard />,
            attention: !!fw.lines.upd.value.text,
          },
          {
            id: 'border-router',
            title: 'Border Router',
            content: <InstallCard kind="ota" />,
            attention: !!fw.lines.ota.value.text,
          },
          {
            id: 'radio',
            title: 'Radio Co-Processor',
            content: <InstallCard kind="rcp" />,
            attention: !!fw.lines.rcp.value.text,
          },
          {
            id: 'recovery',
            title: 'Radio recovery',
            content: <RecoveryCard />,
            attention: !!fw.lines.recover.value.text || fw.log.value !== null,
          },
        ]}
      />
    </div>
  );
}
