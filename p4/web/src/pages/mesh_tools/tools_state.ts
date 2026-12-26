import { signal } from '@preact/signals';
import { type ApiResult, request } from '../../api/client';
import { guiRequest, threadErrorMessage } from '../../api/thread';
import type { CommissionerState, IpAddr, PingResult } from '../../api/types';
import { isIpv6Address, prefixProblem } from '../../lib/ipv6';
import { unlockedMs, whenUnlocked } from '../../state/lock';
import { checkPskd, pingDroppedText, pingRequest } from './logic';

// The Mesh tools page's state and actions. Module state: leaving the page keeps each section's result (a ping that is
// still running shows its result when it arrives). Each action has its own busy flag; none takes the board-wide lock,
// because none of them changes what another page does.

const CHANGE_TIMEOUT_MS = 10000;
const COMMISSIONER_EVERY_MS = 500;
const COMMISSIONER_MAX_MS = 10000;
/** How long a device code stays valid, in seconds. */
const JOINER_TIMEOUT_S = 120;

export type Line = { text: string; tone: 'plain' | 'error' };
const NO_LINE: Line = { text: '', tone: 'plain' };
const plain = (text: string): Line => ({ text, tone: 'plain' });
const failed = (text: string): Line => ({ text, tone: 'error' });

export const toolsState = {
  /** GET /node/commissioner/state; null before the first answer and after a failed read. */
  commissioner: signal<CommissionerState | null>(null),
  /** How many device codes wait at the commissioner. */
  joiners: signal(0),
  /** The joiner credential as typed: emptied after a success and on leaving the page. */
  pskd: signal(''),
  commissionLine: signal<Line>(NO_LINE),
  commissionBusy: signal(false),

  addresses: signal<IpAddr[] | null>(null),
  /** Why the address list could not be read; '' after a good read. */
  addressesProblem: signal(''),
  addressesLoading: signal(false),
  addressText: signal(''),
  addressLine: signal<Line>(NO_LINE),
  addressBusy: signal(false),

  prefixText: signal(''),
  defaultRoute: signal(true),
  prefixLine: signal<Line>(NO_LINE),
  prefixBusy: signal(false),

  pingAddress: signal(''),
  pingCount: signal('4'),
  pingSize: signal('32'),
  pingResult: signal<PingResult | null>(null),
  pingLine: signal<Line>(NO_LINE),
  pingBusy: signal(false),
};

/** Back to the state before the first load. */
export function resetTools(): void {
  const s = toolsState;
  s.commissioner.value = null;
  s.joiners.value = 0;
  s.pskd.value = '';
  s.addresses.value = null;
  s.addressesProblem.value = '';
  s.addressText.value = '';
  s.prefixText.value = '';
  s.defaultRoute.value = true;
  s.pingAddress.value = '';
  s.pingCount.value = '4';
  s.pingSize.value = '32';
  s.pingResult.value = null;
  for (const line of [s.commissionLine, s.addressLine, s.prefixLine, s.pingLine])
    line.value = NO_LINE;
  for (const busy of [
    s.commissionBusy,
    s.addressesLoading,
    s.addressBusy,
    s.prefixBusy,
    s.pingBusy,
  ])
    busy.value = false;
}

type Failure = Extract<ApiResult<unknown>, { ok: false }>;

/** A Thread web GUI refusal: the board's message for an OpenThread error, else what the status means. */
const guiFailure = (r: Failure, fallback: string) =>
  r.status === 200 ? r.detail || fallback : threadErrorMessage(r);

// ---- Commission a device -------------------------------------------------------------------------------------------

async function readCommissioner(): Promise<CommissionerState | null> {
  const r = await request<CommissionerState>('GET', '/node/commissioner/state');
  return r.ok && typeof r.data === 'string' ? r.data : null;
}

/** Reads the commissioner's state, and its waiting device codes while it is active; true when the state was read. */
export async function loadCommissioner(): Promise<boolean> {
  const state = await readCommissioner();
  toolsState.commissioner.value = state;
  if (state !== 'active') {
    toolsState.joiners.value = 0;
    return state !== null;
  }
  const j = await request<unknown[]>('GET', '/node/commissioner/joiner');
  toolsState.joiners.value = j.ok && Array.isArray(j.data) ? j.data.length : 0;
  return true;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** What a refused commissioner call means: its 409 is OpenThread refusing the change in its current state. */
function commissionerFailure(r: Failure, what: 'start' | 'stop' | 'joiner'): string {
  if (r.status === 409 && what !== 'joiner')
    return `The commissioner could not ${what}: the Thread stack refused it in its current state.`;
  if (r.status === 409) return 'The commissioner is not running any more. Try again.';
  if (r.status === 507) return 'The commissioner has no room for another device code.';
  if (r.status === 400) return 'The board refused this device code.';
  return threadErrorMessage(r);
}

/**
 * Lets a device with the typed PSKd join for two minutes: starts the commissioner when it is off, waits until it is
 * active, then adds the code for any device.
 */
export async function startJoiner(): Promise<void> {
  const s = toolsState;
  if (s.commissionBusy.value) return;
  const problem = checkPskd(s.pskd.value);
  if (problem) {
    s.commissionLine.value = failed(problem);
    return;
  }
  const pskd = s.pskd.value.trim().toUpperCase();
  s.commissionBusy.value = true;
  s.commissionLine.value = plain('Starting...');
  try {
    let state = await readCommissioner();
    if (state !== 'active') {
      const on = await request('PUT', '/node/commissioner/state', {
        body: 'enable',
        timeoutMs: CHANGE_TIMEOUT_MS,
      });
      if (!on.ok) {
        s.commissionLine.value = failed(commissionerFailure(on, 'start'));
        return;
      }
      const startedAt = unlockedMs();
      for (;;) {
        state = await readCommissioner();
        s.commissioner.value = state;
        if (state === 'active') break;
        if (unlockedMs() - startedAt >= COMMISSIONER_MAX_MS) {
          s.commissionLine.value = failed('The commissioner did not start.');
          return;
        }
        await sleep(COMMISSIONER_EVERY_MS);
        await whenUnlocked();
      }
    }
    const added = await request('POST', '/node/commissioner/joiner', {
      body: { pskd, timeout: JOINER_TIMEOUT_S, joinerId: '*' },
      timeoutMs: CHANGE_TIMEOUT_MS,
    });
    if (!added.ok) {
      s.commissionLine.value = failed(commissionerFailure(added, 'joiner'));
      return;
    }
    s.pskd.value = '';
    s.commissionLine.value = plain(
      'A device with this code can join for the next 2 minutes. Start joining on the device; the device itself reports whether it joined.',
    );
  } finally {
    s.commissionBusy.value = false;
    await loadCommissioner();
  }
}

/** Stops the commissioner; its waiting device codes go with it. */
export async function stopCommissioner(): Promise<void> {
  const s = toolsState;
  if (s.commissionBusy.value) return;
  s.commissionBusy.value = true;
  try {
    const r = await request('PUT', '/node/commissioner/state', {
      body: 'disable',
      timeoutMs: CHANGE_TIMEOUT_MS,
    });
    s.commissionLine.value = r.ok
      ? plain('Commissioner stopped.')
      : failed(commissionerFailure(r, 'stop'));
  } finally {
    s.commissionBusy.value = false;
    await loadCommissioner();
  }
}

// ---- Thread addresses ----------------------------------------------------------------------------------------------

/** Reads the Thread interface's addresses. A refusal says why instead of showing an empty list. */
export async function loadAddresses(): Promise<void> {
  const s = toolsState;
  s.addressesLoading.value = true;
  try {
    const r = await guiRequest<IpAddr[]>('GET', '/ipaddr');
    if (r.ok && Array.isArray(r.data)) {
      s.addresses.value = r.data;
      s.addressesProblem.value = '';
    } else {
      s.addressesProblem.value = `The addresses could not be read: ${
        r.ok ? 'the board sent no list.' : guiFailure(r, 'the board refused the request.')
      }`;
    }
  } finally {
    s.addressesLoading.value = false;
  }
}

/** Adds the typed address to the Thread interface (prefix length 64). */
export async function addAddress(): Promise<void> {
  const s = toolsState;
  if (s.addressBusy.value) return;
  const address = s.addressText.value.trim();
  if (!isIpv6Address(address)) {
    s.addressLine.value = failed('Enter an IPv6 address, for example 2001::dead:beef:cafe.');
    return;
  }
  s.addressBusy.value = true;
  s.addressLine.value = plain('Adding...');
  try {
    const r = await guiRequest('POST', '/add_ipaddr', {
      body: { address },
      timeoutMs: CHANGE_TIMEOUT_MS,
    });
    if (!r.ok) {
      s.addressLine.value = failed(guiFailure(r, 'Failed to add address'));
      return;
    }
    s.addressText.value = '';
    s.addressLine.value = plain('Address added');
    await loadAddresses();
  } finally {
    s.addressBusy.value = false;
  }
}

/** Removes a manually added address. */
export async function removeAddress(address: string): Promise<void> {
  const s = toolsState;
  if (s.addressBusy.value) return;
  s.addressBusy.value = true;
  try {
    const r = await guiRequest('POST', '/delete_ipaddr', {
      body: { address },
      timeoutMs: CHANGE_TIMEOUT_MS,
    });
    if (!r.ok) {
      s.addressLine.value = failed(guiFailure(r, 'Failed to remove address'));
      return;
    }
    s.addressLine.value = plain('Address removed');
    await loadAddresses();
  } finally {
    s.addressBusy.value = false;
  }
}

// ---- On-mesh prefix ------------------------------------------------------------------------------------------------

async function changePrefix(
  path: '/add_prefix' | '/delete_prefix',
  body: (prefix: string) => object,
  texts: { doing: string; done: string; fallback: string },
): Promise<void> {
  const s = toolsState;
  if (s.prefixBusy.value) return;
  // Checked here, not only by the board: it appends "/64" to what it gets with little room to spare.
  const problem = prefixProblem(s.prefixText.value);
  if (problem) {
    s.prefixLine.value = failed(problem);
    return;
  }
  s.prefixBusy.value = true;
  s.prefixLine.value = plain(texts.doing);
  try {
    const r = await guiRequest('POST', path, {
      body: body(s.prefixText.value.trim()),
      timeoutMs: CHANGE_TIMEOUT_MS,
    });
    if (!r.ok) {
      s.prefixLine.value = failed(guiFailure(r, texts.fallback));
      return;
    }
    s.prefixLine.value = plain(texts.done);
    // A new prefix brings a SLAAC address, a deleted one takes its address away.
    await loadAddresses();
  } finally {
    s.prefixBusy.value = false;
  }
}

/** Adds the typed prefix as an on-mesh prefix of the Thread network. */
export function addPrefix(): Promise<void> {
  const defaultRoute = toolsState.defaultRoute.value;
  return changePrefix('/add_prefix', (prefix) => ({ prefix, defaultRoute }), {
    doing: 'Adding prefix...',
    done: 'Prefix added',
    fallback: 'Add failed',
  });
}

/** Deletes the typed on-mesh prefix. */
export function deletePrefix(): Promise<void> {
  return changePrefix('/delete_prefix', (prefix) => ({ prefix }), {
    doing: 'Deleting prefix...',
    done: 'Prefix deleted',
    fallback: 'Delete failed',
  });
}

// ---- Ping ----------------------------------------------------------------------------------------------------------

/** Pings the typed address from the board. The board answers once, when the ping has ended. */
export async function ping(): Promise<void> {
  const s = toolsState;
  if (s.pingBusy.value) return;
  const req = pingRequest(s.pingAddress.value, s.pingCount.value, s.pingSize.value);
  if (!req.ok) {
    s.pingLine.value = failed(req.problem);
    return;
  }
  s.pingBusy.value = true;
  s.pingResult.value = null;
  s.pingLine.value = plain(`Sending ${req.body.count} ping(s) to ${req.body.address}...`);
  try {
    const r = await guiRequest<PingResult>('POST', '/ping', {
      body: req.body,
      timeoutMs: req.timeoutMs,
    });
    if (r.ok && r.data) {
      s.pingResult.value = r.data;
      s.pingLine.value = plain('Completed');
    } else if (!r.ok && r.status === 0) {
      s.pingLine.value = failed(pingDroppedText);
    } else {
      s.pingLine.value = failed(r.ok ? 'Ping failed' : guiFailure(r, 'Ping failed'));
    }
  } finally {
    s.pingBusy.value = false;
  }
}
