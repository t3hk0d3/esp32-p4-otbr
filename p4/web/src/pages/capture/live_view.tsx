import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { tucked } from '../../state/tucked';
import { Button } from '../../ui/button';
import { Chip } from '../../ui/chip';
import { MessageLine } from '../../ui/message_line';
import { captureDecode, clearFilters, showNotDecrypted } from './capture_decode';
import { CaptureEnd } from './capture_end';
import { captureSession, restartAnalyzer, savePcap } from './capture_session';
import { CaptureStatus, channelText } from './capture_status';
import { FilterBar } from './filter_bar';
import { FilterHelp } from './filter_help';
import { FrameDetails } from './frame_details';
import { FrameList, IN_VIEW } from './frame_list';
import { DEFAULT_LIMITS } from './frame_window';
import { KeysDialog, openKeys } from './keys_dialog';
import styles from './live_view.module.css';
import { frames, number } from './texts';

/** The analyzer stopped: what that means for the frames, and the way to start it again. */
function AnalyzerStopped({ compact }: { compact: boolean }) {
  const { stopped, phase } = captureSession;
  const running = phase.value === 'capturing';
  const byFilter = captureDecode.stoppedByFilter.value;
  const why = byFilter
    ? 'It stopped on the filter you typed.'
    : stopped.value?.cause === 'silent'
      ? 'It stopped answering, also after it was started again.'
      : 'It could not handle one of the frames, also after it was started again.';
  return (
    <section class={styles.stopped} aria-label="Packet analyzer" data-analyzer>
      <div class={styles.stoppedHead}>
        <h2 class={styles.title} tabIndex={-1}>
          The packet analyzer stopped
        </h2>
        {!compact && <Chip tone="bad">Not decoding</Chip>}
      </div>
      {running ? (
        <p>
          {why}{' '}
          <strong>The capture is still running, and this page keeps the frames it receives.</strong>
        </p>
      ) : (
        <p>
          {byFilter ? why : 'It could not go on decoding.'} The capture has ended, and this page
          still has its frames.
        </p>
      )}
      <p>
        {byFilter
          ? 'Restarting takes a few seconds, and leaves that filter out.'
          : 'Restarting takes a few seconds and decodes everything again. If it stops again, restart it once more: it then looks for the frames it cannot handle and leaves them out. If that does not help, save the frames and open them in Wireshark.'}
      </p>
      <div class={styles.buttons}>
        <Button variant="primary" onClick={() => void restartAnalyzer()}>
          Restart analyzer
        </Button>
        {running && <Button onClick={savePcap}>Save .pcap</Button>}
        <Button onClick={openKeys}>Keys</Button>
      </div>
      <details class={styles.details}>
        <summary>Details</summary>
        <pre>{stopped.value?.reason}</pre>
      </details>
    </section>
  );
}

/**
 * What a person must know to read the list: frames that are missing, unread or not decoded yet. On a phone "More" has
 * the number of the unread ones while a capture runs.
 */
function Notes({ again, compact }: { again: boolean; compact: boolean }) {
  const { received, gone, undecoded, withheld, notDecrypted } = captureDecode.counts.value;
  const drops = captureSession.drops.value;
  const stopped = captureSession.analyzer.value === 'stopped';
  const running = captureSession.phase.value === 'capturing';
  const last = received - undecoded;
  const one = undecoded === 1;
  return (
    <>
      {again && (
        <p class={styles.muted} tabIndex={-1} data-analyzer>
          Decoding the frames again.
          {running && ' The capture goes on.'}
        </p>
      )}
      {stopped && undecoded > 0 && (
        <p class={styles.muted}>
          {last > gone
            ? `The list ends at frame ${number(last)}. The ${frames(undecoded)} after it ${one ? 'is' : 'are'} kept but not decoded yet.`
            : `The ${frames(undecoded)} on this page ${one ? 'is' : 'are'} kept but not decoded yet.`}
        </p>
      )}
      {gone > 0 && (
        <p class={styles.info}>
          {`${number(gone)} older ${gone === 1 ? 'frame has' : 'frames have'} left this page and cannot be brought back. It keeps at least the newest ${number(DEFAULT_LIMITS.keep)}, and "Save .pcap" saves only those. To keep every frame next time, choose "In a file".`}
        </p>
      )}
      {drops > 0 && (
        <p class={styles.info}>
          {`${frames(drops)} ${drops === 1 ? 'was' : 'were'} dropped, so the list has gaps.`}
        </p>
      )}
      {!stopped && withheld > 0 && (
        <p class={styles.info}>
          {withheld === 1
            ? '1 frame is not decoded, because it stopped the analyzer. "Save .pcap" has it.'
            : `${frames(withheld)} are not decoded, because one or more of them stopped the analyzer. "Save .pcap" has them.`}
        </p>
      )}
      {!stopped && !(compact && running) && notDecrypted > 0 && (
        <div class={styles.unread}>
          <p>
            {notDecrypted === 1
              ? '1 frame could not be decrypted: its key is missing, or its sender is not known yet.'
              : `${frames(notDecrypted)} could not be decrypted: their key is missing, or their sender is not known yet.`}
          </p>
          <Button onClick={showNotDecrypted}>Show them</Button>
          <Button onClick={openKeys}>Keys</Button>
        </div>
      )}
    </>
  );
}

/** The list, and in its place the reason why it is empty. */
function Frames({ compact, covered }: { compact: boolean; covered: number }) {
  const box = useRef<HTMLDivElement>(null);
  const { received, held, matched, undecoded } = captureDecode.counts.value;
  const stopped = captureSession.analyzer.value === 'stopped';
  const nothing = !stopped && matched === 0 && held > 0 && undecoded < held;
  return (
    <div ref={box} class={`${styles.frames} ${stopped ? styles.muted : ''}`}>
      <FrameList key={String(compact)} compact={compact} covered={covered} />
      {received === 0 && captureSession.phase.value === 'capturing' && (
        <p class={styles.empty}>
          {`No frames yet on channel ${channelText()}. Frames appear here as devices send them.`}
        </p>
      )}
      {nothing && (
        <div class={styles.empty}>
          <p>
            {held === 1
              ? 'The 1 frame does not match the filters.'
              : `None of the ${frames(held)} match the filters.`}
          </p>
          <Button
            onClick={() => {
              // This button goes away.
              box.current?.querySelector<HTMLElement>('[role="grid"]')?.focus();
              clearFilters();
            }}
          >
            Clear filters
          </Button>
        </div>
      )}
    </div>
  );
}

type LiveViewProps = {
  /** For a phone: a frame opens on a screen of its own, in place of this. */
  compact: boolean;
  /** Whether that screen was just closed: the focus goes back to its frame. */
  returning: boolean;
};

/** The heights of what a phone has above the row with Stop, and between that and the frames. */
type Bars = { above: number; over: number };
/** As last measured, so that the list comes back from a frame to the place where it was. */
let lastBars: Bars = { above: 0, over: 0 };

/** Measures them, on a phone. */
function useBars(box: { current: HTMLDivElement | null }, compact: boolean): Bars {
  const [bars, setBars] = useState(lastBars);
  useLayoutEffect(() => {
    if (!compact) return;
    const top = document.querySelector<HTMLElement>('[data-top]');
    const over = box.current?.querySelector<HTMLElement>('[data-over]');
    const measure = () => {
      const now = { above: top?.offsetHeight ?? 0, over: over?.offsetHeight ?? 0 };
      if (now.above === lastBars.above && now.over === lastBars.over) return;
      // A banner has come, which must be seen.
      if (now.above > lastBars.above) tucked.value = false;
      lastBars = now;
      setBars(now);
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const el of [top, over]) if (el) observer.observe(el);
    return () => observer.disconnect();
  }, [compact]);
  return compact ? bars : { above: 0, over: 0 };
}

/** A capture on this page, while it runs and after it: its status, its frames, and one of them in detail. */
export function LiveView({ compact, returning }: LiveViewProps) {
  const box = useRef<HTMLDivElement>(null);
  const { phase, analyzer, line } = captureSession;
  const running = phase.value === 'capturing';
  const stopped = analyzer.value === 'stopped';
  const { received } = captureDecode.counts.value;
  const again =
    !stopped && received > 0 && (captureDecode.reopening.value || analyzer.value === 'restarting');
  const about = stopped ? 'stopped' : again ? 'again' : 'fine';

  const find = (selector: string) => box.current?.querySelector<HTMLElement>(selector);
  const hasFocus = (element: Element | null | undefined) =>
    element?.contains(document.activeElement) ?? false;
  // Taken while rendering: what goes away takes the focus with it.
  const onAnalyzer = hasFocus(find('[data-analyzer]')) || hasFocus(find('[data-filters]'));
  const onStatus = hasFocus(find('[data-status]')?.parentElement);

  const { above, over } = useBars(box, compact);
  // What has changed is above the list.
  const shown = `${running} ${stopped}`;
  const shownBefore = useRef(shown);
  useLayoutEffect(() => {
    if (shownBefore.current !== shown) tucked.value = false;
    shownBefore.current = shown;
  }, [shown]);
  useLayoutEffect(() => find(returning ? '[role="grid"]' : '[data-status]')?.focus(), []);
  useLayoutEffect(() => {
    if (!running && onStatus) find('[data-status]')?.focus();
  }, [running]);
  useLayoutEffect(() => {
    if (!onAnalyzer || hasFocus(box.current)) return;
    const next = find('[data-analyzer]') ?? find('[data-status]');
    (next?.querySelector('h2') ?? next)?.focus();
  }, [about]);

  return (
    <div
      ref={box}
      class={styles.live}
      data-tucked={tucked.value || undefined}
      style={{ '--above': `${above}px`, '--over': `${over}px` }}
      onFocusIn={(e) => {
        if (!(e.target as Element).closest(IN_VIEW)) tucked.value = false;
      }}
    >
      {stopped && !compact && <AnalyzerStopped compact={false} />}
      <section class={styles.panel} aria-label="Frames">
        {running ? <CaptureStatus compact={compact} /> : <CaptureEnd />}
        <div class={styles.over} data-over>
          {stopped && compact && <AnalyzerStopped compact />}
          <MessageLine text={line.value?.text ?? ''} tone={line.value?.error ? 'error' : 'plain'} />
          <Notes again={again} compact={compact} />
          {(running || received > 0) && !stopped && (
            <div data-filters>
              <FilterBar compact={compact} />
            </div>
          )}
        </div>
        {(running || received > 0) && (
          <>
            <Frames compact={compact} covered={above + over} />
            {!compact && <FrameDetails />}
          </>
        )}
      </section>
      <KeysDialog />
      <FilterHelp />
    </div>
  );
}
