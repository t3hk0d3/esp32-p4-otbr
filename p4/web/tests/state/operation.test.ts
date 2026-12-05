import { describe, expect, it } from 'vitest';
import { holdOperation, operation, resetOperation, runOperation } from '../../src/state/operation';

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('operation', () => {
  describe('runOperation', () => {
    describe('on no operation running', () => {
      it('sets operation to {label} while fn runs and clears it when fn resolves', async () => {
        const d = deferred<number>();
        const run = runOperation('Install', () => d.promise);
        expect(operation.value).toEqual({ label: 'Install' });
        d.resolve(7);
        await expect(run).resolves.toBe(7);
        expect(operation.value).toBeNull();
      });

      it('clears it when fn rejects, and rethrows', async () => {
        const run = runOperation('Install', () => Promise.reject(new Error('boom')));
        await expect(run).rejects.toThrow('boom');
        expect(operation.value).toBeNull();
      });
    });

    describe('on an operation already running', () => {
      it('returns null and does not call fn', async () => {
        const d = deferred<void>();
        const first = runOperation('Move', () => d.promise);
        let called = false;
        const second = await runOperation('Install', async () => {
          called = true;
          return 1;
        });
        expect(second).toBeNull();
        expect(called).toBe(false);
        expect(operation.value).toEqual({ label: 'Move' });
        d.resolve();
        await first;
      });
    });
  });

  describe('holdOperation', () => {
    describe('on no operation running', () => {
      it('holds the lock until release()', async () => {
        const hold = holdOperation('Reboot');
        expect(hold).not.toBeNull();
        expect(operation.value).toEqual({ label: 'Reboot' });
        expect(await runOperation('Other', async () => 1)).toBeNull();
        hold?.release();
        expect(operation.value).toBeNull();
      });
    });

    describe('on release() twice', () => {
      it('the second does nothing, even to a later holder', () => {
        const a = holdOperation('A');
        a?.release();
        const b = holdOperation('B');
        a?.release();
        expect(operation.value).toEqual({ label: 'B' });
        b?.release();
        expect(operation.value).toBeNull();
      });
    });

    describe('on an operation already running', () => {
      it('returns null', () => {
        const a = holdOperation('A');
        expect(holdOperation('B')).toBeNull();
        a?.release();
      });
    });
  });

  describe('resetOperation', () => {
    it('drops a held lock', () => {
      holdOperation('stuck');
      resetOperation();
      expect(operation.value).toBeNull();
      expect(holdOperation('next')).not.toBeNull();
      resetOperation();
    });
  });
});
