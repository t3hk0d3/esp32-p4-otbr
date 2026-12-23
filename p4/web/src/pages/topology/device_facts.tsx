import styles from './device_dialog.module.css';
import { detailNote, facts, type Part, routerColumn } from './dialog_logic';
import type { Device, Tone } from './model';
import type { Model } from './names';
import { openDevice } from './topology_state';

/** The class of a tone; a fixed set, never made from mesh text. */
export const TONE: Record<Tone, string | undefined> = {
  ok: styles.ok,
  warn: styles.warn,
  fault: styles.fault,
  muted: styles.muted,
};

function partClass(p: Part): string | undefined {
  const list = [p.mono ? styles.mono : undefined, p.tone ? TONE[p.tone] : undefined];
  return list.filter(Boolean).join(' ') || undefined;
}

/**
 * One line of parts, each an inline element right after the other: no separator and no gap, the spaces are in the
 * texts. A part with `device` is a button that switches the dialog to it; one with `href` a link to a new tab.
 */
export function PartLine({ parts }: { parts: Part[] }) {
  return (
    <>
      {parts.map((p, i) => {
        const cls = partClass(p);
        if (p.device !== undefined) {
          const id = p.device;
          return (
            <button
              key={i}
              type="button"
              class={cls ? `${styles.link} ${cls}` : styles.link}
              onClick={() => openDevice(id)}
            >
              {p.text}
            </button>
          );
        }
        if (p.href !== undefined) {
          return (
            <a key={i} class={cls} href={p.href} target="_blank" rel="noopener">
              {p.text}
            </a>
          );
        }
        return (
          <span key={i} class={cls}>
            {p.text}
          </span>
        );
      })}
    </>
  );
}

function Column({ heading, lines }: { heading: string; lines: Part[][] }) {
  return (
    <>
      <h3 class={styles.heading}>{heading}</h3>
      <ul class={styles.lines}>
        {lines.map((line, i) => (
          <li key={i}>
            <PartLine parts={line} />
          </li>
        ))}
      </ul>
    </>
  );
}

/**
 * The facts of B 2.5.1 with the detail note under them and, for a router, the column `Router neighbors` and
 * `Children`: beside the facts from 700 px up, below them on a phone.
 */
export function DeviceFacts({ m, d }: { m: Model; d: Device }) {
  const column = routerColumn(m, d);
  const note = detailNote(m, d);
  return (
    <div class={column ? `${styles.columns} ${styles.two}` : styles.columns}>
      <div>
        <dl class={styles.facts}>
          {facts(m, d).map((f, i) => (
            <div key={i} class={styles.fact}>
              <dt>{f.label}</dt>
              <dd>
                {f.lines.map((line, j) => (
                  <div key={j}>
                    <PartLine parts={line} />
                  </div>
                ))}
              </dd>
            </div>
          ))}
        </dl>
        {note && <p class={`${styles.note} ${styles.warn}`}>{note}</p>}
      </div>
      {column && (
        <div>
          <Column heading="Router neighbors" lines={column.neighbours} />
          <Column heading="Children" lines={column.children} />
        </div>
      )}
    </div>
  );
}
