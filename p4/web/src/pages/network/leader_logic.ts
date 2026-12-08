import type { DeviceThread, NodeInfo } from '../../api/types';

// The Leader section: this board's leader weight against the current leader's. Ported from LeaderLogic
// (static/leader.js) with today's texts.

const SCALE_MIN = 48;
const SCALE_MAX = 96;
/** OpenThread's limit of the adjustment, either way. */
export const ADJUSTMENT_MAX = 16;

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** "+8", "0", or "−3" with a real minus sign. */
export function signed(n: number): string {
  if (n > 0) return `+${n}`;
  return n < 0 ? `−${-n}` : '0';
}

/** Where a weight sits on the 48 to 96 scale, in percent. */
export function markerPct(weight: number): number {
  return Math.min(100, Math.max(0, ((weight - SCALE_MIN) / (SCALE_MAX - SCALE_MIN)) * 100));
}

/** Who leads: "this board", the router by its RLOC16, or "the current leader". */
export function leaderName(node: NodeInfo | null): string {
  if (node?.state === 'leader') return 'this board';
  const id = node?.leaderData?.leaderRouterId;
  return isNum(id) ? `router 0x${(id * 1024).toString(16).padStart(4, '0')}` : 'the current leader';
}

export type LeaderView = {
  /** The role, or "—" while it is not known. */
  role: string;
  ownWeight: number | null;
  /** null whenever the comparison is not shown. */
  leaderWeight: number | null;
  base: number | null;
  /** The stored adjustment. */
  adjustment: number;
  /** "65 base · +8 adjustment", or '' without a weight. */
  breakdown: string;
  who: string;
  /** Both weights are known and the board is attached. */
  shown: boolean;
  markOwn: number | null;
  markLeader: number | null;
  /** The slider's label, with the would-be weight while the value is not saved. */
  label: string;
  sliderValue: number;
  verdict: string;
  verdictTone: 'good' | 'warn' | 'bad' | '';
  /** Why Become leader is off, or what it does. */
  hint: string;
  canBecome: boolean;
  /** The slider holds a value that is not saved. */
  dirty: boolean;
};

/**
 * What the Leader section shows for the last /device/thread and /node answers (null when a read failed) and the
 * slider's unsaved value.
 */
export function leaderView(
  thread: DeviceThread | null,
  node: NodeInfo | null,
  pending: number | null,
): LeaderView {
  const adjustment = isNum(thread?.leader_weight_adjustment) ? thread.leader_weight_adjustment : 0;
  const ownWeight = isNum(thread?.leader_weight) ? thread.leader_weight : null;
  const base =
    ownWeight === null
      ? null
      : isNum(thread?.leader_weight_base)
        ? thread.leader_weight_base
        : ownWeight - adjustment;
  const state = typeof node?.state === 'string' ? node.state : null;
  const attached = state === 'child' || state === 'router' || state === 'leader';
  const isLeader = state === 'leader';
  const partition = node?.leaderData?.weighting;
  const rawLeader = isNum(partition) ? partition : isLeader ? ownWeight : null;
  const shown = ownWeight !== null && attached && rawLeader !== null;
  const leaderWeight = shown ? rawLeader : null;
  const dirty = thread !== null && isNum(pending) && pending !== adjustment;
  const sliderValue = isNum(pending) ? pending : adjustment;

  let label = `Weight adjustment: ${signed(sliderValue)}`;
  if (dirty)
    label += base !== null ? `  (weight ${base + sliderValue}, not saved)` : '  (not saved)';

  let verdict = '';
  let verdictTone: LeaderView['verdictTone'] = '';
  if (shown && ownWeight !== null && leaderWeight !== null) {
    if (isLeader) [verdict, verdictTone] = ['This board is the leader.', 'good'];
    else if (ownWeight > leaderWeight)
      [verdict, verdictTone] = ['Higher than the leader: this board wins the next merge.', 'good'];
    else if (ownWeight === leaderWeight)
      [verdict, verdictTone] = [
        'Equal: the next merge is decided by the random partition ID.',
        'warn',
      ];
    else [verdict, verdictTone] = ['Lower than the leader: the leader keeps the role.', 'bad'];
  }

  let hint: string;
  let canBecome = false;
  if (node === null)
    hint =
      ownWeight !== null ? 'Could not read the Thread state just now.' : 'Thread is not running.';
  else if (!attached) hint = 'This board is not attached to a Thread network.';
  else if (!shown || ownWeight === null || leaderWeight === null || base === null)
    hint = 'The weights could not be read just now.';
  else if (isLeader) hint = 'Already the leader.';
  else if (dirty) hint = 'Save the adjustment first.';
  else if (leaderWeight > base + ADJUSTMENT_MAX)
    hint = `The leader’s weight ${leaderWeight} is above the most this board can reach (${base + ADJUSTMENT_MAX}).`;
  else if (ownWeight <= leaderWeight)
    hint = `Needs a weight above ${leaderWeight} (the leader’s). Raise the adjustment to ${signed(leaderWeight - base + 1)} or more.`;
  else {
    hint = 'Takes over now. The mesh reattaches for a few seconds.';
    canBecome = true;
  }

  return {
    role: state ?? '—',
    ownWeight,
    leaderWeight,
    base,
    adjustment,
    breakdown:
      ownWeight !== null && base !== null ? `${base} base · ${signed(adjustment)} adjustment` : '',
    who: leaderName(node),
    shown,
    markOwn: shown && ownWeight !== null ? markerPct(ownWeight) : null,
    markLeader: leaderWeight !== null ? markerPct(leaderWeight) : null,
    label,
    sliderValue,
    verdict,
    verdictTone,
    hint,
    canBecome,
    dirty,
  };
}
