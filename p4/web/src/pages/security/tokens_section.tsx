import { useEffect, useRef, useState } from 'preact/hooks';
import type { ApiToken, DeviceAuth } from '../../api/types';
import { wallMs } from '../../lib/clock';
import { TOKENS_MAX } from '../../lib/pairing';
import { zigbee } from '../../state/board';
import { Button } from '../../ui/button';
import { Chip } from '../../ui/chip';
import { ConfirmDialog } from '../../ui/confirm_dialog';
import { MessageLine } from '../../ui/message_line';
import { TokenDialog } from '../../ui/token_dialog';
import { clockNotSet, createdText, deleteText, lastUseText, scopeView } from './logic';
import styles from './security_page.module.css';
import { loadSecurity, NO_OUTCOME, removeToken } from './security_state';

/** The API tokens: what each may do and when it was used, New token and Delete. */
export function TokensSection({ data }: { data: DeviceAuth }) {
  const [creating, setCreating] = useState(false);
  const [asked, setAsked] = useState<ApiToken | null>(null);
  const [busy, setBusy] = useState(false);
  const [line, setLine] = useState(NO_OUTCOME);
  const head = useRef<HTMLDivElement>(null);
  /** The deleted row took the focus with it: New token gets it. */
  const refocus = useRef(false);
  const now = wallMs() / 1000;
  const noClock = clockNotSet(data.tokens, zigbee.value);

  useEffect(() => {
    if (!refocus.current || asked) return;
    refocus.current = false;
    head.current?.querySelector('button')?.focus();
  });

  const remove = async () => {
    if (!asked) return;
    setBusy(true);
    setLine(NO_OUTCOME);
    const outcome = await removeToken(asked.id, asked.name);
    refocus.current = outcome.tone === 'plain';
    setBusy(false);
    setAsked(null);
    setLine(outcome);
  };

  return (
    <section class={styles.card} aria-label="API tokens">
      <div class={styles.head} ref={head}>
        <h2 class={styles.cardTitle}>API tokens</h2>
        <span class={styles.muted}>{`${data.tokens.length} of ${TOKENS_MAX}`}</span>
        <Button onClick={() => setCreating(true)}>New token</Button>
      </div>
      {data.enabled && (
        <p class={styles.muted}>
          For Home Assistant, scripts and monitoring. Each token opens only what its access allows.
        </p>
      )}
      {data.tokens.length === 0 ? (
        <p class={styles.muted}>
          No tokens yet.
          {!data.enabled &&
            ' You can create one for Home Assistant now, so that it stays connected when you turn on login.'}
        </p>
      ) : (
        <ul class={styles.tokens}>
          {data.tokens.map((t) => {
            const scope = scopeView(t.scope);
            return (
              <li key={t.id} class={styles.token}>
                <span class={styles.name}>
                  {t.name}
                  <span class={styles.meta}>
                    {`${createdText(t.created, now)}, ${lastUseText(t, now, noClock)}`}
                  </span>
                </span>
                <Chip tone={scope.tone}>{scope.text}</Chip>
                <span class={styles.danger}>
                  <Button aria-label={`Delete ${t.name}`} onClick={() => setAsked(t)}>
                    Delete
                  </Button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <MessageLine text={line.text} tone={line.tone} />
      <ConfirmDialog
        open={asked !== null}
        title={`Delete ${asked?.name ?? ''}`}
        confirmLabel="Delete"
        busy={busy}
        onConfirm={remove}
        onCancel={() => !busy && setAsked(null)}
      >
        <p class={styles.text}>{asked && deleteText(asked, data.enabled)}</p>
      </ConfirmDialog>
      <TokenDialog
        open={creating}
        onClose={() => {
          setCreating(false);
          void loadSecurity();
        }}
      />
    </section>
  );
}
