import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(resolve(process.cwd(), 'src/styles/tokens.css'), 'utf8');

function parseBlock(block: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) {
    out[m[1] as string] = (m[2] as string).toLowerCase();
  }
  return out;
}

const darkAt = css.indexOf(':root[data-theme="dark"]');
const lightAt = css.indexOf(':root[data-theme="light"]');
const themes: Record<string, Record<string, string>> = {
  light: parseBlock(css.slice(lightAt, darkAt)),
  dark: parseBlock(css.slice(darkAt)),
};

function channel(hex: string, i: number): number {
  const v = Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  return 0.2126 * channel(hex, 0) + 0.7152 * channel(hex, 1) + 0.0722 * channel(hex, 2);
}

function contrast(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const SURFACES = ['page', 'panel', 'selected', 'accent-bg', 'warn-bg', 'fault-bg'];
const TEXT_ON_ALL = ['ink', 'muted', 'accent'];
const STATUS_ON = ['page', 'panel', 'selected'];
const STATUS = ['ok', 'warn', 'fault'];
/** The Topology map's colours: lines and shapes, so 3:1; the TREL colour also colours badge text (4.5:1). */
const MAP_COLOURS = ['map-router', 'map-board', 'map-trel'];

describe('tokens.css contrast', () => {
  for (const [name, t] of Object.entries(themes)) {
    describe(`${name} theme`, () => {
      describe('text on surfaces', () => {
        for (const fg of TEXT_ON_ALL) {
          for (const bg of SURFACES) {
            it(`${fg} on ${bg} is at least 4.5:1`, () => {
              expect(contrast(t[fg] as string, t[bg] as string)).toBeGreaterThanOrEqual(4.5);
            });
          }
        }
        for (const fg of STATUS) {
          for (const bg of fg === 'ok' ? STATUS_ON : [...STATUS_ON, `${fg}-bg`]) {
            it(`${fg} on ${bg} is at least 4.5:1`, () => {
              expect(contrast(t[fg] as string, t[bg] as string)).toBeGreaterThanOrEqual(4.5);
            });
          }
        }
      });
      describe('primary button', () => {
        it('panel on accent is at least 4.5:1', () => {
          expect(contrast(t.panel as string, t.accent as string)).toBeGreaterThanOrEqual(4.5);
        });
      });
      describe('top bar', () => {
        for (const fg of ['bar-ink', 'bar-muted']) {
          it(`${fg} on bar is at least 4.5:1`, () => {
            expect(contrast(t[fg] as string, t.bar as string)).toBeGreaterThanOrEqual(4.5);
          });
        }
      });
      describe('focus ring', () => {
        for (const bg of SURFACES) {
          it(`focus on ${bg} is at least 3:1`, () => {
            expect(contrast(t.focus as string, t[bg] as string)).toBeGreaterThanOrEqual(3);
          });
        }
        for (const fg of ['bar-ok', 'bar-warn', 'bar-fault', 'bar-muted']) {
          it(`${fg} light on bar is at least 3:1`, () => {
            expect(contrast(t[fg] as string, t.bar as string)).toBeGreaterThanOrEqual(3);
          });
        }
        it('bar-focus on bar is at least 3:1', () => {
          expect(contrast(t['bar-focus'] as string, t.bar as string)).toBeGreaterThanOrEqual(3);
        });
      });
      describe('On --map-router, --map-board and --map-trel', () => {
        it('each keeps 3:1 against --panel', () => {
          for (const fg of MAP_COLOURS) {
            expect(t[fg], fg).toBeDefined();
            expect(contrast(t[fg] as string, t.panel as string), fg).toBeGreaterThanOrEqual(3);
          }
        });
      });
      describe('On --map-trel', () => {
        it('keeps 4.5:1 against --panel', () => {
          expect(contrast(t['map-trel'] as string, t.panel as string)).toBeGreaterThanOrEqual(4.5);
        });
      });
    });
  }
});
