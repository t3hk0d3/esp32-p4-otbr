import { signal } from '@preact/signals';
import { request } from '../../api/client';
import { guiRequest, threadErrorMessage } from '../../api/thread';
import type { DeviceNames, IpAddr } from '../../api/types';
import { status } from '../../state/board';
import { threadGate } from '../../state/thread_gate';

// What the Thread network page reads while Thread runs: the network's properties (with the PSKc), the Thread
// addresses, and the names for the Home Assistant section. Nothing of it is asked while the gate is closed.

const PSKC = 'OpenThread:PSKc';

export const networkState = {
  /** `result` of the last GET /get_properties; null before the first answer and while Thread does not run. */
  props: signal<Record<string, string> | null>(null),
  /** GET /ipaddr; emptied by a failed read, null before the first one. */
  addresses: signal<IpAddr[] | null>(null),
  /** GET /device/names; a failed read keeps the last one. */
  names: signal<DeviceNames | null>(null),
  /** Why the last properties read failed; '' after a good one. */
  stale: signal(''),
  /** The PSKc is shown in clear. */
  pskcShown: signal(false),
};

const gated = () => threadGate(status.value, 'running') !== null;

function clear(): void {
  networkState.props.value = null;
  networkState.addresses.value = null;
  networkState.stale.value = '';
  networkState.pskcShown.value = false;
}

/** Back to the state before the first load. */
export function resetNetwork(): void {
  clear();
  networkState.names.value = null;
}

/** Hides the PSKc and forgets it (the next read brings it back): on leaving the page and when Thread stops. */
export function resetSecrets(): void {
  networkState.pskcShown.value = false;
  const props = networkState.props.value;
  if (props && PSKC in props) {
    const { [PSKC]: _secret, ...rest } = props;
    networkState.props.value = rest;
  }
}

/** Reads properties, addresses and names; true unless the properties read failed. Sends nothing while gated. */
export async function loadNetwork(): Promise<boolean> {
  if (gated()) {
    clear();
    return true;
  }
  const p = await guiRequest<Record<string, string>>('GET', '/get_properties');
  // Thread stopped while the board answered: the answer is of the network that just went away.
  if (gated()) {
    clear();
    return true;
  }
  if (!p.ok || p.data === null || typeof p.data !== 'object') {
    networkState.stale.value = `The Thread network could not be read: ${
      p.ok ? 'the board sent no properties.' : threadErrorMessage(p)
    }`;
    return false;
  }
  networkState.props.value = p.data;
  networkState.stale.value = '';
  const a = await guiRequest<IpAddr[]>('GET', '/ipaddr');
  networkState.addresses.value = a.ok && Array.isArray(a.data) ? a.data : [];
  const n = await request<DeviceNames>('GET', '/device/names');
  if (n.ok && n.data) networkState.names.value = n.data;
  return true;
}
