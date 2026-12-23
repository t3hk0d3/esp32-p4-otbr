import { useId } from 'preact/hooks';
import { Chip } from '../../ui/chip';
import { CopyAddress } from '../../ui/copy_address';
import { Panel } from '../../ui/panel';
import { bansState } from '../router_bans/bans_state';
import { isBanned } from '../router_bans/logic';
import styles from './devices_card.module.css';
import type { Tone } from './model';
import { rows } from './names';
import {
  chipCounts,
  emptyText,
  FILTERS,
  type RowView,
  rowView,
  srpHint,
  srpWarning,
} from './table_logic';
import { model, openDevice, setFilter, setQuery, topologyState } from './topology_state';

const COLUMNS = ['Device', 'Type', 'Connected via', 'LQI', 'Routable addresses'] as const;

/** The class of a tone; a fixed set, never made from mesh text. */
const TONE: Record<Tone, string | undefined> = {
  ok: styles.ok,
  warn: styles.warn,
  fault: styles.fault,
  muted: styles.muted,
};

function Row({ v, selected }: { v: RowView; selected: boolean }) {
  const [device, type, via, lqi, addrs] = COLUMNS;
  return (
    <tr data-id={v.id} class={selected ? styles.selected : undefined}>
      <td data-label={device} class={v.child ? styles.child : undefined}>
        <button
          type="button"
          class={v.unnamed ? `${styles.name} ${styles.unnamed}` : styles.name}
          onClick={() => openDevice(v.id)}
        >
          {v.child ? `↳ ${v.name}` : v.name}
        </button>
        {v.badge && (
          <span class={styles.badge}>
            <Chip tone="plain">{v.badge}</Chip>
          </span>
        )}
        {v.banned && (
          <span class={styles.badge}>
            <Chip tone="plain">Banned</Chip>
          </span>
        )}
        {v.kind && <div class={styles.kind}>{v.kind}</div>}
        <div class={`${styles.mono} ${styles.sub}`}>{v.sub}</div>
      </td>
      <td data-label={type}>{v.type}</td>
      <td data-label={via}>
        {v.via}
        {v.transport.length > 0 && (
          <div class={styles.sub}>
            {v.transport.map((p, i) => (
              <span key={i} class={p.low ? styles.fault : undefined}>
                {p.text}
              </span>
            ))}
          </div>
        )}
      </td>
      <td data-label={lqi} class={v.lqi.tone ? TONE[v.lqi.tone] : undefined}>
        {v.lqi.text}
      </td>
      <td data-label={addrs}>
        {v.addresses.map((a, i) => (
          // A device may list one address twice: the place, not the text, keys the line.
          <div key={i} class={styles.addr}>
            <span class={styles.tag}>{a.tag}</span>
            <CopyAddress text={a.addr} />
          </div>
        ))}
        {v.addressNote && <span class={TONE[v.addressNote.tone]}>{v.addressNote.text}</span>}
      </td>
    </tr>
  );
}

/**
 * The Devices card (B 2.4): the filter chips, the search box, the table, the empty state and the SRP notes. Below
 * 700 px each row is a card: the same cells stacked, each with its column name (`data-label`).
 */
export function DevicesCard() {
  const searchId = useId();
  const m = model.value;
  const bans = bansState.list.value;
  if (!m) return null;
  const filter = topologyState.filter.value;
  const query = topologyState.query.value;
  const selected = topologyState.selected.value;
  const n = chipCounts(m);
  const list = rows(m, filter, query);
  const hint = srpHint(m);
  const warning = srpWarning(m);
  return (
    <Panel title="Devices">
      <div class={styles.tools}>
        <fieldset class={styles.chips}>
          <legend class="visually-hidden">Show</legend>
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              class={styles.chip}
              aria-pressed={filter === f.id ? 'true' : 'false'}
              onClick={() => setFilter(f.id)}
            >
              {f.label} <span class={styles.count}>{n[f.id]}</span>
            </button>
          ))}
        </fieldset>
        <label class="visually-hidden" for={searchId}>
          Search devices
        </label>
        <input
          id={searchId}
          type="search"
          class={styles.search}
          placeholder="Search name, RLOC16 or address"
          autocomplete="off"
          spellcheck={false}
          value={query}
          onInput={(e) => setQuery(e.currentTarget.value)}
        />
      </div>
      <div class={styles.scroll}>
        <table class={styles.table}>
          <thead>
            <tr>
              {COLUMNS.map((c) => (
                <th key={c} scope="col">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {list.map((d) => (
              <Row
                key={d.id}
                v={rowView(m, d, isBanned(bans, d.ext))}
                selected={d.id === selected}
              />
            ))}
          </tbody>
        </table>
      </div>
      {list.length === 0 && (
        <p role="status" class={styles.empty}>
          {emptyText(query)}
        </p>
      )}
      {hint && <p class={styles.hint}>{hint}</p>}
      {warning && (
        <p role="status" class={styles.warning}>
          {warning}
        </p>
      )}
    </Panel>
  );
}
