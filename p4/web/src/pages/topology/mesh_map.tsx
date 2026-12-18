import { useEffect } from 'preact/hooks';
import { LABEL_H, type MapLayout, nodeHalf, type PlacedLabel, type Point } from './layout';
import styles from './map.module.css';
import {
  homeLit,
  type LitView,
  linkLit,
  mapFit,
  nodeAria,
  nodeLit,
  parentLit,
  spokeLit,
} from './map_logic';
import { type Device, lqTone } from './model';
import { type Model, nameOf } from './names';
import {
  clearKept,
  lit,
  mapLayout,
  model,
  openDevice,
  setFocused,
  setHover,
  topologyState,
} from './topology_state';

// The Topology map (M 4.7, M 4.9): inline SVG drawn from the layout the state works out; it only reads it. Bottom to
// top: parent lines, radio links, the uplink and the TREL spokes, the home box, badges, nodes with their labels.
// Sizes are SVG attributes in map pixels; colours come from classes only. Names are text nodes, <title> and
// aria-label, never markup.

/** Font sizes of the labels, in map pixels: the widths of M 4.5 are estimated for them. */
const ROUTER_FONT = 12;
const CHILD_FONT = 11;
const BADGE_FONT = 11;

/** The last key pressed in the document was Tab, and no pointer was pressed since (decision 10). */
let tabbed = false;

function onDocumentKey(e: KeyboardEvent): void {
  tabbed = e.key === 'Tab';
  if (e.key === 'Escape' && !topologyState.dialogOpen.value) clearKept();
}

function onDocumentPointer(): void {
  tabbed = false;
}

/** Focuses a map node without lighting it: that focus did not arrive by Tab (decision 10). */
export function focusQuietly(node: SVGElement): void {
  tabbed = false;
  node.focus();
}

/** The dimming class, or none for a lit thing. */
const dim = (on: boolean) => (on ? undefined : styles.dimmed);

function join(...names: (string | undefined | false)[]): string {
  return names.filter(Boolean).join(' ');
}

function Label({ label, small }: { label: PlacedLabel; small: boolean }) {
  return (
    <text
      data-label
      class={join(styles.label, styles.outline)}
      x={label.x}
      y={label.y}
      text-anchor={label.anchor}
      dominant-baseline="central"
      font-size={small ? CHILD_FONT : ROUTER_FONT}
    >
      {label.lines.map((line, i) =>
        i === 0 ? (
          <tspan key={i}>{line}</tspan>
        ) : (
          <tspan key={i} x={label.x} dy={LABEL_H} class={styles.note}>
            {line}
          </tspan>
        ),
      )}
    </text>
  );
}

/** The shapes of B 3.3: the board a square, a router a disc with its rings, an end device a ring. */
function Shapes({ d, at }: { d: Device; at: Point }) {
  if (d.kind === 'br') {
    const h = nodeHalf(d);
    const router = d.parentId === null;
    return (
      <>
        <rect
          class={styles.board}
          x={at.x - h}
          y={at.y - h}
          width={2 * h}
          height={2 * h}
          rx={router ? 10 : 4}
        />
        {router && (
          <text
            data-br
            class={styles.brText}
            x={at.x}
            y={at.y}
            text-anchor="middle"
            dominant-baseline="central"
            font-size={ROUTER_FONT}
          >
            BR
          </text>
        )}
      </>
    );
  }
  if (d.parentId !== null) {
    return (
      <circle
        class={styles.child}
        cx={at.x}
        cy={at.y}
        r={9}
        stroke-dasharray={d.sleepy ? '3 2' : undefined}
      />
    );
  }
  const colour = d.kind === 'stub' ? styles.muted : styles.router;
  return (
    <>
      <circle class={join(styles.disc, colour)} cx={at.x} cy={at.y} r={16} />
      {d.leader && <circle class={join(styles.ring, colour)} cx={at.x} cy={at.y} r={21} />}
      {d.otherBr && <circle class={styles.boardRing} cx={at.x} cy={at.y} r={nodeHalf(d)} />}
    </>
  );
}

/** The selection ring: a rounded square around the board as a router, else a circle 6 outside the node. */
function SelectionRing({ d, at }: { d: Device; at: Point }) {
  if (d.kind === 'br' && d.parentId === null) {
    return (
      <rect
        data-ring
        class={styles.selection}
        x={at.x - 26}
        y={at.y - 26}
        width={52}
        height={52}
        rx={14}
      />
    );
  }
  return <circle data-ring class={styles.selection} cx={at.x} cy={at.y} r={nodeHalf(d) + 6} />;
}

function Node({
  d,
  m,
  l,
  v,
  selected,
}: {
  d: Device;
  m: Model;
  l: MapLayout;
  v: LitView;
  selected: boolean;
}) {
  const at = l.nodes[d.id];
  const label = l.labels[d.id];
  if (!at) return null;
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    openDevice(d.id);
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: an SVG node cannot be a <button>; it takes the button role (B 3.3)
    <g
      data-id={d.id}
      class={join(styles.node, dim(nodeLit(v, d.id)))}
      tabindex={0}
      role="button"
      aria-label={nodeAria(m, d)}
      onClick={() => openDevice(d.id)}
      onKeyDown={onKeyDown}
      onPointerEnter={(e) => e.pointerType === 'mouse' && setHover(d.id)}
      onPointerLeave={(e) => e.pointerType === 'mouse' && setHover(null)}
      onFocus={() => tabbed && setFocused(d.id)}
      onBlur={() => setFocused(null)}
    >
      <title>{nameOf(m, d)}</title>
      {selected && <SelectionRing d={d} at={at} />}
      <Shapes d={d} at={at} />
      {label && <Label label={label} small={d.parentId !== null} />}
    </g>
  );
}

/** A click or tap on the map outside every node forgets the kept device (decision 10). */
function onMapClick(e: MouseEvent): void {
  if (!(e.target as Element).closest('[data-id]')) clearKept();
}

export function MeshMap() {
  useEffect(() => {
    tabbed = false;
    document.addEventListener('keydown', onDocumentKey, true);
    document.addEventListener('pointerdown', onDocumentPointer, true);
    return () => {
      document.removeEventListener('keydown', onDocumentKey, true);
      document.removeEventListener('pointerdown', onDocumentPointer, true);
    };
  }, []);
  const l = mapLayout.value;
  const m = model.value;
  if (!l || !m) return null;
  const v = lit.value;
  const selected = topologyState.selected.value;
  const fit = mapFit(l.width);
  const home = l.home;
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the keyboard way to forget the kept device is Esc, on the document
    // biome-ignore lint/a11y/useSemanticElements: an inline SVG cannot be a fieldset; the old page's role is kept (B 2.4)
    <svg
      class={styles.map}
      role="group"
      aria-label="Network map"
      viewBox={`0 0 ${l.width} ${l.height}`}
      style={{ minWidth: `${fit.minWidth}px`, maxWidth: `${fit.maxWidth}px` }}
      onClick={onMapClick}
    >
      <g data-layer="parents">
        {l.parents.map(({ child, parent }) => {
          const a = l.nodes[child];
          const b = l.nodes[parent];
          if (!a || !b) return null;
          return (
            <line
              key={child}
              class={join(styles.parent, dim(parentLit(v, child, parent)))}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              stroke-width={1.5}
            />
          );
        })}
      </g>
      <g data-layer="links">
        {l.links.map((k) => {
          const tone = lqTone(k.quality);
          return (
            <path
              key={`${k.a}|${k.b}`}
              data-link={`${k.a}|${k.b}`}
              data-tone={tone}
              class={join(styles.line, styles[tone], dim(linkLit(v, k.a, k.b)))}
              d={k.path}
              stroke-width={k.quality >= 3 ? 3 : 2}
              stroke-dasharray={k.quality <= 1 ? '6 4' : undefined}
            />
          );
        })}
      </g>
      <g data-layer="spokes">
        {l.uplink && (
          <line
            data-uplink
            class={join(styles.line, styles.boardLine, dim(homeLit(v)))}
            x1={l.uplink.from.x}
            y1={l.uplink.from.y}
            x2={l.uplink.to.x}
            y2={l.uplink.to.y}
            stroke-width={2}
            stroke-dasharray="6 4"
          />
        )}
        {l.spokes.map((sp) => (
          <line
            key={sp.router}
            data-spoke={sp.router}
            class={join(styles.line, styles.trel, dim(spokeLit(v, sp.router)))}
            x1={sp.from.x}
            y1={sp.from.y}
            x2={sp.to.x}
            y2={sp.to.y}
            stroke-width={3}
            stroke-dasharray="6 4"
          />
        ))}
      </g>
      <g data-layer="home">
        {home && (
          <g class={dim(homeLit(v))}>
            <rect
              class={styles.home}
              x={home.x}
              y={home.y}
              width={home.w}
              height={home.h}
              rx={6}
              stroke-dasharray="4 3"
            />
            <text
              class={styles.homeText}
              text-anchor="middle"
              dominant-baseline="central"
              font-size={CHILD_FONT}
            >
              <tspan x={home.x + home.w / 2} y={home.y + home.h / 2 - LABEL_H / 2}>
                Home network
              </tspan>
              <tspan x={home.x + home.w / 2} y={home.y + home.h / 2 + LABEL_H / 2}>
                Ethernet
              </tspan>
            </text>
          </g>
        )}
      </g>
      <g data-layer="badges">
        {l.spokes.map((sp) => {
          const b = sp.badge;
          const cut = b.text.lastIndexOf(' ') + 1;
          return (
            <g key={sp.router} class={dim(spokeLit(v, sp.router))}>
              <rect
                class={styles.trelBadge}
                x={b.x - b.w / 2}
                y={b.y - b.h / 2}
                width={b.w}
                height={b.h}
                rx={b.h / 2}
              />
              <text
                data-trel
                class={join(styles.badgeText, styles.trel)}
                x={b.x}
                y={b.y}
                text-anchor="middle"
                dominant-baseline="central"
                font-size={BADGE_FONT}
              >
                <tspan>{b.text.slice(0, cut)}</tspan>
                <tspan
                  class={sp.low ? styles.fault : undefined}
                  data-tone={sp.low ? 'fault' : undefined}
                >
                  {b.text.slice(cut)}
                </tspan>
              </text>
            </g>
          );
        })}
        {l.links.map((k) => {
          const b = k.badge;
          if (!b) return null;
          const tone = lqTone(k.quality);
          return (
            <g key={`${k.a}|${k.b}`} class={dim(linkLit(v, k.a, k.b))}>
              <rect
                class={styles.badge}
                x={b.x - b.w / 2}
                y={b.y - b.h / 2}
                width={b.w}
                height={b.h}
                rx={b.h / 2}
              />
              <text
                data-tone={tone}
                class={join(styles.badgeText, styles[tone])}
                x={b.x}
                y={b.y}
                text-anchor="middle"
                dominant-baseline="central"
                font-size={BADGE_FONT}
              >
                {b.text}
              </text>
            </g>
          );
        })}
      </g>
      <g data-layer="nodes">
        {m.devices.map((d) => (
          <Node key={d.id} d={d} m={m} l={l} v={v} selected={selected === d.id} />
        ))}
      </g>
    </svg>
  );
}
