#!/usr/bin/env node
// The size budget of the built UI (plan "Global Constraints"), checked on the Vite output as tools/pack_web.py packs it
// for the SPIFFS image. Prints each figure; exits 1 naming every limit that is exceeded.
//
// Usage: node scripts/check_size.mjs [dist dir]   (default: dist, which holds ui/index.html and ui/a/...)

import { readdirSync, readFileSync } from 'node:fs';
import { join, posix, relative, resolve, sep } from 'node:path';
import { gzipSync } from 'node:zlib';

const KB = 1024;
const PACKED_MAX = 400 * KB;
const FIRST_SCREEN_MAX = 90 * KB;
const FIRST_LOAD_REQUESTS_MAX = 6;
const FONTS_MAX = 3;
/** The lazy chunks the entry loads: the Thread and Zigbee pages, Topology, and Packet capture. */
const LAZY_CHUNKS_EXPECTED = 3;
/** CONFIG_SPIFFS_OBJ_NAME_LEN (32) less the terminating NUL; the name counts its leading "/" and ".gz". */
const SPIFFS_NAME_MAX = 31;
/** The suffixes tools/pack_web.py stores gzipped (its COMPRESSED). */
const PACKED_GZIPPED = ['.html', '.css', '.js', '.svg'];

function filesUnder(root) {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => relative(root, join(e.parentPath, e.name)).split(sep).join(posix.sep))
    .sort();
}

const gzipped = (data) => gzipSync(data, { level: 9 }).length;

/** `/ui/a/x.js` (a URL in the page) as a path relative to the dist dir. */
const fromUrl = (url) => url.replace(/^\//, '');

/** The JS and CSS the index loads at once: entry scripts, module preloads and stylesheets. */
function firstScreenAssets(indexHtml) {
  const urls = [];
  for (const m of indexHtml.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)) urls.push(m[1]);
  for (const m of indexHtml.matchAll(/<link\b[^>]*>/g)) {
    const rel = /\brel="([^"]+)"/.exec(m[0])?.[1];
    const href = /\bhref="([^"]+)"/.exec(m[0])?.[1];
    if (href && (rel === 'stylesheet' || rel === 'modulepreload')) urls.push(href);
  }
  return urls.map(fromUrl);
}

/** The fonts the first-screen stylesheets name. */
function fontsOf(dist, assets) {
  const fonts = new Set();
  for (const css of assets.filter((a) => a.endsWith('.css'))) {
    const text = readFileSync(join(dist, css), 'utf8');
    for (const m of text.matchAll(/url\(\s*["']?([^"')]+\.woff2)["']?\s*\)/g)) fonts.add(m[1]);
  }
  return [...fonts];
}

/** Where `spec` (`./x.js`, as a chunk names another) points from the chunk `rel`, relative to the dist dir. */
const resolveFrom = (rel, spec) => posix.normalize(posix.join(posix.dirname(rel), spec));

/** The scripts `rel` loads with `import(...)`, in every quoting the bundler writes ("", '' and backticks). */
function dynamicImports(dist, rel) {
  const text = readFileSync(join(dist, rel), 'utf8');
  return [...text.matchAll(/\bimport\(\s*(["'`])(\.{1,2}\/[^"'`]+)\1\s*\)/g)].map((m) =>
    resolveFrom(rel, m[2]),
  );
}

/** The scripts `rel` imports statically: `import … from "./x.js"`, `import "./x.js"`, `export … from "./x.js"`. */
function staticImports(dist, rel) {
  const text = readFileSync(join(dist, rel), 'utf8');
  return [...text.matchAll(/(?:\bfrom|\bimport)\s*(["'`])(\.{1,2}\/[^"'`]+)\1/g)].map((m) =>
    resolveFrom(rel, m[2]),
  );
}

/**
 * The lazy chunks (what the first-screen scripts load with `import(...)`) and, per chunk, the scripts outside the
 * first screen it needs as well (its static imports, followed through).
 */
function lazyChunks(dist, firstScreen) {
  const chunks = [
    ...new Set(
      firstScreen.filter((a) => a.endsWith('.js')).flatMap((a) => dynamicImports(dist, a)),
    ),
  ].filter((c) => !firstScreen.includes(c));
  return chunks.map((chunk) => {
    const extra = new Set();
    const todo = [chunk];
    while (todo.length > 0) {
      for (const dep of staticImports(dist, todo.pop())) {
        if (dep === chunk || firstScreen.includes(dep) || extra.has(dep)) continue;
        extra.add(dep);
        todo.push(dep);
      }
    }
    return { chunk, extra: extra.size };
  });
}

/** Measures the build in `dist`; returns the figures and the exceeded limits (empty when within budget). */
function checkSize(dist) {
  const files = filesUnder(dist);
  let packed = 0;
  const longNames = [];
  for (const rel of files) {
    const data = readFileSync(join(dist, rel));
    const gz = PACKED_GZIPPED.some((s) => rel.endsWith(s));
    packed += gz ? gzipped(data) : data.length;
    const name = `/${rel}${gz ? '.gz' : ''}`;
    if (Buffer.byteLength(name) > SPIFFS_NAME_MAX) longNames.push(name);
  }

  const assets = firstScreenAssets(readFileSync(join(dist, 'ui', 'index.html'), 'utf8'));
  const firstScreen = assets.reduce((sum, a) => sum + gzipped(readFileSync(join(dist, a))), 0);
  const fonts = fontsOf(dist, assets);
  const requests = 1 + assets.length + fonts.length;

  // The page chunks loaded on demand: every script that is not part of the first screen. No limit of their own.
  const lazy = files
    .filter((rel) => rel.endsWith('.js') && !assets.includes(rel))
    .reduce((sum, rel) => sum + gzipped(readFileSync(join(dist, rel))), 0);

  const chunks = lazyChunks(dist, assets);

  const figures = {
    packed,
    firstScreen,
    lazy,
    lazyChunks: chunks.length,
    requests,
    fonts: fonts.length,
    files: files.length,
  };
  const failures = [];
  if (packed > PACKED_MAX) failures.push(`packed UI ${packed} B is over ${PACKED_MAX} B`);
  if (firstScreen > FIRST_SCREEN_MAX)
    failures.push(`first-screen JS + CSS ${firstScreen} B gzipped is over ${FIRST_SCREEN_MAX} B`);
  if (requests > FIRST_LOAD_REQUESTS_MAX)
    failures.push(`first load makes ${requests} requests, over ${FIRST_LOAD_REQUESTS_MAX}`);
  if (fonts.length > FONTS_MAX)
    failures.push(`first load needs ${fonts.length} fonts, over ${FONTS_MAX}`);
  if (chunks.length !== LAZY_CHUNKS_EXPECTED)
    failures.push(`expected ${LAZY_CHUNKS_EXPECTED} lazy chunks, found ${chunks.length}`);
  for (const { chunk, extra } of chunks)
    if (extra > 0) failures.push(`lazy chunk ${chunk} needs ${extra} more script(s)`);
  for (const n of longNames)
    failures.push(`SPIFFS name ${n} is ${Buffer.byteLength(n)} bytes, over ${SPIFFS_NAME_MAX}`);
  return { figures, failures };
}

const kb = (n) => `${(n / KB).toFixed(1)} KB`;

function main(argv) {
  const dist = resolve(argv[2] ?? 'dist');
  const { figures: f, failures } = checkSize(dist);
  console.log(`packed UI:        ${kb(f.packed)} of ${kb(PACKED_MAX)} (${f.files} files)`);
  console.log(`first screen:     ${kb(f.firstScreen)} of ${kb(FIRST_SCREEN_MAX)} gzipped JS + CSS`);
  console.log(
    `first load:       ${f.requests} of ${FIRST_LOAD_REQUESTS_MAX} requests (${f.fonts} of ${FONTS_MAX} fonts)`,
  );
  console.log(
    `lazy page chunks: ${kb(f.lazy)} gzipped JS in ${f.lazyChunks} chunks (loaded on the first visit to one of their pages)`,
  );
  for (const failure of failures) console.error(`over budget: ${failure}`);
  return failures.length === 0 ? 0 : 1;
}

process.exitCode = main(process.argv);
