import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { auth, login, logoutNotStored, pageHeld } from '../state/auth';
import { locked } from '../state/lock';
import { BrandMark } from '../ui/brand_mark';
import { Button } from '../ui/button';
import { Field } from '../ui/field';
import { type LoginProblem, loginProblem } from './login_logic';
import styles from './login_screen.module.css';

const TITLE_ID = 'login-title';

function Brand() {
  return (
    <p class={styles.brand}>
      <BrandMark />
      OTBR
    </p>
  );
}

/** In place of the form while no password can be right. */
function NoPasswordWorks({ problem }: { problem: LoginProblem }) {
  return (
    <div class={styles.box}>
      <Brand />
      <h1 id={TITLE_ID} class={styles.title}>
        No password works
      </h1>
      <p class={styles.text} role="alert">
        {problem.reason}
      </p>
      <p class={styles.text}>
        Run <code>auth reset</code> on the USB console. {problem.after}
      </p>
    </div>
  );
}

/** The password stays in its field: it is read on submit and not kept anywhere else. */
function LoginForm() {
  const input = useRef<HTMLInputElement>(null);
  const checking = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // When it comes back in place of NoPasswordWorks; the first time the dialog is not open yet (show()).
  useLayoutEffect(() => input.current?.focus(), []);

  const submit = async (e: Event) => {
    e.preventDefault();
    const field = input.current;
    if (!field || checking.current) return;
    if (field.value === '') {
      field.focus();
      return;
    }
    checking.current = true;
    setBusy(true);
    // Taken away first, so the same error is announced again.
    setError('');
    const problem = await login(field.value);
    checking.current = false;
    setBusy(false);
    if (problem === '') {
      field.value = '';
      return;
    }
    setError(problem);
    field.focus();
    field.select();
  };

  return (
    <form class={styles.box} onSubmit={submit}>
      <Brand />
      <h1 id={TITLE_ID} class={styles.title}>
        Log in
      </h1>
      <p class={styles.text}>
        {pageHeld.value
          ? 'This board needs a login.'
          : 'Log in to go on. Changes you did not save are still on the page.'}
      </p>
      {logoutNotStored() && (
        <p class={styles.text}>
          You are logged out, but the board could not store that: after a restart the old login is
          valid again. Change the password to end it for good.
        </p>
      )}
      {/* Password managers save and find a login by its user name; the board has only this one. */}
      <input type="text" autocomplete="username" value="admin" readOnly hidden />
      <Field label="Admin password" error={error || undefined}>
        {/* No name: a form sent without the script must not put the password in the address. */}
        <input ref={input} type="password" autocomplete="current-password" />
      </Field>
      <Button type="submit" variant="primary" aria-disabled={busy}>
        {busy ? 'Checking…' : 'Log in'}
      </Button>
      <p class={styles.hint}>
        Forgot the password? Run <code>auth reset</code> on the USB console.
      </p>
    </form>
  );
}

/**
 * Covers the page while a login is needed. A modal <dialog>, because a page's own dialog can be open: only a later
 * showModal() goes over that one. On unlock the focus goes back to the element that had it.
 */
export function LoginScreen() {
  const open = locked.value;
  const problem = loginProblem(auth.value);
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  // Taken while rendering: before any effect moves the focus.
  const wasOpen = useRef(false);
  if (open && !wasOpen.current) opener.current = document.activeElement as HTMLElement | null;
  wasOpen.current = open;

  const show = () => {
    const dialog = ref.current;
    if (!dialog || dialog.hasAttribute('open')) return;
    dialog.showModal();
    dialog.querySelector<HTMLInputElement>('input[type="password"]')?.focus();
  };

  // Before the next paint, so the page is not seen uncovered.
  useLayoutEffect(() => {
    if (open) {
      show();
      return;
    }
    if (ref.current?.hasAttribute('open')) ref.current.close();
    const target = opener.current;
    opener.current = null;
    if (target?.isConnected) target.focus();
  }, [open]);

  return (
    <dialog
      ref={ref}
      class={styles.screen}
      aria-labelledby={TITLE_ID}
      onCancel={(e) => e.preventDefault()}
      onClose={() => {
        // A browser closes a dialog on the second Escape, whatever the cancel event says.
        if (locked.peek()) show();
      }}
    >
      {open && (problem ? <NoPasswordWorks problem={problem} /> : <LoginForm />)}
    </dialog>
  );
}
