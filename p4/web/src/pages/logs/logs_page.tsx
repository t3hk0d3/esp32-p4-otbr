import { useEffect, useId, useRef, useState } from 'preact/hooks';
import type { DeviceLogging } from '../../api/types';
import { Button } from '../../ui/button';
import { Chip } from '../../ui/chip';
import { Fold } from '../../ui/fold';
import { MessageLine } from '../../ui/message_line';
import { LiveView } from './live_view';
import {
  COMPONENTS_MAX,
  channelStatus,
  componentLevels,
  levelName,
  levelsUpTo,
  summaryChannels,
  summaryComponents,
  TAG_MAX,
  TARGET_HELP,
  TARGET_HINT,
  tagValid,
  targetValid,
  withComponent,
  withoutComponent,
} from './logic';
import styles from './logs_page.module.css';
import { editComponents, loadSettings, note, putSettings, reply } from './settings_store';

const BAD_TAG = `A component is the log tag: up to ${TAG_MAX} characters, no spaces or quotes.`;
const TOO_MANY = `Up to ${COMPONENTS_MAX} components can have their own level.`;

function LevelSelect({
  label,
  levels,
  value,
  onChange,
}: {
  label: string;
  levels: string[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange((e.currentTarget as HTMLSelectElement).value)}
    >
      {levels.map((l) => (
        <option key={l} value={l}>
          {levelName(l)}
        </option>
      ))}
    </select>
  );
}

function SyslogTarget({ stored, reply }: { stored: string; reply: DeviceLogging }) {
  const ref = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(stored);
  // The board's value, unless the person is typing in the field.
  useEffect(() => {
    if (document.activeElement !== ref.current) setText(stored);
  }, [stored, reply]);
  const value = text.trim();
  const invalid = value !== '' && !targetValid(value);
  return (
    <div class={styles.target}>
      <input
        ref={ref}
        type="text"
        placeholder="host[:port]"
        aria-label="Syslog target"
        aria-describedby="sys-hint"
        aria-invalid={invalid ? 'true' : 'false'}
        value={text}
        onInput={(e) => setText((e.currentTarget as HTMLInputElement).value)}
        onChange={() => {
          if (!invalid) void putSettings(() => ({ channels: { syslog: { target: value } } }));
        }}
      />
      <span id="sys-hint" class={invalid ? styles.bad : styles.hint}>
        {invalid ? TARGET_HELP : TARGET_HINT}
      </span>
    </div>
  );
}

function Channels({ r }: { r: DeviceLogging }) {
  const levels = levelsUpTo(r.max_level);
  const put = (name: string, level: string) =>
    void putSettings(() => ({ channels: { [name]: { level } } }));
  const rows: { id: 'uart' | 'jtag' | 'syslog'; name: string; where: preact.ComponentChildren }[] =
    [
      { id: 'uart', name: 'UART', where: 'CH343 USB-UART, 115200 baud' },
      { id: 'jtag', name: 'USB-JTAG', where: 'header pins 27/28 (GPIO24/25)' },
      {
        id: 'syslog',
        name: 'Syslog',
        where: <SyslogTarget stored={r.channels.syslog.target} reply={r} />,
      },
    ];
  return (
    <div class={styles.scroll}>
      <table class={styles.table}>
        <thead>
          <tr>
            <th scope="col">Channel</th>
            <th scope="col">Level</th>
            <th scope="col">Where</th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const pill = channelStatus(row.id, r);
            return (
              <tr key={row.id}>
                <th scope="row">{row.name}</th>
                <td>
                  <LevelSelect
                    label={`${row.name} level`}
                    levels={levels}
                    value={r.channels[row.id].level}
                    onChange={(v) => put(row.id, v)}
                  />
                </td>
                <td>{row.where}</td>
                <td>
                  <Chip tone={pill.tone}>{pill.text}</Chip>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Components({ r }: { r: DeviceLogging }) {
  const listId = useId();
  const all = levelsUpTo(r.max_level);
  const [tag, setTag] = useState('');
  const [level, setLevel] = useState(all.includes('debug') ? 'debug' : (all.at(-1) ?? 'info'));
  useEffect(() => {
    if (!all.includes(level)) setLevel(all.includes('debug') ? 'debug' : (all.at(-1) ?? 'info'));
  }, [all.length]);
  const overrides = Object.keys(r.components).filter((t) => t !== '*');
  const suggestions = r.known_tags.filter((t) => !(t in r.components));

  const add = () => {
    const t = tag.trim();
    if (!tagValid(t)) {
      note.value = { text: BAD_TAG, tone: 'error' };
      return;
    }
    if (!(t in r.components) && Object.keys(r.components).length > COMPONENTS_MAX) {
      note.value = { text: TOO_MANY, tone: 'error' };
      return;
    }
    note.value = { text: '', tone: 'plain' };
    setTag('');
    void editComponents((c) => withComponent(c, t, level));
  };

  return (
    <>
      <div class={styles.scroll}>
        <table class={styles.table}>
          <thead>
            <tr>
              <th scope="col">Component (log tag)</th>
              <th scope="col">Level</th>
              <th scope="col">
                <span class="visually-hidden">Remove</span>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">
                <em>everything else</em>
              </th>
              <td>
                <LevelSelect
                  label="Level of everything else"
                  levels={componentLevels('*', r.max_level)}
                  value={r.components['*'] ?? 'info'}
                  onChange={(v) => void editComponents((c) => withComponent(c, '*', v))}
                />
              </td>
              <td />
            </tr>
            {overrides.map((t) => (
              <tr key={t}>
                <th scope="row">
                  <code>{t}</code>
                </th>
                <td>
                  <LevelSelect
                    label={`Level of ${t}`}
                    levels={componentLevels(t, r.max_level)}
                    value={r.components[t] ?? ''}
                    onChange={(v) => void editComponents((c) => withComponent(c, t, v))}
                  />
                </td>
                <td>
                  <button
                    type="button"
                    class={styles.remove}
                    title="Back to everything else"
                    aria-label={`Remove ${t}`}
                    onClick={() => void editComponents((c) => withoutComponent(c, t))}
                  >
                    ✕
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div class={styles.add}>
        <input
          type="text"
          placeholder="add a component..."
          list={listId}
          aria-label="Component to add"
          value={tag}
          onInput={(e) => setTag((e.currentTarget as HTMLInputElement).value)}
        />
        <datalist id={listId}>
          {suggestions.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
        <LevelSelect
          label="Level of the new component"
          levels={all}
          value={level}
          onChange={setLevel}
        />
        <Button onClick={add}>Add</Button>
      </div>
      <p class={styles.hint}>
        Suggestions are the tags the board has logged since boot. Up to {COMPONENTS_MAX} components.
      </p>
      {all.length < 6 && (
        <p class={styles.hint}>
          {`This firmware logs up to ${levelName(r.max_level)}; Debug and Verbose need a test build.`}
        </p>
      )}
    </>
  );
}

/**
 * Logs: where the board's log goes, how much of it, and a live view. Reads /device/logging once; every change applies
 * at once (no Save button). Works with the radio in fault and with Thread stopped: it calls only /device/logging.
 */
export function LogsPage() {
  useEffect(() => {
    void loadSettings();
  }, []);
  const [openChannels, setOpenChannels] = useState(false);
  const [openComponents, setOpenComponents] = useState(false);
  const r = reply.value;
  const n = note.value;

  return (
    <div class={styles.page}>
      <h1 class={styles.title}>Logs</h1>
      <p class={styles.lead}>
        Where the board's log goes, how much of it, and a live view. A line goes out on a channel
        only if it passes both its component's level and the channel's level.
      </p>
      <MessageLine text={n.text} tone={n.tone} />
      <div class={styles.card}>
        <Fold
          title="Channels"
          summary={r ? summaryChannels(r.channels) : '-'}
          open={openChannels}
          onToggle={() => setOpenChannels(!openChannels)}
        >
          {r && <Channels r={r} />}
        </Fold>
      </div>
      <div class={styles.card}>
        <Fold
          title="Components"
          summary={r ? summaryComponents(r.components) : '-'}
          open={openComponents}
          onToggle={() => setOpenComponents(!openComponents)}
        >
          {r && <Components r={r} />}
        </Fold>
      </div>
      <LiveView maxLevel={r?.max_level ?? null} />
    </div>
  );
}
