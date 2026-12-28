import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Button } from '../../ui/button';
import { Icon } from '../../ui/icons';
import { type Selected, selectFrame, selectNeighbour } from './capture_decode';
import { StateChip } from './capture_status';
import { FrameBytes } from './frame_bytes';
import { FrameState, useField } from './frame_details';
import { FrameFields } from './frame_fields';
import { closeFrame } from './leave_guard';
import { PacketFilters } from './packet_filter_dialog';
import styles from './phone_view.module.css';
import { TabRow } from './tab_row';

const FIELDS = 0;
const BYTES = 1;

/** One frame on a screen of its own, in place of the list. */
export function PhoneFrame({ frame }: { frame: Selected }) {
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const tabs = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState(FIELDS);
  /** Whether "Previous" or "Next" led here: the focus stays on them, so the title is read out. */
  const [stepped, setStepped] = useState(false);
  const { number, row, view, hasPrevious, hasNext } = frame;
  const [field, chooseField] = useField(view);
  const title = row
    ? [number, row.protocol, row.info].filter(Boolean).join(' ')
    : `Frame ${number}`;

  useLayoutEffect(() => heading.current?.focus(), []);

  const step = (name: string, by: number, possible: boolean) => (
    <Button
      aria-disabled={!possible}
      onClick={() => {
        if (!possible) return;
        setStepped(true);
        selectNeighbour(by);
      }}
    >
      {name}
    </Button>
  );

  return (
    <section class={styles.frame} aria-label="Frame">
      <div class={styles.top}>
        <button type="button" class={styles.back} onClick={closeFrame}>
          <Icon name="back" />
          All frames
        </button>
        <StateChip compact />
      </div>
      <h2 ref={heading} class={styles.title} tabIndex={-1}>
        {title}
      </h2>
      {row && (
        <div class={styles.about}>
          <p>{[row.source, row.destination].filter(Boolean).join(' → ')}</p>
          <p>{[row.rssi, `${row.time.toFixed(3)} s`].filter(Boolean).join(', ')}</p>
        </div>
      )}
      <div class={styles.filter}>
        <PacketFilters frame={frame} field={field} onApplied={closeFrame} />
      </div>
      <FrameState frame={frame} />
      {view && (
        <>
          <div ref={tabs}>
            <TabRow
              id={id}
              label="Parts of the frame"
              names={['Fields', 'Bytes']}
              index={tab}
              onChoose={setTab}
              class={styles.tabs}
              tabClass={styles.tab}
            />
          </div>
          <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-tab-${tab}`}>
            {tab === FIELDS ? (
              <FrameFields
                key={view.number}
                view={view}
                selected={field}
                onSelect={chooseField}
                onReference={(other) => {
                  setStepped(false);
                  heading.current?.focus();
                  selectFrame(other);
                }}
                onFiltered={closeFrame}
                onBytes={() => {
                  setTab(BYTES);
                  // The pressed button goes away with the fields.
                  tabs.current?.querySelectorAll<HTMLElement>('[role="tab"]')[BYTES]?.focus();
                }}
              />
            ) : (
              <FrameBytes key={view.number} view={view} selected={field} perRow={8} />
            )}
          </div>
        </>
      )}
      <div class={styles.steps}>
        {step('Previous', -1, hasPrevious)}
        {step('Next', 1, hasNext)}
      </div>
      <div class="visually-hidden" role="status" aria-live="polite" data-testid="frame-announcer">
        {stepped && row ? title : ''}
      </div>
    </section>
  );
}
