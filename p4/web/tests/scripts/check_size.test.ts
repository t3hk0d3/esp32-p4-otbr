// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';

const SCRIPT = fileURLToPath(new URL('../../scripts/check_size.mjs', import.meta.url));
const KB = 1024;

type Tree = Record<string, string | Buffer>;

/** A small build within every limit, as Vite writes it under dist/. */
const WITHIN: Tree = {
  'ui/index.html':
    '<!doctype html><script type="module" crossorigin src="/ui/a/app.js"></script>' +
    '<link rel="stylesheet" crossorigin href="/ui/a/app.css">',
  // The entry loads the three lazy chunks, in the two quoted forms of a dynamic import.
  'ui/a/app.js': `${'console.log("otbr");'.repeat(50)}import("./name-fits-spiffs-ok.js");import('./topo.js');import('./capture.js');`,
  'ui/a/app.css':
    '@font-face{src:url(/ui/a/f1.woff2)}@font-face{src:url(/ui/a/f2.woff2)}' +
    '@font-face{src:url(/ui/a/f3.woff2)}',
  'ui/a/f1.woff2': Buffer.alloc(10 * KB, 1),
  'ui/a/f2.woff2': Buffer.alloc(10 * KB, 2),
  'ui/a/f3.woff2': Buffer.alloc(10 * KB, 3),
  // A lazy chunk whose packed name is exactly the longest SPIFFS takes (31 bytes).
  'ui/a/name-fits-spiffs-ok.js': 'import{a}from"./app.js";export {}',
  'ui/a/topo.js': 'import"./app.js";export {}',
  'ui/a/capture.js': 'import"./app.js";export {}',
};

const dirs: string[] = [];

function build(tree: Tree): string {
  const root = mkdtempSync(join(tmpdir(), 'check-size-'));
  dirs.push(root);
  for (const [rel, data] of Object.entries(tree)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), data);
  }
  return root;
}

function run(dist: string) {
  const r = spawnSync(process.execPath, [SCRIPT, dist], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('check_size', () => {
  describe('main', () => {
    describe('On a build within budget', () => {
      it('exits 0 and prints the packed total, the first-screen total and the file count', () => {
        const r = run(build(WITHIN));
        expect(r.code).toBe(0);
        expect(r.err).toBe('');
        expect(r.out).toMatch(/packed UI: +[\d.]+ KB of 400\.0 KB \(9 files\)/);
        expect(r.out).toMatch(/first screen: +[\d.]+ KB of 90\.0 KB gzipped JS \+ CSS/);
        expect(r.out).toMatch(/first load: +6 of 6 requests \(3 of 3 fonts\)/);
      });
    });

    describe('On a build over any limit', () => {
      it.each([
        [
          'the packed total',
          { 'ui/a/big.png': randomBytes(401 * KB) },
          /over budget: packed UI \d+ B is over 409600 B/,
        ],
        [
          'the first-screen total',
          { 'ui/a/app.js': randomBytes(91 * KB).toString('base64') },
          /over budget: first-screen JS \+ CSS \d+ B gzipped is over 92160 B/,
        ],
        [
          'the first-load requests',
          {
            'ui/index.html': `${WITHIN['ui/index.html']}<link rel="modulepreload" href="/ui/a/more.js">`,
            'ui/a/more.js': 'export {}',
          },
          /over budget: first load makes 7 requests, over 6/,
        ],
        [
          'the fonts',
          {
            'ui/index.html': '<!doctype html><link rel="stylesheet" href="/ui/a/app.css">',
            'ui/a/app.css': `${WITHIN['ui/a/app.css']}@font-face{src:url(/ui/a/f4.woff2)}`,
            'ui/a/f4.woff2': Buffer.alloc(KB, 4),
          },
          /over budget: first load needs 4 fonts, over 3/,
        ],
        [
          'the SPIFFS name length',
          { 'ui/a/name-too-long-for-it.js': 'export {}' },
          /over budget: SPIFFS name \/ui\/a\/name-too-long-for-it\.js\.gz is 32 bytes, over 31/,
        ],
      ])('exits non-zero naming the limit: %s', (_limit, padding, message) => {
        const r = run(build({ ...WITHIN, ...padding }));
        expect(r.code).toBe(1);
        expect(r.err).toMatch(message);
      });
    });
  });

  describe('checkSize', () => {
    describe('On a build whose lazy chunk statically imports a script outside the first screen', () => {
      it('fails with "lazy chunk <file> needs 1 more script(s)"', () => {
        const r = run(
          build({
            ...WITHIN,
            'ui/a/topo.js': 'import{t}from"./shared.js";import"./app.js";export {}',
            'ui/a/shared.js': 'import"./app.js";export const t=1',
          }),
        );
        expect(r.code).toBe(1);
        expect(r.err).toMatch(/over budget: lazy chunk ui\/a\/topo\.js needs 1 more script\(s\)/);
      });
    });

    describe('On a build whose lazy chunks import only first-screen scripts', () => {
      it('passes and reports the lazy figure as today', () => {
        const tree: Tree = {
          ...WITHIN,
          'ui/a/name-fits-spiffs-ok.js': `import"./app.js";${randomBytes(3 * KB).toString('hex')}`,
          'ui/a/topo.js': `import"./app.js";${randomBytes(2 * KB).toString('hex')}`,
        };
        const lazy = ['ui/a/name-fits-spiffs-ok.js', 'ui/a/topo.js', 'ui/a/capture.js']
          .map((f) => gzipSync(tree[f] ?? '', { level: 9 }).length)
          .reduce((a, b) => a + b, 0);
        const r = run(build(tree));
        expect(r.code).toBe(0);
        expect(r.err).toBe('');
        expect(r.out).toContain(`lazy page chunks: ${(lazy / KB).toFixed(1)} KB gzipped JS`);
      });
    });

    describe("On a build whose entry loads its chunks with a backtick import (the fixture copies the real build's form)", () => {
      it('finds every lazy chunk', () => {
        const r = run(
          build({
            ...WITHIN,
            'ui/a/app.js':
              'async function qp(e){return e===`topology`?(await import(`./topo.js`)).pages:' +
              'e===`capture`?(await import(`./capture.js`)).pages:' +
              '(await import(`./name-fits-spiffs-ok.js`)).pages}',
          }),
        );
        expect(r.code).toBe(0);
        expect(r.out).toMatch(/lazy page chunks: .* in 3 chunks/);
      });
    });

    describe('On a build with a stylesheet per lazy chunk', () => {
      it("counts only the entry's stylesheet for the first screen", () => {
        const firstScreen = (r: { out: string }) => /first screen: .*/.exec(r.out)?.[0];
        const without = run(build(WITHIN));
        const styled = run(
          build({ ...WITHIN, 'ui/a/capture.css': randomBytes(20 * KB).toString('hex') }),
        );
        expect(styled.code).toBe(0);
        expect(firstScreen(styled)).toBe(firstScreen(without));
      });
    });

    describe('On a build with two lazy chunks, and on one where no dynamic import is found', () => {
      it.each([
        ['two lazy chunks', 'import("./topo.js");import("./capture.js")', 2],
        ['no dynamic import', 'console.log("otbr")', 0],
      ])('fails with "expected 3 lazy chunks, found <n>": %s', (_case, entry, found) => {
        const r = run(build({ ...WITHIN, 'ui/a/app.js': entry }));
        expect(r.code).toBe(1);
        expect(r.err).toContain(`over budget: expected 3 lazy chunks, found ${found}`);
      });
    });
  });
});
