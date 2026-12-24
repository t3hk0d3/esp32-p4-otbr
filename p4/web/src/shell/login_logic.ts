import type { AuthProblem, AuthState } from '../api/types';

// What the login screen says when no password can be right. It names `auth reset` on the USB console, which always works.
// With a damaged password, a browser that is still logged in or a token with full control can turn the login off as well.

/** `reason`: why no password works; `after`: what `auth reset` does, and what to do then. */
export type LoginProblem = { reason: string; after: string };

const PROBLEMS: Record<AuthProblem, LoginProblem> = {
  storage: {
    reason:
      "The board's settings storage did not start. The board cannot tell whether a login was set, so it stays locked. API tokens do not work either.",
    after:
      'That turns the login off until the next restart, and this page opens. The board is then open to your network. Update the firmware on the Firmware page.',
  },
  password: {
    reason: 'The stored password is damaged. API tokens keep working.',
    after:
      'That clears the password, and this page opens. The board is then open to your network until you turn the login on again, with a new password, on the Security page.',
  },
};

/** Why no password works; null when one can (also for a problem this page does not know). */
export function loginProblem(state: AuthState | null): LoginProblem | null {
  return (state?.problem && PROBLEMS[state.problem]) || null;
}
