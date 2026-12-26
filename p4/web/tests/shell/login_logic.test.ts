import { describe, expect, it } from 'vitest';
import type { AuthState } from '../../src/api/types';
import { loginProblem } from '../../src/shell/login_logic';

const NEEDED: AuthState = { enabled: true, authenticated: false, scope: null };

describe('login_logic', () => {
  describe('loginProblem', () => {
    describe('on a password that can be right', () => {
      it.each([
        ['null', { ...NEEDED, problem: null }],
        ['no such field (older firmware)', NEEDED],
        ['a value this page does not know', { ...NEEDED, problem: 'new' } as unknown as AuthState],
        ['no answer yet', null],
      ])('%s: null', (_name, state) => {
        expect(loginProblem(state)).toBeNull();
      });
    });

    describe('on a storage that did not start', () => {
      it('says why the board is locked, how long the reset holds and what to do then', () => {
        const p = loginProblem({ ...NEEDED, problem: 'storage' });
        expect(p?.reason).toContain('settings storage did not start');
        expect(p?.reason).toContain('API tokens do not work either');
        expect(p?.after).toContain('until the next restart');
        expect(p?.after).toContain('open to your network');
        expect(p?.after).toContain('Update the firmware');
      });
    });

    describe('on a damaged password', () => {
      it('says that the tokens work, and to set a new password', () => {
        const p = loginProblem({ ...NEEDED, problem: 'password' });
        expect(p?.reason).toContain('password is damaged');
        expect(p?.reason).toContain('API tokens keep working');
        expect(p?.after).toContain('open to your network');
        expect(p?.after).toContain('new password');
      });
    });
  });
});
