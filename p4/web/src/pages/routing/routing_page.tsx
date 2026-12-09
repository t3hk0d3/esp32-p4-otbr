import { status } from '../../state/board';
import { operation } from '../../state/operation';
import { usePagePoller } from '../../state/use_page_poller';
import { ActionBar } from '../../ui/action_bar';
import { MessageLine } from '../../ui/message_line';
import { type PageSection, PageSections } from '../../ui/page_sections';
import { ThreadGate } from '../../ui/thread_gate';
import { BgpPanel } from './bgp_panel';
import { dirtyCount, visibleSections } from './logic';
import { MethodPanel } from './method_panel';
import { OmrPanel } from './omr_panel';
import { RipngPanel } from './ripng_panel';
import styles from './routing_page.module.css';
import { discard, loadRouting, routingState, save } from './routing_state';

const POLL_MS = 5000;

/**
 * Routing: how your router learns to reach the Thread mesh (DHCPv6 PD, RIPng, BGP or nothing), and which OMR prefix
 * the mesh uses. Reads /device/routing every 5 s; the prefix delegation client comes from the board store's status.
 */
export function RoutingPage() {
  usePagePoller(loadRouting, POLL_MS);
  const state = routingState.routing.value;
  const saved = routingState.saved.value;
  const draft = routingState.draft.value;
  const errors = routingState.errors.value;
  const line = routingState.line.value;
  const stale = routingState.stale.value;
  const busy = operation.value !== null;

  const sections: PageSection[] = [];
  let dirty = 0;
  if (state && saved && draft) {
    dirty = dirtyCount(saved, draft);
    const show = visibleSections(draft);
    sections.push(
      {
        id: 'method',
        title: 'How your router reaches the mesh',
        content: (
          <MethodPanel
            state={state}
            draft={draft}
            pd={status.value?.pd}
            error={errors.method}
            disabled={busy}
          />
        ),
        attention: errors.method !== undefined,
      },
      {
        id: 'omr',
        title: 'OMR prefix',
        content: (
          <OmrPanel state={state} saved={saved} draft={draft} error={errors.omr} disabled={busy} />
        ),
        attention: errors.omr !== undefined,
      },
    );
    if (show.bgp)
      sections.push({
        id: 'bgp',
        title: 'BGP',
        content: <BgpPanel state={state} draft={draft} errors={errors} disabled={busy} />,
        attention: ['asn', 'routerid', 'hold', 'peers'].some((k) => k in errors),
      });
    if (show.ripng)
      sections.push({ id: 'ripng', title: 'RIPng', content: <RipngPanel state={state} /> });
  }

  return (
    <div class={styles.page}>
      <h1 class={styles.title}>Routing</h1>
      <p class={styles.lead}>
        Which IPv6 prefixes the Thread mesh uses, and how your router learns to reach them. Changes
        apply when you press Save: no reboot, no trial.
      </p>
      {/* The gate line sits above the form: routing keeps answering after a radio fault. */}
      <ThreadGate level="radio">{null}</ThreadGate>
      {stale && (
        <p class={styles.warn} role="status">
          {stale}
        </p>
      )}
      {sections.length > 0 && <PageSections sections={sections} />}
      <div data-testid="routing-line">
        <MessageLine text={line.text} tone={line.tone} />
      </div>
      {dirty > 0 && (
        <ActionBar
          text={`${dirty} unsaved ${dirty === 1 ? 'change' : 'changes'}`}
          disabled={busy}
          secondary={{ label: 'Discard changes', onClick: discard }}
          primary={{ label: 'Save', onClick: () => void save() }}
        />
      )}
    </div>
  );
}
