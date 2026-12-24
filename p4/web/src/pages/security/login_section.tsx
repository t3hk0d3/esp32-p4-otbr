import { useEffect, useRef, useState } from 'preact/hooks';
import type { ApiToken, DeviceAuth } from '../../api/types';
import { auth } from '../../state/auth';
import { status } from '../../state/board';
import { Button } from '../../ui/button';
import { Chip } from '../../ui/chip';
import { ConfirmDialog } from '../../ui/confirm_dialog';
import { Field } from '../../ui/field';
import { MessageLine } from '../../ui/message_line';
import { Modal } from '../../ui/modal';
import { Panel } from '../../ui/panel';
import { keptTokens, keptTokensText, scopeView, sessionsText } from './logic';
import { NewPasswordFields, usePasswordForm } from './password_fields';
import styles from './security_page.module.css';
import {
  changePassword,
  NO_OUTCOME,
  type Outcome,
  securityState,
  turnOff,
  turnOn,
} from './security_state';

const OPEN_RISK = 'Anyone on your network can change, update or restart this board.';

type Report = (outcome: Outcome) => void;

/** The login: turn it on with a new password, or change the password and turn it off. */
export function LoginSection({ data }: { data: DeviceAuth }) {
  const [line, setLine] = useState(NO_OUTCOME);
  /** The state the line is about, login on or off: it says nothing true about another one. */
  const [lineFor, setLineFor] = useState(data.enabled);
  const report = (outcome: Outcome) => {
    setLine(outcome);
    setLineFor(outcome.loginOn ?? securityState.data.peek()?.enabled ?? data.enabled);
  };
  const now = lineFor === data.enabled ? line : NO_OUTCOME;
  const box = useRef<HTMLDivElement>(null);
  const shown = useRef(data.enabled);

  // Turning the login on or off replaces the button that had the focus.
  useEffect(() => {
    if (shown.current === data.enabled) return;
    shown.current = data.enabled;
    if (document.activeElement === document.body) box.current?.focus();
  }, [data.enabled]);

  return (
    <Panel title="Login">
      <div ref={box} tabIndex={-1}>
        {data.enabled ? (
          <LoginOn data={data} report={report} />
        ) : (
          <LoginOff data={data} report={report} />
        )}
      </div>
      <MessageLine text={now.text} tone={now.tone} />
    </Panel>
  );
}

function LoginOff({ data, report }: { data: DeviceAuth; report: Report }) {
  const form = usePasswordForm();
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const pairZha = !!status.value?.zigbee_channel && !data.tokens.some((t) => t.scope === 'zigbee');

  const submit = async (e: Event) => {
    e.preventDefault();
    if (running.current || !form.check()) return;
    running.current = true;
    setBusy(true);
    report(NO_OUTCOME);
    report(await turnOn(form.next.current?.value ?? ''));
    running.current = false;
    setBusy(false);
  };

  return (
    <form class={styles.form} onSubmit={submit}>
      <p class={styles.warn}>{OPEN_RISK}</p>
      <NewPasswordFields form={form} />
      {data.tokens.length > 0 && <KeptTokens tokens={data.tokens} />}
      {pairZha && (
        <p class={styles.muted}>
          Pair ZHA before you turn on the login: without a token it loses its connection.
        </p>
      )}
      <Button type="submit" variant="primary" aria-disabled={busy}>
        {busy ? 'Turning on…' : 'Turn on login'}
      </Button>
    </form>
  );
}

/** A row for each, and its access in an element of its own, so that no name can pass for one. */
function KeptTokens({ tokens }: { tokens: ApiToken[] }) {
  const { before, after } = keptTokensText(tokens.length);
  return (
    <>
      <p class={styles.muted}>{before}</p>
      <ul class={styles.kept} aria-label="Tokens that keep working">
        {keptTokens(tokens).map((t) => {
          const scope = scopeView(t.scope);
          return (
            <li key={t.id} class={styles.token}>
              <Chip tone={scope.tone}>{scope.text}</Chip>
              <bdi class={styles.name}>{t.name}</bdi>
            </li>
          );
        })}
      </ul>
      <p class={styles.muted}>{after}</p>
    </>
  );
}

function LoginOn({ data, report }: { data: DeviceAuth; report: Report }) {
  const [asking, setAsking] = useState<'password' | 'off' | null>(null);
  const [busy, setBusy] = useState(false);
  const close = () => setAsking(null);
  // The sessions from before the damage go on.
  const damaged = auth.value?.problem === 'password';

  const confirmOff = async () => {
    setBusy(true);
    report(NO_OUTCOME);
    const outcome = await turnOff();
    setBusy(false);
    close();
    report(outcome);
  };

  return (
    <>
      {damaged ? (
        <p class={styles.warn} role="alert">
          The stored password is damaged, so no password works. This browser is still logged in.
          Turn the login off and on again here, with a new password. Do not log out before that.
        </p>
      ) : (
        <p class={styles.muted}>
          {sessionsText(data.sessions)} Forgot the password? Run <code>auth reset</code> on the USB
          console. That turns the login off: the board is open to your network until you turn it on
          again.
        </p>
      )}
      <div class={styles.actions}>
        {!damaged && <Button onClick={() => setAsking('password')}>Change password</Button>}
        <span class={styles.danger}>
          <Button onClick={() => setAsking('off')}>Turn off login</Button>
        </span>
      </div>
      {asking === 'password' && !damaged && <PasswordDialog onClose={close} report={report} />}
      <ConfirmDialog
        open={asking === 'off'}
        title="Turn off login"
        confirmLabel="Turn off login"
        busy={busy}
        onConfirm={confirmOff}
        onCancel={() => !busy && close()}
      >
        <p class={styles.text}>
          Anyone on your network can then change, update or restart this board. The board forgets
          the password, so you choose a new one when you turn the login on again. The tokens stay.
        </p>
      </ConfirmDialog>
    </>
  );
}

function PasswordDialog({ onClose, report }: { onClose: () => void; report: Report }) {
  const form = usePasswordForm();
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  const submit = async () => {
    const current = form.current.current?.value ?? '';
    if (running.current) return;
    setProblem('');
    if (!form.check(current === '' ? { current: 'Enter the current password.' } : {})) return;
    running.current = true;
    setBusy(true);
    report(NO_OUTCOME);
    const outcome = await changePassword(current, form.next.current?.value ?? '');
    running.current = false;
    setBusy(false);
    if (outcome.wrongPassword) form.show({ current: outcome.text });
    else if (outcome.refused) setProblem(outcome.text);
    else {
      onClose();
      report(outcome);
    }
  };
  const close = () => !running.current && onClose();

  return (
    <Modal
      open
      keepOnBackdrop
      title="Change password"
      onClose={close}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" aria-disabled={busy} onClick={submit}>
            {busy ? 'Changing…' : 'Change password'}
          </Button>
        </>
      }
    >
      <p class={styles.text}>
        A new password logs out every browser, this one too: you then log in with the new password.
        The tokens keep working.
      </p>
      <form
        class={styles.form}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Field label="Current password" error={form.errors.current}>
          <input ref={form.current} type="password" autocomplete="current-password" />
        </Field>
        <NewPasswordFields form={form} />
        {/* Enter sends a form with several fields only when it has a submit button. */}
        <input type="submit" hidden />
      </form>
      <MessageLine text={problem} tone="error" />
    </Modal>
  );
}
