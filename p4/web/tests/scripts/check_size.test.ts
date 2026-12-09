// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const SCRIPT = fileURLToPath(new URL('../../scripts/check_size.mjs', import.meta.url));
const KB = 1024;

type Tree = Record<string, string | Buffer>;

/** A small build within every limit, as Vite writes it under dist/. */
const WITHIN: Tree = {
  'ui/index.html':
    '<!doctype html><script type="module" crossorigin src="/ui/a/app.js"></script>' +
    '<link rel="stylesheet" crossorigin href="/ui/a/app.css">',
  'ui/a/app.js': 'console.log("otbr");'.repeat(50),
  'ui/a/app.css':
    '@font-face{src:url(/ui/a/f1.woff2)}@font-face{src:url(/ui/a/f2.woff2)}' +
    '@font-face{src:url(/ui/a/f3.woff2)}',
  'ui/a/f1.woff2': Buffer.alloc(10 * KB, 1),
  'ui/a/f2.woff2': Buffer.alloc(10 * KB, 2),
  'ui/a/f3.woff2': Buffer.alloc(10 * KB, 3),
  // A lazy chunk whose packed name is exactly the longest SPIFFS takes (31 bytes).
  'ui/a/name-fits-spiffs-ok.js': 'export {}',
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
        expect(r.out).toMatch(/packed UI: +[\d.]+ KB of 400\.0 KB \(7 files\)/);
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
});
