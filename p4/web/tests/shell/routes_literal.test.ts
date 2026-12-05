import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NAV } from '../../src/shell/nav';

const SRC = join(__dirname, '../../src');
const ROUTES = NAV.flatMap((g) => g.items.map((i) => i.route));

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return files(p);
    return /\.(ts|tsx)$/.test(name) ? [p] : [];
  });
}

describe('routes', () => {
  describe('on every source file but shell/nav.ts', () => {
    it('holds no NAV route literal (links come from hrefFor)', () => {
      const found: string[] = [];
      for (const f of files(SRC)) {
        const rel = relative(SRC, f);
        if (rel === join('shell', 'nav.ts')) continue;
        const text = readFileSync(f, 'utf8');
        for (const r of ROUTES) {
          for (const q of ["'", '"', '`'])
            if (text.includes(`${q}${r}${q}`)) found.push(`${rel}: ${r}`);
        }
      }
      expect(found).toEqual([]);
    });
  });
});
