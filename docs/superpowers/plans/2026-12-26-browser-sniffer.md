# Packet capture in the browser: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the Packet capture page shows 802.15.4 frames live, decoded and decrypted, with Wireshark's decoders loaded
from a CDN when the user asks for them.

**Architecture:**
- The page streams `/device/sniffer.pcap` itself and gives the bytes to Wiregasm, which runs in a worker inside a sealed
  frame. The board's API does not change. Task 15 is a small firmware fix that stands on its own.
- Pure decisions live in logic modules, the running state in `capture_session.ts` and `capture_decode.ts` (module-level
  signals), and components only render and wire events, as on every other page.
- The Capture page becomes the third lazy chunk, and each lazy chunk gets its own stylesheet.

**Tech Stack:** Preact 11, `@preact/signals`, preact-iso, Vite 8, TypeScript (strict), Biome, Vitest with happy-dom,
Playwright. `@goodtools/wiregasm` 2.1.0 for tests only, in a package of its own. No new runtime dependency.

**Spec:** `docs/superpowers/specs/2026-12-25-browser-sniffer-design.md` (approved 2026-12-26, revised after the reviews
the same day, cited as "S" with its section, e.g. S 6.6) and its sketches `2026-12-25-browser-sniffer-mockup.html`
(cited as "sketch N"). Texts come from S 5.9, then from the sketches.

**Styleguide:** `STYLEGUIDE.md`, section "Web UI (`p4/web/`)", and its Python rules for `tools/`. Tests mirror `src/`
and nest `describe(module) > describe(function) > describe(scenario) > it(effect)`: one `it` per effect of the skeletons
below. Tasks 1 and 4 change the lines of the styleguide that S 9 names.

## Tried while planning

Throwaway checks of 2026-12-26, some by the reviewers and repeated since, so the tasks can rely on them:

- **Wiregasm runs in Node** (ready in about 1 s, 170 to 190 MB for each instance). So the real analyzer is tested in
  Vitest, with one instance per set of keys.
- **The worker's code** can be one self-contained TypeScript function whose source text goes into the sealed frame. It
  survives the production build (private fields, async, spread). A module constant used by mistake fails in Vitest.
- **Back can be held** as Task 10 describes: all ten cases there pass in Chromium.
- **The sealed frame** needs `frame-src 'none'` in our page, or it can navigate to the board (Chromium and Firefox).
- **A crash packet** exists, and a file with the records of the last batch emptied opens again, with later frames
  decoded.
- **All filters, origin columns and settings** of Tasks 3 and 5 work in Wiregasm 2.1.0 on generated captures.
- **Playwright** can continue a route to a small local server that streams, so the page's real `fetch` is tested. Its
  default headless browser crashes as a whole on a WebAssembly fault; `channel: 'chromium'` reports the error.
- **Size** on master of 2026-12-26: first screen 89.6 KB of 90; 86.0 KB with a stylesheet per lazy chunk.

## Decisions I made that the spec leaves open

1. **Rows have a fixed height** (one line on a wide screen, two on a phone) and long texts end in "…". Sketch 5 wraps
   them, but drawing only the rows in view needs a fixed height. The whole text is in the frame's fields.
2. **All frame numbers outside `analyzer_*` and `frame_window` are the capture's.** The analyzer's own numbers exist
   only inside a job of the session's queue.
3. **The board has 10 s to start the capture**, then the page shows the usual "No answer" text.
4. **`state/leave.ts` in the entry chunk** is the one place that can hold a navigation or hear that the page is dropped
   (logout). The search box and `state/auth.ts` call it; the Capture page registers with it.
5. **Forward to a frame's screen on a phone** opens the selected frame again.

## Global Constraints

- **Branch:** `feat/laughing-raman-a287c4`, on master of 2026-12-26 (with the login). Nothing is pushed and no PR is
  opened without the user's word.
- **API:** unchanged. The page uses `GET /device/sniffer.pcap`, `DELETE /device/sniffer`, `GET /node/dataset/active` (as
  text) and the board store's status. **Firmware:** only Task 15, only with the user's yes.
- **CDN:** `https://cdn.jsdelivr.net/npm/@goodtools/wiregasm@2.1.0/dist/`, files `wiregasm.js`, `wiregasm.wasm.gz`,
  `wiregasm.data.gz`. SHA-256, base64:
    - js `I08aUoEqhHycjHCUg0RQpMBvGtSMe9jtrLlRgEBO9Ho=`
    - wasm.gz `dTZjxCpipZMjcxTNRSP9f1663fZP6WUDiamobmcMigE=`
    - data.gz `uB+lG5su3d7JuhwAYZ2Dpb2GozBILNuzUvzvaEFpOuM=`
- **Nothing is requested from the CDN** before "Load packet analyzer" is pressed. CDN requests carry no referrer and no
  credentials.
- **Limits:** window 20,000 frames kept, trimmed at 22,000, at most 50,000 while the analyzer is stopped; at most 300
  teaching frames; no data from the CDN for 15 s; analyzer silent for 30 s; opening at most once a second and at most a
  quarter of the time.
- **Size:** first screen at most 90 KB (`make web-size`); the limit is not raised.
- **Secrets:** no key or traffic of a real network in the repository. Whole keys are never shown, logged or put into a
  URL.
- **Text from the analyzer** is rendered as text only.
- **Board:** only in Task 16, leased through `clerk`. Thread test network on channel 26 only.
- **Checks after every task:** `make web-lint web-test web-build web-size`, and `make web-e2e` after Tasks 1, 5 and 10
  to
  14. Each prints no failure.
- **Commits:** one per task, conventional prefix (`feat(web):`, `test(web):`, `docs:`).

## Review Focus

What six reviewers found most likely to bite. Each is pinned to the task named.

1. **A frame that crashes the analyzer** must not crash it again after each restart. (Tasks 5, 7 and 9)
2. **A connection that dies without a word** looks like a quiet channel. The page must end the capture; a quiet channel
   must stay live. (Task 8)
3. **A click, scroll or new key while the window is being trimmed or the analyzer restarts** must hit the right frame
   and leave one analyzer running. (Task 9)
4. **Back pressed twice, or a second capture on the same page:** never leaves without an answer, never needs a dead
   press. (Task 10)
5. **A phone that slept** must not see "the analyzer has stopped" for that reason, nor a burst of openings. (Tasks 5, 9)

## Files

All under `p4/web/`, unless a path starts elsewhere.

| File | Responsibility | Task |
| --- | --- | --- |
| `src/pages/capture_chunk.ts` | The only entry of the Capture chunk | 1 |
| `../../tools/thread_capture.py`, `../../tools/zigbee_capture.py`, `tests/captures/` | Test captures and how they are made | 2 |
| `src/lib/dataset.ts` | Splits a dataset into its fields; the network of one | 3 |
| `src/pages/capture/keys.ts`, `filters.ts` | S 6.1 | 3 |
| `src/pages/capture/analyzer_types.ts` | The types page and analyzer share | 4 |
| `src/pages/capture/analyzer_files.ts`; `tests/analyzer/` | S 6.1; the test-only package with Wiregasm | 4 |
| `src/pages/capture/analyzer_worker.ts`, `analyzer_client.ts` | S 6.1, 6.2 | 5 |
| `src/pages/capture/pcap.ts`, `capture_stream.ts`; `src/api/client.ts` | Whole frames out of a byte stream; the request | 6 |
| `src/pages/capture/frame_window.ts`, `frame_refs.ts` | S 6.6; frame numbers in texts and fields | 7 |
| `src/pages/capture/capture_session.ts` | Loading, keys, start, end, saving | 8 |
| `src/pages/capture/capture_decode.ts` | The queue, openings, trims, rows, selection, restarts | 9 |
| `src/state/leave.ts`, `src/pages/capture/leave_guard.ts` | Holding a navigation; asking | 10 |
| `src/pages/capture/setup_view.tsx`, `analyzer_box.tsx`, `keys_panel.tsx`, `key_dialog.tsx` | Sketches 1 to 4, 8 | 11 |
| `src/pages/capture/live_view.tsx`, `frame_list.tsx`, `filter_bar.tsx`, `frame_fields.tsx`, `frame_bytes.tsx` | Sketches 5 to 7 | 12 |
| `src/pages/capture/phone_view.tsx`, `more_sheet.tsx` | Sketches 9 to 17 | 13 |
| `e2e/capture.spec.ts`, `e2e/capture_board.ts` | The flows in a real browser | 14 |
| `../components/device_api/device_api.c` | A vanished browser ends the capture | 15 |

`capture_page.tsx` picks the view. `capture_state.ts` and `logic.ts` stay and keep serving "In a file" and "In
Wireshark".

---

### Task 1: The Capture page as a lazy chunk

**Files:** create `src/pages/capture_chunk.ts`; modify `src/shell/shell.tsx`, `src/shell/lazy_pages.ts`,
`scripts/check_size.mjs`, `vite.config.ts` (`cssCodeSplit` on, with its comment), `STYLEGUIDE.md` ("Lazy pages": three
chunks, a stylesheet for each, Capture only through `pages/capture_chunk.ts`);
tests `tests/shell/lazy_pages.test.ts`, `tests/shell/shell.test.tsx`, `tests/scripts/check_size.test.ts`.

**Interfaces:**
- Produces: `export const pages: PageMap` with the key `capture`. The page is not wrapped in `afterStatus`: it works
  before the first status, as today.

```
lazy_pages
    LAZY_PAGE_IDS
        On the list
            - holds today's six ids and "capture"
    loadLazyPages
        On "capture"
            - gives a page map with "capture" only
            - loads nothing of the Thread chunk
check_size
    main
        On a build with three lazy chunks
            - exits 0
        On a build with two
            - fails with "expected 3 lazy chunks, found 2"
        On a build with a stylesheet per lazy chunk
            - counts only the entry's stylesheet for the first screen
Shell
    On /ui/capture
        - shows the Packet capture page once its chunk has loaded
        - shows "Page not loaded" when the chunk or its stylesheet cannot be fetched
```

- [ ] Change the tests to the tree above; run `make web-test`; expect these to fail.
- [ ] Move the page into the chunk, set `LAZY_CHUNKS_EXPECTED` to 3, change the styleguide line.
- [ ] If `make web-build web-size` reports "needs 1 more script(s)", add the shared module it names to
  `SHARED_WITH_LAZY_CHUNKS`.
- [ ] Run all checks and `make web-e2e`. Expect no failure and a first screen of at most 85 KB (89.6 before).
- [ ] Commit `feat(web): load the Packet capture page on demand`.

---

### Task 2: Test captures

**Files:** create `tools/thread_capture.py`, `tools/zigbee_capture.py`, `tools/tests/test_thread_capture.py`,
`tools/tests/test_zigbee_capture.py`, and in `tests/captures/`: `thread.pcap`, `zigbee.pcap`, `crash.pcap`,
`captures.json`, `README.md` (the commands that made them).

**Interfaces, produced:**
- `python3 tools/thread_capture.py OUT_DIR` writes `thread.pcap` and `crash.pcap`; `python3 tools/zigbee_capture.py
  OUT_DIR` writes `zigbee.pcap`. Each adds its part to `captures.json`. Format as the board's: link type 283 (IEEE
  802.15.4 TAP) with RSSI, channel and LQI.
- `captures.json`: per capture `file`, `channel`, `keys` (hex, made up), `dataset` (Thread only, hex), `split` (the
  frame where the second half starts) and `frames`: one entry per frame with `kind` and `readable` (with the keys, in
  the whole capture). Later tests take numbers and keys from it, never from literals.

| Capture | Must hold |
| --- | --- |
| Thread | MLE advertisements, a Child ID Response split in two; ping and reply, a ping in five pieces; CoAP on 61631 with payload and on 5683; DNS on 53 and an SRP update on 53535 with a host name that looks like HTML; UDP on an unknown port; a poll; an 802.15.4-2015 data frame; an immediate, an enhanced and a secured enhanced ack; a beacon and a beacon request; frames with another key; a frame of an unknown sender |
| Thread, second half | Frames of every device, none of which announces itself again |
| Zigbee | A join whose Transport Key frames unlock the rest, with only the trust centre key given; On/Off commands and reports; link status; acks; a beacon and a beacon request; a frame with another key |
| Crash | A ping, then 13 unencrypted pieces of a packet with 130 nested IPv6 destination options headers, then a ping |

```
thread_capture, zigbee_capture
    main
        Default run
            - writes the capture with every kind of the table
            - lists each frame with its kind in captures.json
        Same run twice
            - writes the same bytes
        Committed files
            - are what the scripts write
        OUT_DIR missing
            - exits 2 and names it
```

- [ ] Write the pytest classes, see them fail, write the scripts. AES-CCM comes from `cryptography`, imported inside the
  scripts; `Makefile`'s `PYTEST` and the `pip install` line of `test-tools` in `.github/workflows/build.yml` get it.
- [ ] Check once by hand in `tshark` with the keys: every frame decodes as its `kind` says, and the second Thread half
  alone leaves frames unread.
- [ ] Run `make test-tools`. Expect a pass.
- [ ] Commit `test(web): generated Thread and Zigbee captures`.

---

### Task 3: Keys and filters

**Files:** create `src/lib/dataset.ts`, `src/pages/capture/keys.ts`, `src/pages/capture/filters.ts`; modify
`src/pages/network/dataset_logic.ts` (uses `splitDataset`), `src/shell/lazy_pages.ts` (`splitDataset` is shared by two
lazy chunks); tests `tests/lib/dataset.test.ts`, `tests/pages/capture/keys.test.ts`, `filters.test.ts`.

**Interfaces, produced:**
- `splitDataset(hex: string): Map<number, number[]> | null` and `networkOf(hex: string): { name: string; key: string;
  meshLocalPrefix: string | null } | null` (TLV 3, 5 and 7).
- `type KeyKind = 'thread' | 'zigbee'`
- `type NetworkKey = { id: string; kind: KeyKind; name: string; hex: string; remembered: boolean }`; `hex` is 32
  lowercase digits without colons.
- `type ParsedKey = { ok: true; hex: string } | { ok: false; problem: string }`
- `parseThreadKey(text: string): ParsedKey`, `parseZigbeeKey(text: string): ParsedKey`
- `addKey(list: NetworkKey[], add: { kind; text; name; remember }, boardKey: string | null, store: Store): { ok: true;
  list: NetworkKey[] } | { ok: false; problem: string }`
- `removeKey(list, id, store): NetworkKey[]`, `readRemembered(store): NetworkKey[]`, `forgetRemembered(store): void`
- `keyFiles(boardKey: string | null, list: NetworkKey[]): Record<'ieee802154_keys' | 'zigbee_pc_keys', string>`, in the
  row format of S 6.4; the Zigbee label is `key 1`, `key 2`, …, never the user's name.
- `type QuickFilter = 'hide_acks' | 'hide_beacons' | 'thread_control' | 'coap' | 'dns' | 'not_decrypted'`,
  `QUICK_FILTERS` (id, label, `hide` or `show`, expression), `DEFAULT_QUICK: ReadonlySet<QuickFilter>`
- `composeFilter(typed: string, quick: ReadonlySet<QuickFilter>, hiddenFrames: number): string`

Storage key: `capture:keys`, a JSON list of `{ kind, name, hex }`; its name is a constant in `lib/`, because the entry
chunk deletes it at logout. Every write reads the storage first and changes one entry. `Store` is the type of
`lib/nicknames.ts`.

| Quick filter | Expression |
| --- | --- |
| Hide acks | `wpan.frame_type == 2` |
| Hide beacons | `wpan.frame_type == 0 \|\| wpan.cmd == 7` |
| Thread control | `mle \|\| (coap && udp.port == 61631)` |
| CoAP | `coap` |
| DNS | `dns \|\| mdns` (SRP too, through the port setting of S 6.4) |
| Not decrypted | `(wpan.decrypt_error && wpan.frame_type != 2) \|\| (mle && !mle.cmd) \|\| zbee_sec.encrypted_payload` |

Not usable for "Not decrypted": `wpan.security == 1 && data`, which also matches decrypted pings and split packets.
Secured enhanced acks always report a decrypt error, hence `frame_type != 2`.

```
dataset
    splitDataset
        Complete dataset
            - returns the bytes of each TLV
        Not hex, or a TLV longer than the rest
            - returns null
    networkOf
        Dataset with a name, a key and a mesh-local prefix
            - returns all three
        Dataset without a key
            - returns null
keys
    parseThreadKey
        32 hex digits, with or without colons, any case, spaces around
            - returns the key in lowercase without colons
        Wrong length
            - says "This key has 28 hex digits. It needs 32."
        Other characters
            - says that only hex digits are allowed
        Nothing typed
            - asks for the key
    parseZigbeeKey
        32 hex digits, with or without colons
            - returns the key
        16 numbers from 0 to 255, with or without brackets
            - returns the key
        Wrong count, or a number over 255
            - says what is wrong
    addKey
        New key
            - appends it with a name, or with "Thread key" or "Zigbee key" when none was typed
        Key already in the list of its kind, or the board's own key
            - is refused
        Remember is on
            - stores it in the browser
        Remember is off
            - stores nothing
        The browser refuses to store
            - adds the key as not remembered
    removeKey
        Remembered key
            - deletes it from the browser's storage and keeps the others
        Another tab changed the storage in the meantime
            - keeps what the other tab added
            - does not bring back what it removed
    readRemembered
        Storage missing, unreadable, or with an entry that is not a key
            - returns the valid keys only
    forgetRemembered
        Keys remembered
            - removes the storage entry
    keyFiles
        Several keys of both kinds
            - writes one row per key into the file of its kind, the board's key first
            - does not contain the names
        No keys
            - writes empty files
filters
    composeFilter
        Nothing typed, defaults
            - hides acks and beacons
        Typed filter with "or"
            - keeps it together as one condition
        Two kinds switched on
            - shows frames of either kind
        Everything off and nothing typed
            - is empty
        Teaching frames in front of the window
            - adds "frame.number > <count>", whatever else is chosen
```

- [ ] Write the tests, see them fail, implement, run the checks. The dataset tests of the Network page pass unchanged.
- [ ] Commit `feat(web): network keys and filters for the packet analyzer`.

---

### Task 4: Downloading the analyzer

**Files:** create `src/pages/capture/analyzer_types.ts`, `analyzer_files.ts`, `tests/analyzer/package.json` with its
lockfile (`@goodtools/wiregasm` exactly `2.1.0`); modify `Makefile` (`web-install` also installs `tests/analyzer`),
`docs/development.md` (what that downloads), `STYLEGUIDE.md` ("Dependencies": the exception of S 9); tests
`tests/pages/capture/analyzer_files.test.ts`.

**Interfaces, produced:**
- `type AnalyzerFiles = { js: ArrayBuffer; wasmGz: ArrayBuffer; dataGz: ArrayBuffer }`
- `type LoadFailure = { kind: 'unreachable' | 'refused' | 'unsupported'; detail: string }`
- `ANALYZER_BASE: string`, `ANALYZER_FILES: readonly { name: string; sha256: string; bytes: number }[]`. `bytes` are the
  sizes of version 2.1.0 (js 377155, wasm.gz 21500452, data.gz 523229), so the total is known from the start.
- `missingFeature(scope: typeof globalThis): Promise<string | null>`: checks `WebAssembly`, `Worker`,
  `DecompressionStream`, and that a tiny blob with a wrong checksum is refused
- `loadAnalyzerFiles(opts: { onProgress(done: number, total: number): void; signal: AbortSignal; fresh: boolean }):
  Promise<{ ok: true; files: AnalyzerFiles } | { ok: false; failure: LoadFailure } | { ok: false; cancelled: true }>`;
  `fresh` goes past the browser's cache, for the attempt after "refused"

The firmware build must not install `tests/analyzer`: it runs `npm ci` in `p4/web` only.

The checksum is checked with `fetch(<blob URL>, { integrity: 'sha256-…' })`; `crypto.subtle` does not exist on plain
HTTP. happy-dom does not check `integrity`, so the unit test only asserts that the blob URL is fetched with it and what
happens when that rejects. Task 14 proves it in a browser. The returned bytes come from
the checked answer, not from the download.

```
analyzer_files
    loadAnalyzerFiles
        Browser has what the analyzer needs
            - requests the three pinned URLs of version 2.1.0
            - sends no referrer and no credentials
            - reports downloaded and total bytes as data arrives
            - returns the checked files
        Browser lacks WebAssembly, workers or gzip decompression, or ignores a wrong checksum
            - fails as "unsupported" and names what is missing
            - requests nothing from the CDN
        Attempt after a refused file
            - asks for the files past the browser's cache
        CDN cannot be reached
            - fails as "unreachable" with the file's URL
        CDN answers with an HTTP error
            - fails as "unreachable" with the URL and the status
        No data for 15 s
            - fails as "unreachable" with "No data for 15 s"
            - aborts the other downloads
        A file's checksum differs
            - fails as "refused" with "<file>: checksum does not match"
        Cancelled
            - aborts all downloads
            - reports no error
    ANALYZER_FILES
        Compared with the npm package 2.1.0
            - has the checksum and the size of each of its files
```

- [ ] Write the tests, see them fail, implement, run the checks.
- [ ] Commit `feat(web): download and check the packet analyzer`.

---

### Task 5: The analyzer in its sealed frame

**Files:** modify `analyzer_types.ts`, `index.html` (the policy `frame-src 'none'` as a meta element); create
`src/pages/capture/analyzer_worker.ts`, `analyzer_client.ts`; tests
`tests/pages/capture/analyzer_worker.test.ts` (Node environment, real Wiregasm, captures of Task 2),
`analyzer_client.test.ts` (fake frame), `tests/index_html.test.ts` (the policy is there).

**Interfaces, produced:**
- `type FrameRow = { number: number; source: string; destination: string; protocol: string; rssi: string; info: string
  }`; `number` is the analyzer's own.
- `type FrameField = { label: string; start: number; length: number; view: number; reference: number | null; children:
  FrameField[] }`; `reference` is set for fields of type `framenum` and read from the field's `filter`, not its label
- `type FrameDetail = { number: number; views: { name: string; bytes: Uint8Array }[]; fields: FrameField[] }`
- `interface Analyzer` with
    - `version: string`
    - `replace(file: Uint8Array): Promise<number>`: opens a whole pcap file, resolves with its frame count
    - `append(frames: Uint8Array): Promise<number>`: the same after adding whole frames
    - `rows(filter: string, from: number | 'end', count: number): Promise<{ matched: number; from: number; rows:
      FrameRow[] }>`
    - `checkFilter(text: string): Promise<string | null>`: Wireshark's reason, or null
    - `origins(upTo: number): Promise<number[]>`: the frames up to that number which any frame names as the origin of a
      sender address or a Zigbee key, with all pieces of a split packet (S 6.6)
    - `frame(number: number): Promise<FrameDetail>`
    - `stop(): void`
- `class AnalyzerStopped extends Error` with `cause: 'crash' | 'silent' | 'closed'`; "closed" is our own `stop()`
- `type AnalyzerSetup = { keyFiles: Record<string, string>; meshLocalPrefix: string | null }`
- `startAnalyzer(files: AnalyzerFiles, setup: AnalyzerSetup): Promise<{ ok: true; analyzer: Analyzer } | {
  ok: false; failure: LoadFailure }>`
- `type WorkerScope = { onmessage; postMessage; importScripts(url: string): void; loadWiregasm? }`: the worker's `self`.
  In the Node tests `importScripts` sets `loadWiregasm` from the npm package.
- `analyzerWorker(scope: WorkerScope): void`: everything it needs is inside the function. No import other than types,
  and no reference to module constants: its source text is what runs in the frame.

Rules:
- Settings, files and columns as S 6.4. Column order: number, source, destination, protocol, RSSI, info, then the three
  hidden ones. Origin cells can hold lists such as `1,2`.
- The frame's policy is the one in S 6.4. Wiregasm's code and any text from it run in the worker only; the frame's own
  script starts the worker and passes messages on.
- The client accepts messages only from its own frame's window, copies only the known fields of an answer, and checks
  them: strings, finite numbers, at most `count` rows, origins no higher than `upTo`. Anything else counts as a crash.
- One request at a time: the client refuses a second one while one is open. The queue is Task 9's.
- Silence is counted in ticks of 1 s; a tick that comes more than 2 s late (the device slept) does not count.
- The files are copied to the frame, never transferred, because a restart needs them again.
- The origins query is `(wpan.src64.origin && wpan.src64.origin <= N) || (zbee.sec.key.origin && zbee.sec.key.origin <=
  N)`.
- `getFrames(filter, 0, 0)` returns every match, so `rows` never passes a count of 0. Every list Wiregasm returns is
  freed after reading.

```
analyzer_worker (real Wiregasm)
    start
        Thread and Zigbee keys, a wrong one of each first
            - decodes the encrypted frames of both captures
        Function text evaluated on its own
            - starts, so it depends on nothing outside itself
    replace
        File with a header and no frame
            - resolves with 0
            - rows are empty for any valid filter
    append
        Second half of a capture after the first
            - resolves with the number of frames in the file now
            - gives the same rows as the whole file
    rows
        Each quick filter on the test captures
            - matches exactly the frames that captures.json lists for its kinds
        "Not decrypted" with the keys
            - matches only the frames listed as not readable
            - does not match decrypted pings, split packets, CoAP with payload, unknown UDP or secured enhanced acks
        "Not decrypted" without the keys
            - matches every encrypted frame: Thread data and polls, MLE and Zigbee
        From "end"
            - returns the last matching rows and where they start
        Thread frame
            - has the RSSI of the capture
            - shows mesh-local addresses with the board's prefix
        SRP update
            - is shown as DNS
    origins
        First half of the Thread capture
            - names the frames that taught the sender addresses
            - names both pieces of the split Child ID Response
        Zigbee join
            - names the Transport Key frames
        Asked 20 times
            - does not make the analyzer's memory grow
        Those frames in front of the second half
            - leave no frame undecoded that the whole capture decodes, apart from packets whose own pieces were cut off
        Second half alone
            - leaves some undecoded
    frame
        Encrypted frame that could be read
            - returns every byte view with its name, raw first
            - tells for each field its view and position, inside that view
        Frame with one view
            - returns its fields and the raw bytes
        Reply to a ping, and a reassembled packet
            - have a field that refers to the other frame's number
    crash capture
        Opened as it is
            - reports a crash
        Opened by a new analyzer with the last batch's records emptied
            - lists all frames under their numbers
            - decodes the ping after them
    checkFilter
        "mle.cmd = = 4"
            - returns Wireshark's reason
        Valid or empty filter
            - returns null
analyzer_client
    startAnalyzer
        Analyzer starts
            - resolves with the Wireshark version
            - the frame is hidden and allows only scripts
            - the page still holds the files
        Analyzer does not start
            - fails as "unsupported" with the reason
            - removes the frame
    append
        New whole frames
            - sends only those bytes
    any request
        Second one while one is open
            - is refused
        Analyzer crashes
            - rejects the open request with "crash" and the reason
        Answer with a wrong type or too many rows
            - rejects with "crash"
        No answer for 30 s
            - rejects with "silent"
            - removes the frame
        Timers stood still with a request open
            - waits for the answer
        Message from another window
            - is ignored
    stop
        Running
            - removes the frame and its URLs
            - rejects the open request with "closed"
```

- [ ] Write the worker's tests against the real package, see them fail, write the worker. If a quick filter of Task 3
  matches wrongly, correct its expression there.
- [ ] Write the client's tests with a fake frame, see them fail, write the client.
- [ ] Run the checks. Expect the worker tests under 20 s in total: start one analyzer per key set, not one per test.
- [ ] Commit `feat(web): run the packet analyzer in a sealed frame`.

---

### Task 6: The capture stream

**Files:** modify `src/api/client.ts`; create `src/pages/capture/pcap.ts`, `capture_stream.ts`; tests
`tests/api/client.test.ts`, `tests/pages/capture/pcap.test.ts`, `capture_stream.test.ts`.

**Interfaces, produced:**
- `requestStream(path: string, opts: { timeoutMs?: number; signal?: AbortSignal }): Promise<ApiResult<ReadableStream
  <Uint8Array>>>`. The timeout covers the time until the answer's headers only. `request()` and it share one function
  that turns an error answer into an `ApiResult`, the hook for a 401 included. The caller's `signal` works until the
  body has ended, not only until the headers.
- `class PcapReader` with `push(bytes: Uint8Array): Uint8Array[]` (the whole records that are now complete, each with
  its 16-byte header) and `header: Uint8Array | null` (24 bytes)
- `recordTime(record: Uint8Array): number`, seconds
- `recordTime` is in microseconds of the radio's clock, given in seconds.
- `openCapture(url: string, on: { start(header: Uint8Array): void; frames(records: Uint8Array[]): void; end(how: 'ended'
  | 'lost'): void }): Promise<{ ok: true; close(): void } | Extract<ApiResult<never>, { ok: false }>>`; `start` comes
  once, before any frame

A record that claims more than 65,535 bytes cannot be right; the stream then ends as "lost".

```
api/client
    requestStream
        Board accepts
            - hands out the body as it arrives
            - does not end it when the timeout passes
        Caller aborts after the headers
            - ends the body
            - closes the request
        Board answers with an error
            - returns the same result as request()
        Login needed
            - runs the same hook as request()
        Board does not answer
            - returns the same result as request()
pcap
    push
        A record split over two pieces
            - returns it once, when it is complete
        The file header split over two pieces
            - returns nothing until it is complete
        Several records in one piece
            - returns all of them in order
        A record longer than 65,535 bytes
            - throws
    recordTime
        A record
            - returns its seconds with the fraction
capture_stream
    openCapture
        Board accepts
            - reports the header before any frame
            - reports the frames as they arrive
        Board refuses
            - returns the board's error
        No answer within 10 s
            - returns "timeout"
    end of the stream
        Closed by the board
            - reports "ended"
        Broken connection, or a record that cannot be right
            - reports "lost" after the frames before it
        Closed by the page
            - aborts the request
            - reports nothing more
```

- [ ] Write the tests, see them fail, implement, run the checks.
- [ ] Commit `feat(web): read a running capture as a stream`.

---

### Task 7: The rolling window

**Files:** create `src/pages/capture/frame_window.ts`, `frame_refs.ts`; tests
`tests/pages/capture/frame_window.test.ts`, `frame_refs.test.ts`.

**Interfaces:**
- Consumes: `recordTime` (Task 6), `FrameDetail`, `FrameField` (Task 5).
- Produces: `type WindowLimits = { keep: number; trimAt: number; stoppedMax: number }`, `DEFAULT_LIMITS` (20000, 22000,
  50000), `TEACHING_MAX = 300`, and `class FrameWindow` with
    - `constructor(header: Uint8Array, limits: WindowLimits)`
    - `add(records: Uint8Array[]): void`
    - `received`, `held`, `gone`, `teaching`, `withheld`: numbers (`held` leaves the teaching frames out)
    - `needsTrim: boolean`; `leavingUpTo: number`: the analyzer number of the last frame that would leave
    - `trim(origins: readonly number[]): void`; `trimStopped(): boolean` for a stopped analyzer: at `stoppedMax` frames
      it keeps `keep`, so it does not trim at every new frame
    - `withhold(from: number): number`: the analyzer gets the records from that position in its file on as empty ones;
      returns how many
    - `analyzerFile(): Uint8Array` (header, teaching frames, frames; withheld ones empty), `savedFile(): Uint8Array`
      (the same with all real bytes)
    - `recordsAfter(count: number): Uint8Array`: the records after the first `count` of `analyzerFile()`
    - `captureNumber(analyzerNumber: number): number`; `analyzerNumber(captureNumber: number): number | null`, null when
      the frame has left
    - `timeOf(analyzerNumber: number): number`: seconds since the capture's first frame
- `frame_refs.ts`:
    - `translateText(text: string, toCapture: (n: number) => number): string` for texts without a type
    - `type FieldView = Omit<FrameField, 'reference' | 'children'> & { reference: { number: number; onPage: boolean } |
      null; children: FieldView[] }`, `type FrameView = { number: number; views: FrameDetail['views']; fields:
      FieldView[] }`
    - `frameView(detail: FrameDetail, window: FrameWindow): FrameView`: the capture's numbers everywhere. In a field
      with a `reference`, exactly that number in the label is replaced.

Forms in texts (all seen in Wiregasm): "reply in N", "request in N", "Reassembled in #N", "Frame N:", "Frame Number: N",
"in frame N", "in frame: N", and lists such as "#13(96), #14(72)". `#1: Uri-Path` and "IPv6" are not references.

The algorithm of `trim` is the pseudocode in S 6.6. Origins are analyzer numbers and may name frames already hidden.

```
frame_window
    add
        Frames arrive
            - counts them as received and held
    trim
        Fewer than 22,000 frames
            - is not needed
        22,000 frames
            - lets the oldest leave and keeps the newest 20,000
            - keeps every leaving frame that is named as an origin
            - keeps teaching frames of earlier trims, named or not
        More than 300 teaching frames
            - drops the oldest of them
    trimStopped
        Analyzer stopped, fewer than 50,000 frames
            - lets nothing leave
        Analyzer stopped, 50,000 frames
            - keeps the newest 20,000
            - keeps the teaching frames known so far
    withhold
        Records of a failed batch
            - are empty in the analyzer's file, and counted
            - keep their numbers
            - are whole in the saved file
        One of them leaves
            - is no longer counted
    analyzerFile, savedFile
        Nothing has left
            - are the header and every frame
        Older frames have left
            - hold the teaching frames, then the frames that stayed
    recordsAfter
        New frames since the last opening
            - returns only their bytes
    captureNumber
        Nothing has left
            - is the analyzer's number
        Older frames have left
            - is the number the frame had before
        A teaching frame
            - is the number it had before
    analyzerNumber
        Frame on the page
            - is its number in the file
        Frame that has left
            - is null
    timeOf
        Older frames have left
            - still counts from the first frame of the capture
        Radio restarted, so its clock went back
            - goes on from the frame before
frame_refs
    translateText
        Each form of the list, after a trim
            - names the number in the capture
        Text with other numbers
            - leaves them alone
    frameView
        Reference to a frame on the page
            - has its number in the capture, and is on the page
            - replaces only that number in "Reassembled IPv6 in frame: 4"
        Reference to a frame that has left
            - keeps the number and is not on the page
        Reference to a teaching frame
            - is not on the page
        "Time since reference or first frame" and "Time delta" after a trim
            - are left out
```

- [ ] Write the tests with small limits, plus one with the real ones; see them fail; implement; run the checks.
- [ ] Commit `feat(web): rolling window over a running capture`.

---

### Task 8: The capture session: load, start, end

**Files:** create `src/pages/capture/capture_session.ts`; test `tests/pages/capture/capture_session.test.ts` (fake
analyzer, fake stream, fake timers).

**Interfaces:**
- Consumes: Tasks 3 to 7; `refreshStatus`, `status`, `reachable` (`state/board.ts`).
- Produces module-level signals in `captureSession`:
    - `load`: `{ state: 'idle' } | { state: 'loading'; done: number; total: number } | { state: 'starting' } | { state:
      'failed'; failure: LoadFailure } | { state: 'loaded' }`
    - `phase`: `'none' | 'starting' | 'capturing' | 'ended'`; `end`: `'finished' | 'radio_fault' | 'connection' | null`
    - `analyzer`: `'none' | 'running' | 'restarting' | 'stopped'`; `stopped: { cause: 'crash' | 'silent'; reason: string
      }
      | null`
    - `keys: NetworkKey[]`; `boardNetwork: { state: 'unread' | 'unreadable' | 'none' } | { state: 'known'; name: string;
      key: string; meshLocalPrefix: string | null }`
    - `channel: string`, `duration: number`, `startedAt: number | null`, `unsaved: boolean`
    - `line: { text: string; error: boolean } | null`
- Produces actions: `loadAnalyzer(): Promise<void>`, `cancelLoad(): void`, `startCapture(channel: string, duration:
  number): Promise<void>`, `stopCapture(): Promise<void>`, `restartAnalyzer(): Promise<void>`, `addNetworkKey(add: {
  kind: KeyKind; text: string; name: string; remember: boolean }): string` (the problem, or `''`), `removeNetworkKey(id:
  string): void`, `savePcap(): void`, `newCapture(): void`, `discard(): void`, `resetSession(): void` (tests)
- Produces for Task 9: `capture: { window: FrameWindow; analyzer: Analyzer | null } | null` and `onFrames(hook)`,
  `onAnalyzer(hook)`.

Rules:
- All of it is module state, so loading and the analyzer survive moving between pages (S 5.1).
- **One restart routine with a generation number.** Results and errors of an older generation are ignored. When a start
  has finished and the keys or the board's network have changed meanwhile, it starts again.
- **The connection is watched** while capturing (S 6.3). It ends as "connection" and closes the request when `reachable`
  becomes false, when a status asked for after the start says `sniffer.active` false and the stream is still open 3 s
  later, or when the length has passed by 15 s. In the second case that same status names a radio fault.
- **A radio fault** is believed only from a status read successfully after the end. If it cannot be read, one more try,
  then "finished".
- `window.__captureLimits` (`WindowLimits`), read when a capture starts, replaces `DEFAULT_LIMITS`. It is the only test
  hook in the product code.
- The file is saved as `sniffer.pcap` through a blob URL.

```
capture_session
    loadAnalyzer
        Files load and the analyzer starts
            - state goes through "loading" and "starting" to "loaded"
            - starts no capture
            - reads the board's network
        Loading fails
            - state becomes "failed" with the kind
            - sends no capture request to the board
        Pressed again after "refused"
            - downloads past the browser's cache
        Pressed twice
            - downloads once
        Cancelled
            - state goes back to "idle"
    board's network
        Dataset with a key
            - is known, with name, key and prefix
        Empty answer
            - is "none"
        Error or no answer
            - is "unreadable"
    startCapture
        Analyzer running
            - reads the board's network before the capture request
            - restarts the analyzer when the key has changed
            - phase goes through "starting" to "capturing"
        Board's network cannot be read, or there is none
            - starts the capture
        Analyzer stopped
            - restarts it first
            - sends no capture request when that fails
        Board refuses
            - shows errorMessage()'s text
            - phase goes back to "none"
        No answer within 10 s
            - closes the request and reads the status again
            - says that the board did not answer
        Bad channel, or the border router is not running
            - says so, and "still starting after the last capture" while Thread starts
            - sends nothing
        After an earlier capture
            - window, counts and "unsaved" start over
        Limits set by a test
            - are used; without them the defaults are
    connection watch
        Quiet channel, board answers
            - goes on
        Board stops answering
            - ends as "connection" and closes the request
        Status says no capture runs, stream still open after 3 s
            - ends as "connection", or as "radio fault" when it says so
        Length passed by 15 s
            - ends as "connection"
    stopCapture
        Capturing
            - asks the board to stop
            - keeps the frames
        Board does not answer
            - closes the page's own request
            - says so
    end
        Board closed the stream
            - reason is "finished"
        Status read afterwards names a radio fault
            - reason is "radio fault"
        Status cannot be read, and the last one named an old fault
            - reason is "finished"
        Connection lost
            - reason is "connection"
            - keeps the frames
    addNetworkKey, removeNetworkKey
        Key is wrong or already there
            - returns the problem and changes nothing
        During a capture
            - restarts the analyzer with the new keys
            - does not touch the capture request
        Two keys in a row, or a key while the analyzer starts
            - leaves one analyzer, with all keys
        Analyzer not loaded
            - only changes the list
    restartAnalyzer
        Deliberate, for a key
            - is never shown as "stopped"
        It does not start
            - stays "stopped" with the reason
    savePcap
        During or after a capture
            - gives a file with the window's real frames
            - nothing is unsaved until another frame arrives
    newCapture
        After the end
            - drops the frames and goes back to the form
            - keeps channel, length, keys and the analyzer
    discard
        Starting or capturing
            - closes the capture request
            - drops the frames
            - keeps the analyzer loaded
```

- [ ] Write the tests, see them fail, implement, run the checks.
- [ ] Commit `feat(web): capture session: analyzer, capture and connection`.

---

### Task 9: The capture session: decoding

**Files:** create `src/pages/capture/capture_decode.ts`; test `tests/pages/capture/capture_decode.test.ts` (fake
analyzer, fake timers).

**Interfaces:**
- Consumes: `capture`, `onFrames`, `onAnalyzer` (Task 8), `composeFilter` (Task 3), `FrameWindow`, `frameView`,
  `translateText` (Task 7).
- Produces signals in `captureDecode`, all numbers being the capture's:
    - `counts: { received: number; held: number; gone: number; matched: number; notDecrypted: number; undecoded: number;
      withheld: number }`
    - `rows: { from: number; items: ListRow[] }`; `type ListRow = Omit<FrameRow, 'number'> & { number: number; time:
      number; withheld: boolean }`
    - `selected: { number: number; view: FrameView | null; gone: boolean; failed: boolean; hasPrevious: boolean;
      hasNext: boolean } | null`
    - `filterText: string`, `filterProblem: string | null`, `quick: ReadonlySet<QuickFilter>`, `following: boolean`
- Produces actions: `setFilter(text: string): void`, `toggleQuick(id: QuickFilter): void`, `showNotDecrypted(): void`,
  `clearFilters(): void`, `showRows(from: number, count: number): void`, `setFollowing(on: boolean): void`,
  `selectFrame(number: number): void`, `selectNeighbour(step: 1 | -1): void`

Everything asked of the analyzer is a job. This is the part that is easy to get wrong:

```
one job at a time:
    a job works out its analyzer numbers and its filter when it starts, not when it was asked for
    it translates its answer to the capture's numbers before the next job starts
    scroll, filter and selection jobs: only the latest of each kind waits
opening:  append what is new; count, rows, not decrypted; then, if the window needs it, trimming
trimming: ask how many matching frames leave (current filter, frame.number <= leavingUpTo) and for the origins;
          window.trim; replace the file; move the first row in view up by that count, not below 0
crash:    during append or replace -> window.withhold(first record not yet opened successfully)
          during frame(n)          -> mark n as failed, never ask for it again by itself
```

The pacing is S 6.3's; "the last opening took" includes its questions. After a pause of any length there is one opening.

```
capture_decode
    openings
        Frames arrive
            - opens at most once a second
            - waits 4 times the last opening time when that is longer
            - keeps the selected frame
        Timers stood still for minutes
            - opens once
        Capture ended
            - decodes the last frames
        New capture
            - counts, rows and selection start over
            - the analyzer gets a file without the old frames
    trimming
        Window is full
            - asks for the origins, then gives the analyzer the new file
            - reports how many frames have left
        Following
            - shows the last matching rows
        Not following
            - shows the same frames as before
        Not following, and they have left
            - shows the oldest ones left
        Frame selected, or rows asked for, while it runs
            - shows that frame, and those rows
        Selected frame leaves
            - keeps its fields and bytes, and is marked as gone
    analyzer stops
        During a capture
            - keeps the rows shown
            - counts the frames that are not decoded
    after a restart
        Stopped while idle, or for new keys
            - gives it all frames on the page
        Crashed while opening
            - gives it those of the failed batch as empty records
            - says how many are left out, and keeps the numbers
        Crashed on the fields of one frame
            - marks that frame as failed
            - asks for it again only when it is selected again
    setFilter
        Valid
            - shows the matching rows and their count
        Invalid
            - reports Wireshark's reason
            - keeps the rows and the count of the last valid filter
    toggleQuick
        Pressed twice
            - is back at the first list
    showNotDecrypted
        Filter typed and other kinds on
            - clears the typed filter and leaves only this kind on
    clearFilters
        Anything set
            - shows every frame
    showRows
        Asked ten times while an opening runs
            - asks the analyzer once, for the last
    setFollowing
        On
            - goes to the last rows
    selectFrame
        Frame on the page
            - stops following
            - shows its fields in the capture's numbers
        Frame that has left
            - does nothing
    selectNeighbour
        Between matching frames
            - selects the next matching one, also outside the rows in view
        At an end of the list
            - does nothing, and hasPrevious or hasNext says so
```

- [ ] Write the tests, see them fail, implement, run the checks.
- [ ] Commit `feat(web): live decoding over the rolling window`.

---

### Task 10: Asking before leaving

**Files:** create `src/state/leave.ts`, `src/pages/capture/leave_guard.ts`; modify `src/shell/search_box.tsx`,
`src/state/auth.ts` (`dropPage`), `src/pages/capture/capture_page.tsx` (the hook and the dialog, above the choice of
view, so they exist once for the form, the wide screen and the phone); tests `tests/state/leave.test.ts`,
`tests/state/auth.test.ts`, `tests/pages/capture/leave_guard.test.tsx`, `tests/shell/search_box.test.tsx`,
`tests/pages/capture/capture_page.test.tsx`.

**Interfaces, produced:**
- `state/leave.ts`: `holdLeaving(ask: (go: () => void) => void): () => void` (returns the release); `leave(go: () =>
  void): void`, which calls `go` at once when nothing holds; `onPageDropped(hook: () => void): () => void`;
  `pageDropped(): void`, which `dropPage` calls first: it releases the hold, runs the hooks and deletes `capture:keys`
  from the browser
- `leave_guard.ts`: `useLeaveGuard(armed: boolean): { asking: boolean; stay(): void; leaveAndDiscard(): void }`,
  `frameOpen: Signal<boolean>`, `openFrame(): void`

`armed` is: starting or capturing, or ended with unsaved frames. Link clicks are caught on `window` in the capture
phase; clicks that open another tab or a download are left alone. If the page is removed while capturing without an
answer (the login screen takes over), the session is discarded.

How Back is held (tried in Chromium, all the cases below). The `popstate` listener runs in the capture phase, so the
router does not see an event that is held back:

```
entries of this page: plain, then "guard" (same address), then "guard + frame" (a frame's screen on a phone)

arm:      if the current entry is not a guard: push a guard
mount:    read from the current entry whether it is a guard; on a frame entry go back one
popstate:
    our own "leave" at work             -> let it pass
    a frame is open, now on this page and not on a frame entry
                                        -> close the frame; push a guard if armed and none is there
    now on this page's frame entry      -> open the selected frame again
    now on this page's guard            -> nothing
    armed                               -> hold the event; remember 2 steps if now on this page, else 1;
                                           push a guard at once; ask
    came from the guard to the plain entry -> hold the event; go back one more
leave:    disarm, discard; after Back go back by the remembered steps, after a link go there
```

```
leave
    leave
        Nothing holds, or released
            - goes at once
        Held
            - asks and does not go
    pageDropped
        Held, with keys remembered
            - releases the hold, also for closing the tab
            - runs the hooks
            - deletes the remembered keys
auth
    logout, in this tab or another
        Capture running
            - the page reloads without a question
            - the capture is discarded
leave_guard
    leaving
        Link in the UI, a search result, or Back, during a capture
            - asks, and stays on the page until answered
        Back again while it asks, or two steps back at once
            - stays on the page and goes on asking
        Leave and discard
            - discards the capture
            - goes to the page that was asked for
        Leave and discard on a page opened directly
            - discards the capture
        Stay
            - changes nothing
            - asks again the next time
        Second capture on the same page
            - one Back asks
        Page reloaded while on the guard entry
            - one Back leaves
        Click that opens a new tab
            - does not ask
        Closing or reloading the tab during a capture
            - the browser asks
        Capture ended, frames not saved
            - asks
        Capture ended, frames saved, or no frames
            - does not ask
            - one Back leaves the page
        Back from one frame on a phone
            - returns to the list
            - does not ask
        Forward after that
            - opens the selected frame again
        Login screen takes the page's place
            - discards the capture
capture_page
    leaving is asked
        On the form while starting, on a wide screen, on a phone
            - shows the dialog, with "Stay" focused
        While capturing, with frames
            - says "Stop the capture?" and the number of frames
        Without frames
            - says "Leaving this page stops the capture."
        After the end, not saved
            - says "Leave without saving?"
```

- [ ] Write the tests, see them fail, implement, run the checks. The dialog uses `Modal`: `ConfirmDialog` always says
  "Cancel".
- [ ] Commit `feat(web): ask before leaving a running capture`.

---

### Task 11: Before the capture

**Files:** create `setup_view.tsx`, `analyzer_box.tsx`, `keys_panel.tsx`, `key_dialog.tsx` in `src/pages/capture/`, with
CSS modules where needed; modify `capture_page.tsx`; tests `tests/pages/capture/setup_view.test.tsx`,
`analyzer_box.test.tsx`, `keys_panel.test.tsx`, `capture_page.test.tsx` (today's effects move under "In a file" and "In
Wireshark").

**Interfaces:** consumes `captureSession` and its actions; reuses `Segmented`, `Field`, `Panel`, `Button`, `Chip`,
`Modal`, `CopyField`, `MessageLine`.

Order and texts: S 5.9, sketches 1 to 4 and 8, on a phone 9 and 10. Default length 10 min (sketch 1; today 1 min). Until
Task 12 a running capture shows today's running panel with **Stop capture**.

```
capture_page
    render
        Opened
            - requests nothing from the CDN
            - shows "Load packet analyzer" and no "Start capture"
        "In a file"
            - shows today's download link for the channel and length
            - shows no analyzer box and no keys
        "In Wireshark"
            - shows today's command for the channel and length
        Loading failed
            - keeps form, keys and menu usable
        "Save to a file instead"
            - switches to "In a file" with the same channel and length
            - starts no capture
        Capture started elsewhere
            - shows the running panel with "Stop capture" and no frame list
        Before the start
            - says that the page must stay open, on a phone also the screen on
            - says what happens to Thread devices
        "1 h" with "On this page"
            - says how many frames the page keeps
        Starting
            - switches the button off and says that Thread is stopping
analyzer_box
    render
        Not loaded
            - names the size and cdn.jsdelivr.net
        Loading
            - shows "14 of 22 MB" and a progress bar with its value, and offers "Cancel"
            - moves focus to "Cancel"
        Downloaded, starting
            - says "Starting the analyzer…"
        Unreachable
            - says that no capture has started and that Thread keeps running
            - offers "Try again" and "Save to a file instead"
            - "Details" holds the URL and the reason
            - moves focus to the error's title
        CDN answered with an error
            - names the HTTP status, not "no answer"
        Refused
            - says "The packet analyzer was refused", with the same buttons
        Unsupported
            - says "This browser cannot run the packet analyzer"
            - offers only "Save to a file instead"
        Loaded
            - offers "Start capture"
            - moves focus there only when it was in the box
        Analyzer stopped or restarting
            - offers "Restart analyzer" and no "Start capture"
keys_panel
    render
        Always
            - says where keys stay and that they are never sent
        Board's network known
            - lists it first as "Always used", without "Remove"
        Not read yet, no Thread network, or not readable
            - says which, in the board's row
        Keys added
            - shows name and last four digits, never the whole key
            - marks the remembered ones
        "Remove"
            - removes the key
            - moves focus to the next "Remove", else to the add button
key_dialog
    submit
        Valid key
            - adds it and closes
        Invalid or repeated key
            - shows the reason under the field and stays open
        "Remember this key in this browser"
            - is off at first
            - says that the key is stored unencrypted and who can read it
        During a capture
            - says that the analyzer restarts and the capture goes on
```

- [ ] Write the tests, see them fail, implement, run the checks.
- [ ] Compare with sketches 1 to 4 and 8 at 1280 px, in the light and the dark theme.
- [ ] Commit `feat(web): packet capture setup with the analyzer and network keys`.

---

### Task 12: The live view on a wide screen

**Files:** create `live_view.tsx`, `frame_list.tsx`, `filter_bar.tsx`, `frame_fields.tsx`, `frame_bytes.tsx` in
`src/pages/capture/`, with CSS modules; modify `capture_page.tsx` (page width without the 48rem limit while frames are
shown); tests of the same names under `tests/pages/capture/`.

**Interfaces, produced** (Task 13 reuses them):
- `FrameList({ compact }: { compact: boolean })`: rows of a fixed height, draws those in view plus 10 on each side. One
  Tab stop with `role="grid"`, `aria-rowcount`, `aria-rowindex`, `aria-selected` and `aria-activedescendant`; focus
  stays on the list, so a row that is removed cannot take it away.
- `FilterBar({ compact })`, `FrameFields({ view, selected, onSelect, onBytes })`, `FrameBytes({ view, selected, perRow
  })`; `view` is the `FrameView` of Task 7
- `CaptureEnd()`: the "Ended" and "Ended early" line with its buttons
- `Announcer()`: one polite live region for the messages of S 5.10

```
live_view
    render
        Capturing
            - shows channel, time left, frames, dropped, "Save .pcap" and "Stop capture"
        Capture started
            - moves focus to the status heading
        No frame yet, none matches, or none selected
            - says which, and offers "Clear filters" when none matches
        Older frames have left
            - says how many, that they cannot be brought back, and how to keep all next time
        Frames dropped
            - says how many, also after the end
        Frames not decrypted
            - says how many and names both causes, with "Show them" and "Keys"
        Decoding again
            - says so, and that the capture goes on only while it does
        Frames left out
            - says how many, and that the saved file has them
        Analyzer stopped, capture ended
            - does not say that a capture is running
        Analyzer stopped, capture running
            - says that the capture is still running
            - says up to which frame the list goes and how many are not decoded yet
            - offers "Restart analyzer" and "Save .pcap"
        Ended, by a radio fault, or by a lost connection
            - shows the text for its cause, with "Save .pcap" and "New capture"
            - says how many frames are still here when older ones have left
            - says that Thread is back only when the board's status says so
            - moves focus to the line only when it was on "Stop capture"
        "New capture", frames not saved
            - asks, with "Keep them" focused, "Save .pcap" and "Discard and continue"
        "New capture", frames saved or none
            - goes to the form, with focus on its heading
        Announcements
            - say start, end with its cause, analyzer stopped and decoding again, once each
            - say the first time that frames left or were dropped
            - do not say time left, counts or new rows
frame_list
    render
        Thousands of frames
            - draws only the rows in view and a few around them
            - scrolls as long as all of them
        New frames while following
            - stays at the end
        Scrolled up, or a frame selected
            - stops following and stays where it is
            - the button reads "Follow new frames"
        Scrolled back to the end, or that button pressed
            - follows again
        Older frames leave while it does not follow
            - keeps the same rows at the same height on the screen
        Selected row
            - has a bar at its left
        Info with HTML in it
            - shows it as text
    keyboard
        Up, Down, Home, End, Page Up and Page Down on the list
            - select a frame and bring it into view
        Tab
            - passes the list in one step
filter_bar
    typed filter
        Typing pauses, or Enter
            - applies the filter
        Invalid
            - shows the reason and marks the field
            - keeps the rows of the last valid filter
            - announces it on Enter or when the field is left, not after a pause
    quick filters
        Pressed
            - switches the filter and says so to assistive technology
    count
        Always
            - shows "<matching> of <frames on the page> frames"
frame_fields
    render
        Frame selected
            - shows its fields as a tree, with only the innermost protocol open
        Field that refers to a frame on the page
            - links to it by its number in the capture
        Field that refers to a frame that has left
            - shows the number without a link
        Selected frame has left the page
            - says "This frame has left the page"
        Frame that crashed the analyzer
            - says "This frame could not be decoded."
        Enter on a field
            - does what its "Bytes" button does
frame_bytes
    render
        Several byte views
            - has a tab for each, in their order, used with the arrow keys
        Field selected
            - opens its byte view
            - marks its bytes
        Field without bytes
            - marks nothing
```

- [ ] Write the tests, see them fail, implement, run the checks. "The tree" uses `role="tree"` with arrow keys; the
  list's column headings are `columnheader` cells of its grid.
- [ ] Compare with sketches 5 to 7 at 1280 px and at 800 px, in both themes. At 844 x 390 and 640 x 360 frames are
  visible and only the row with "Stop capture" stays in place.
- [ ] Commit `feat(web): live frame list, filters, fields and bytes`.

---

### Task 13: The phone

**Files:** create `phone_view.tsx`, `more_sheet.tsx` in `src/pages/capture/`, with CSS modules; modify
`capture_page.tsx` (`useMedia(PHONE_QUERY)`); tests of the same names.

**Interfaces:** consumes the components of Task 12 with `compact`, `openFrame` and `frameOpen` of Task 10.

```
phone_view
    render
        List
            - shows two lines per frame
            - offers every quick filter in one row
            - keeps "Stop" above the list
        Frame tapped
            - opens it on its own screen, with "Fields" first and focus on its title
        Field with others inside tapped
            - selects it and opens or closes it
        "Bytes" of a selected field
            - opens the Bytes tab in the field's byte view
            - marks its bytes and names the field
            - shows 8 bytes to a row
        "Previous" and "Next"
            - go through the filtered list, and are off at its ends
            - keep focus and announce the new title
        "All frames"
            - shows the list where it was left, with focus on that frame
        Analyzer stopped, older frames gone, ended
            - shows the same texts and buttons as the wide screen
        Turned to a wide screen with a frame open
            - keeps the frame selected
more_sheet
    render
        Opened
            - shows frames, dropped and not decrypted
            - offers "Pause list", "Save .pcap" and "Keys"
        One chosen
            - does it and closes
        Escape, or a tap outside
            - closes it and gives focus back to "More"
        "Keys", then closing the dialog
            - gives focus back to "More"
```

- [ ] Write the tests, see them fail, implement, run the checks.
- [ ] Compare with sketches 9 to 17 at 390 x 844, in both themes. Check that nothing scrolls sideways at 320 px except
  the quick filters.
- [ ] Commit `feat(web): packet capture on a phone`.

---

### Task 14: End-to-end tests

**Files:** create `e2e/capture_board.ts`, `e2e/capture.spec.ts`; modify `playwright.config.ts`: a project `capture` for
this file with `channel: 'chromium'` and the base URL `http://board.test:8767`, mapped to 127.0.0.1 by
`--host-resolver-rules`, so the page is as insecure as on a board; `tools/docs_preview.py` if it refuses that host;
`Makefile` and the CI step if the full Chromium needs installing.

**Interfaces, produced** (`capture_board.ts`):
- `stubCdn(page, how: 'ok' | 'blocked' | 'changed')`: answers the CDN's three URLs from `tests/analyzer/node_modules`,
  with `Access-Control-Allow-Origin: *`; "changed" flips one byte of `wiregasm.wasm.gz`.
- `captureServer(page): Promise<{ feed(records); end(); closed: Promise<void> }>`: a small local server that streams.
  `/device/sniffer.pcap` is continued to it, so the page's real request is used. `closed` tells that the page closed it.
- `stubBoard(page)`: the dataset from `captures.json`, a status that follows the capture, and `DELETE /device/sniffer`.
- `smallWindow(page, limits)`: sets `window.__captureLimits` before the page loads.

```
capture
    conditions
        - the page is not a secure context
    load and capture
        - nothing goes to the CDN before the button
        - the test captures show decoded frames
        - a new frame appears within 3 s
    CDN blocked
        - the error shows, the menu and "In a file" work, the board got no capture request
    changed file
        - the analyzer is refused
    keys
        - the Zigbee capture decodes only after its key is added, and the capture goes on
    sealed frame
        - from the worker, a no-cors request reaches no server
        - from the frame, neither a request nor a navigation reaches a server
    crash
        - the crash capture stops the analyzer, and "Restart analyzer" shows the frames after it
        - "Save .pcap" has all its bytes
    rolling window with small numbers
        - older frames leave, numbers stay, and encrypted frames stay readable
        - a list that does not follow stays in place
    leaving, on a wide screen and at phone size
        - a link, the search and Back twice ask; "Stay" stays; "Leave and discard" goes there
        - after "Leave and discard", and after closing the page, the capture's connection is closed
    phone size
        - list, frame, bytes and Back work
    keyboard only
        - load, start, select a frame, reach its bytes, stop, new capture
    whole flow
        - no console error
```

- [ ] Write the specs and make them pass: `make web-build web-e2e`. A worker that merely ends sends no event, so the
  crash test uses the crash capture.
- [ ] Commit `test(web): packet capture end to end with the real analyzer`.

---

### Task 15: A vanished browser ends the capture (firmware)

**Only with the user's yes.** Without it, skip this task and let `docs/sniffer.md` say that Thread can stay off until
the time is up when a phone or computer drops off the network.

**Files:** modify `p4/components/device_api/device_api.c` (`pcap_task`); test `p4/pytest/test_sniffer.py`; docs
`docs/api.md`, `CHANGELOG.md`.

```
device_api
    pcap_task
        Client vanishes on a quiet channel
            - ends the capture within 20 s
            - Thread comes back
        Client is there, channel is quiet for a minute
            - goes on
        Sending fails
            - stops the capture and closes the connection
```

- [ ] Write the on-board tests. The vanishing client runs in a container that is taken off its Docker network, which
  sends nothing.
- [ ] Turn on keepalive for the request's socket with 10 s idle, 2 s interval, 3 tries, as `rcp_proxy` does, and turn it
  off again before the connection goes back to the server. After a failed send, ask the server to close the session.
- [ ] Run `make build` and `make test-host`. Expect no failure. The on-board tests run in Task 16.
- [ ] Commit `fix(device_api): a vanished client ends the capture`.

---

### Task 16: Docs, review and the board

**Files:** `docs/sniffer.md`, `docs/web-ui.md`, `docs/development.md` (the test captures), `NOTICE`,
`src/pages/about/logic.ts` with its test, `e2e/docs_shots.spec.ts`, `docs/images/capture*.png`, `CHANGELOG.md` (section
"Unreleased").

- [ ] `docs/sniffer.md`: capturing on the page comes first; the internet need and what the CDN sees (S 6.2); that the
  page must stay open; keys and where they stay; the rolling window; that `frame.number` counts inside the window; what
  "not decrypted" means; the limits of S 6.4 (other prefixes, SRP ports of other makers); that absolute dates are not
  real. "In a file" and "In Wireshark" stay as they are.
- [ ] `NOTICE` and the About page name Wiregasm 2.1.0, GPL-2.0-or-later, loaded from cdn.jsdelivr.net by the browser and
  not part of the firmware.
  ```
  about/logic
      LICENCES
          On the list
              - names Wiregasm, its licence and that the browser loads it
  ```
- [ ] Retake the screenshots with `make docs-screenshots IMAGE=<file>`: before the capture, live, one phone screen. The
  live ones use the test captures.
- [ ] Run everything once: `make web-lint web-test web-build web-size web-e2e test-tools`. Expect no failure.
- [ ] Commit `docs: packet capture in the browser`.
- [ ] Whole-branch review by a fresh reviewer; fix what it finds.
- [ ] One pass on a board, after the fixes. Lease `nano-db-a`, read `app.version` first, install this build, and leave
  the board as found:
    - a live Thread capture decodes with the board's own key;
    - Thread comes back after each ending: time is up, Stop, tab closed during a capture, network cable of the computer
      pulled (the page must say "connection");
    - the on-board tests of Task 15, if it was done;
    - 15 minutes with a full window, with small limits set in the browser's console before the start;
    - one real phone: its own Back button pressed twice, and its screen locked for a minute during a capture;
    - real Zigbee traffic and Safari, if there is a device for it.
- [ ] Report what was checked and what was not. Ask before pushing or opening the PR.
