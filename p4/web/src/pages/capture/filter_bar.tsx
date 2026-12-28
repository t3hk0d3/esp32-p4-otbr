import { useEffect, useId, useRef, useState } from 'preact/hooks';
import { Button } from '../../ui/button';
import { Icon } from '../../ui/icons';
import {
  captureDecode,
  FILTER_STOPPED,
  setFilter,
  setFollowing,
  toggleQuick,
} from './capture_decode';
import { captureSession } from './capture_session';
import styles from './filter_bar.module.css';
import { openFilterHelp } from './filter_help';
import { QUICK_FILTERS } from './filters';
import { MoreSheet } from './more_sheet';
import { frames, number } from './texts';

const TYPING_PAUSE_MS = 400;

/** The typed filter, which applies when typing pauses, on Enter, and when the field is left. */
function FilterField({ hint }: { hint: string }) {
  const id = useId();
  const applied = captureDecode.filterText.value;
  const problem = captureDecode.filterProblem.value;
  const [text, setText] = useState(applied);
  /** Whether a problem is read out: not while a person is still typing. */
  const [announced, setAnnounced] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Changed elsewhere, as by "Clear filters".
  useEffect(() => setText(applied), [applied]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const apply = (value: string) => {
    clearTimeout(timer.current);
    if (value !== captureDecode.filterText.peek()) setFilter(value);
  };
  const done = () => {
    apply(text);
    setAnnounced(true);
  };
  const clear = () => {
    setText('');
    setAnnounced(false);
    apply('');
    input.current?.focus();
  };
  const before = captureDecode.appliedText.value;
  const shown = before
    ? `The list still shows the frames for "${before}".`
    : 'The list is shown without it.';
  const message =
    problem === null
      ? ''
      : problem === FILTER_STOPPED
        ? [problem, before && shown].filter(Boolean).join(' ')
        : `Not a valid filter: ${problem.replace(/\.?$/, '.')} ${shown} "Filter help" has examples.`;

  return (
    <form
      class={styles.form}
      onSubmit={(e) => {
        e.preventDefault();
        done();
      }}
    >
      <div class={styles.field}>
        <input
          ref={input}
          class={styles.input}
          type="text"
          aria-label="Filter"
          placeholder={hint}
          autocomplete="off"
          autocapitalize="off"
          spellcheck={false}
          value={text}
          aria-invalid={problem === null ? undefined : 'true'}
          aria-describedby={problem === null ? undefined : id}
          onInput={(e) => {
            const { value } = e.currentTarget;
            setText(value);
            setAnnounced(false);
            clearTimeout(timer.current);
            timer.current = setTimeout(() => apply(value), TYPING_PAUSE_MS);
          }}
          onBlur={done}
        />
        {text !== '' && (
          <button
            type="button"
            class={styles.clear}
            aria-label="Clear filter"
            title="Clear filter"
            // The field keeps the focus: leaving it would apply the text first.
            onMouseDown={(e) => e.preventDefault()}
            onClick={clear}
          >
            <Icon name="close" size={16} />
          </button>
        )}
      </div>
      {message && (
        <p id={id} class={styles.problem}>
          {message}
        </p>
      )}
      <span class="visually-hidden" role="status">
        {announced ? message : ''}
      </span>
    </form>
  );
}

/** What the list shows of the frames on the page, and whether it follows the new ones. */
export function FilterBar({ compact }: { compact: boolean }) {
  const { quick, counts, following } = captureDecode;
  const { matched, held } = counts.value;
  const follow = following.value;
  const capturing = captureSession.phase.value === 'capturing';
  const help = (
    <Button aria-haspopup="dialog" onClick={openFilterHelp}>
      Filter help
    </Button>
  );
  return (
    <div class={`${styles.bar} ${compact ? styles.compact : ''}`}>
      <div class={styles.typed}>
        <FilterField hint={`Filter, for example ${compact ? 'mle' : 'mle or coap'}`} />
        {compact && (capturing ? <MoreSheet /> : help)}
        {!compact && (
          <>
            {help}
            {capturing && (
              <Button onClick={() => setFollowing(!follow)}>
                {follow ? 'Pause list' : 'Follow new frames'}
              </Button>
            )}
          </>
        )}
      </div>
      <div class={styles.kinds}>
        <div class={styles.quick}>
          {QUICK_FILTERS.map((filter) => (
            <button
              key={filter.id}
              type="button"
              class={styles.chip}
              aria-pressed={quick.value.has(filter.id) ? 'true' : 'false'}
              onClick={() => toggleQuick(filter.id)}
            >
              {filter.label}
            </button>
          ))}
        </div>
        <span class={styles.count}>
          {number(matched)} of {frames(held)}
        </span>
      </div>
    </div>
  );
}
