import { signal } from '@preact/signals';
import { useEffect, useRef, useState } from 'preact/hooks';
import { wallMs } from '../../lib/clock';
import { operation } from '../../state/operation';
import { Button } from '../../ui/button';
import { ConfirmDialog } from '../../ui/confirm_dialog';
import { MessageLine } from '../../ui/message_line';
import { addBan, bansState, removeBan } from '../router_bans/bans_state';
import { statusLine } from '../router_bans/logic';
import styles from './ban_action.module.css';
import { banChoice, banRouterId, isLiveScan, isRouter } from './dialog_logic';
import type { Device } from './model';
import { nameOf } from './names';
import { currentVisit, model, topologyState } from './topology_state';

/** Where the Mesh tools page lists the bans: the router's own links keep the hash. */
export const BANS_LINK = '/ui/thread/tools#router-bans';

const REACH =
  'If this device is the only router in reach of some devices, those devices lose the network. The board cannot know that.';
const CHILDREN =
  'Its children move to other routers within about two minutes; traffic to them can drop meanwhile.';

/** The address whose request finished last: its line (the state's own) shows in the dialog. */
const reported = signal<string | null>(null);

/** The line of the request this dialog made for `ext`; empty before one, so a line of another page never shows. */
export function BanLine({ ext }: { ext: string | null }) {
  // Opening the dialog again starts without the line of the last visit.
  useEffect(() => {
    reported.value = null;
  }, []);
  if (ext === null) return null;
  // The status element is always there (empty before a report), so a screen reader announces the text that arrives.
  if (reported.value !== ext) return <MessageLine text="" tone="plain" />;
  const line = bansState.line.value;
  return <MessageLine text={line.text} tone={line.tone} />;
}

/**
 * "Ban as router" (with a confirmation) or, for a listed device, "Remove router ban" and a link to the list; nothing
 * for this board, a sleepy device, a device without an address, a board without the route or an unread list.
 */
export function BanAction({ device }: { device: Device }) {
  const [asking, setAsking] = useState(false);
  const [demote, setDemote] = useState(false);
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const choice = banChoice(device, bansState.list.value, bansState.missing.value);
  const m = model.value;
  if (choice === null || !device.ext || !m) return null;
  const list = bansState.list.value;
  const locked = operation.value !== null;
  const router = isRouter(device);

  const finish = async (run: () => Promise<boolean>) => {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    reported.value = null;
    await run();
    reported.value = device.ext;
    busy.current = false;
    setSending(false);
    setAsking(false);
  };

  const ban = () => {
    const shown = topologyState.shown.value;
    const live = isLiveScan(shown, currentVisit(), shown?.stored.savedAt ?? 0, wallMs());
    const routerId = demote ? banRouterId(device, live) : undefined;
    void finish(() => addBan(device.ext as string, demote ? { release: true, routerId } : {}));
  };

  return (
    <>
      {/* One button for both choices, so focus stays on it when a ban turns into a remove. */}
      <Button
        disabled={locked}
        onClick={() => {
          if (choice === 'remove') void finish(() => removeBan(device.ext as string));
          else {
            setDemote(false);
            setAsking(true);
          }
        }}
      >
        {choice === 'remove' ? 'Remove router ban' : 'Ban as router'}
      </Button>
      {choice === 'remove' && (
        <a class={styles.link} href={BANS_LINK}>
          Router bans
        </a>
      )}
      <ConfirmDialog
        open={asking}
        title="Ban as router?"
        confirmLabel="Ban as router"
        busy={sending}
        onConfirm={ban}
        onCancel={() => !sending && setAsking(false)}
      >
        <p class={styles.text}>
          <strong>{nameOf(m, device)}</strong> <span class={styles.mono}>{device.ext}</span>
        </p>
        <p class={styles.text}>{REACH}</p>
        {router && (
          <>
            <label class={styles.check}>
              <input
                type="checkbox"
                checked={demote}
                onChange={(e) => setDemote(e.currentTarget.checked)}
              />
              <span>Demote it now</span>
            </label>
            <p class={`${styles.text} ${styles.muted}`}>{CHILDREN}</p>
          </>
        )}
        {list && list.active !== true && <p class={styles.text}>{statusLine(list)}</p>}
      </ConfirmDialog>
    </>
  );
}
