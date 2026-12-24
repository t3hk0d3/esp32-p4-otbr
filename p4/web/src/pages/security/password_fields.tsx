import type { RefObject } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { Field } from '../../ui/field';
import { PASSWORDS_DIFFER, passwordProblem } from './logic';

export type PasswordErrors = { current?: string; next?: string; repeat?: string };

export type PasswordForm = {
  current: RefObject<HTMLInputElement | null>;
  next: RefObject<HTMLInputElement | null>;
  repeat: RefObject<HTMLInputElement | null>;
  errors: PasswordErrors;
  /** Shows the errors and puts the focus on the first field that has one; false for none. */
  show(errors: PasswordErrors): boolean;
  /** Checks the new password and its repetition. */
  check(more?: PasswordErrors): boolean;
};

/** The passwords stay in their fields: they are read on submit and are nowhere else. */
export function usePasswordForm(): PasswordForm {
  const current = useRef<HTMLInputElement>(null);
  const next = useRef<HTMLInputElement>(null);
  const repeat = useRef<HTMLInputElement>(null);
  const [errors, setErrors] = useState<PasswordErrors>({});
  const show = (found: PasswordErrors) => {
    setErrors(found);
    const first = found.current ? current : found.next ? next : found.repeat ? repeat : null;
    first?.current?.focus();
    return first !== null;
  };
  const check = (more: PasswordErrors = {}) => {
    const password = next.current?.value ?? '';
    const problem = passwordProblem(password);
    const differ = !problem && password !== repeat.current?.value;
    return !show({
      ...more,
      ...(problem ? { next: problem } : {}),
      ...(differ ? { repeat: PASSWORDS_DIFFER } : {}),
    });
  };
  return { current, next, repeat, errors, show, check };
}

/** The new password twice. No names: a form sent without the script must not put a password in the address. */
export function NewPasswordFields({ form }: { form: PasswordForm }) {
  return (
    <>
      {/* Password managers save a login by its user name; the board has only this one. */}
      <input type="text" autocomplete="username" value="admin" readOnly hidden />
      <Field label="New admin password" hint="8 to 64 characters" error={form.errors.next}>
        <input ref={form.next} type="password" autocomplete="new-password" />
      </Field>
      <Field label="Repeat password" error={form.errors.repeat}>
        <input ref={form.repeat} type="password" autocomplete="new-password" />
      </Field>
    </>
  );
}
