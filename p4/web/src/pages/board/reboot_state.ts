import { signal } from '@preact/signals';
import { afterBoardBack } from '../../state/board_wait';
import { holdOperation } from '../../state/operation';
import { type RebootPhase, reboot } from './logic';

/** The Board page's reboot flow; module state, so leaving the page and coming back keeps its line. */
export const rebootPhase = signal<RebootPhase>({ kind: 'idle' });

/**
 * Reboots under the operation lock, held until the board is back or the wait gives up. Does nothing while another
 * operation runs. `onBack` runs once the board answers again (the page refreshes its own data).
 */
export function startReboot(onBack: () => void): void {
  const hold = holdOperation('Reboot');
  if (!hold) return;
  const c = new AbortController();
  void reboot(c.signal, (p) => {
    rebootPhase.value = p;
    if (p.kind === 'back') {
      afterBoardBack('refresh');
      onBack();
    }
  }).finally(() => hold.release());
}
