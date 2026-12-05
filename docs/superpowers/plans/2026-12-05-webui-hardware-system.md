# Web UI redesign, Plan 2: Hardware and System pages — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the rest of the rescue path in the new UI: Radios, Ethernet (setup, interfaces, TREL, mDNS, hostname,
time), USB/IP, Firmware (with the update check that runs only while the page is open), Logs, Packet capture and
About. Plan 1's deferred minor findings are fixed first.

**Architecture:**
- Each page is `p4/web/src/pages/<page>/`: a `logic.ts` of pure functions ported from the old `static/<page>.js`,
  plus components that only render and wire events (`STYLEGUIDE.md`, "Web UI").
- Shared machinery the old `DeviceKit` gave every page moves into the app once, before the pages:
  - one board-wide **operation lock**, which replaces `runOp`;
  - the **reboot wait** (`waitForBoard`), taken out of the Board page;
  - a **page poller** hook;
  - a handful of form primitives.
- Pages read `/device/status` and `/device/network` from the Plan 1 board store; they never poll those themselves.
- An action's state (its result line, a running wait) lives in module-level signals, not in component state. Leaving
  a page and coming back therefore keeps it.
- No firmware or API change: every page uses the endpoints that exist today (spec, Non-goals).

**Tech Stack:** as Plan 1. Preact 10, `@preact/signals`, `preact-iso`, Vite, TypeScript (strict), Biome, Vitest with
`@testing-library/preact` and happy-dom, Playwright. No new runtime dependency.

**Spec:** `docs/superpowers/specs/2026-12-03-webui-redesign-design.md`. **Plan 1:**
`docs/superpowers/plans/2026-12-03-webui-foundation.md`, whose Global Constraints still hold and are repeated below
where this plan relies on them.

**Styleguide:** `STYLEGUIDE.md`, section "Web UI (`p4/web/`)":
- source layout `api/ state/ shell/ pages/<page>/ ui/ lib/ styles/`;
- `snake_case` file names;
- pure logic in `logic.ts` or `lib/`;
- `ApiResult` errors and `errorMessage()`;
- CSS Modules with tokens only;
- tests mirror `src/`, nested `describe(module) > describe(function) > describe(scenario) > it(effect)`;
- Biome lint.

Every task follows it. Task 1 adds one rule to it (shared words).

## Roadmap

Plan 2 of 4 (see Plan 1, "Roadmap"). It stacks on the Plan 1 branch: work happens on `feat/webui-redesign-plan2`,
cut from `feat/webui-redesign-modern-8c55f9`, and its PR targets that branch (PR #71's head).

## Behaviour spec: the old page tests

Each page task starts by listing the cases of its old test files as behaviours:

| Task | Old tests (pytest items) |
| --- | --- |
| 3 | `test_usbip_page.py` (48) |
| 4 | `test_capture_page.py` (26) |
| 5 | `test_logs_page.py` (111) |
| 6–7 | `test_radios_page.py` (181, many tagged for other pages) |
| 8–9 | `test_ethernet_page.py`, `test_names_page.py`, `test_time_page.py` (199) |
| 10–11 | `test_firmware_page.py` (115+) |
| 12 | none for About (static checks only) |
| 1–2, 13 | the shared cases of `test_device_pages.py` (121) |

Each case becomes a new test, or is listed as dropped or changed, with a reason. The lists go into the PR description
under "Old page tests → new tests", the same way as in PR #71. Behaviour inventories of every old page exist from the
planning session; the controller hands each implementer the one for its page (they are working notes, not committed).
The old test file stays the authority where the two differ.

**Intentional changes, decided here (my calls), so implementers do not re-decide them:**
- **Native `confirm()` becomes `ConfirmDialog`**, the native `<dialog>` that the Board page already uses.
- **Section-visibility gating goes.** Today's pollers stop while their section is scrolled off screen
  (IntersectionObserver). A page in the SPA is the visible page, so only `document.hidden` pauses polling.
- **One trial banner.** The global trial banner from Plan 1 replaces every page's own banner and `#confirmMsg`. The
  Ethernet page's banner wording ("These settings are on trial") folds into the global one.
- **Reboots end in "Back", not a reload,** except after a firmware install (Task 11).
  - Texts saying "this page reloads when it is back" become "this page updates when it is back".
  - A firmware install reloads the page, because the new image brings a new UI whose hashed assets differ.
- **Radios' mode carousel becomes a radio group of mode cards** (no arrows or dots). The cards and their disabled
  reasons stay.
- **"Copy" uses `copyText`/`CopyField` from Plan 1** (selection fallback on plain `http://`).
- **Logs' fullscreen stays a CSS class** (not the Fullscreen API). Escape leaves it.
- **About reads `/get_properties` once and shows dashes when it fails.** It does not use the old `sessionStorage`
  cache. About is not a rescue page, so a Thread GUI call is allowed there and nowhere else in this plan.
- **Links to old pages** (`/radios.html`, `/usbip.html`, `/firmware.html` …) become in-app links, taken from `NAV`.

## Global Constraints

- **Branch:** all work lands on `feat/webui-redesign-plan2`. The PR targets `feat/webui-redesign-modern-8c55f9`.
  Nothing merges to master.
- **Old UI:** keeps working unchanged at `/` and its `.html` names. `make test-tools` keeps passing; the old page tests
  stay until Plan 4.
- **API:**
  - Only endpoints in `docs/api.md` are used; no firmware change.
  - Every page in this plan except About calls only `/device/...`.
  - About may call `GET /get_properties` once.
- **Rescue:** Radios, Ethernet, Firmware and Logs work with the radio in fault, during a packet capture, with Thread
  stopped and with no Thread network. Nothing on them waits on a Thread REST or Thread GUI call.
- **No internet:**
  - `GET /device/update?check=true` is sent only by the Firmware page, only while it is open, in two cases:
    - on open, when the cached state is `never` or `checked_age_s > 3600` (strictly greater);
    - on "Check again".
  - Nothing else makes the board contact the internet.
- **Polling** (all pause while `document.hidden`; page pollers also pause while an operation runs):
  - The board store, unchanged: `/device/status` every 5 s, `/device/network` every 10 s, `/device/zigbee` every 5 s
    while Zigbee runs, `/device/update` (cached) every 600 s.
  - Radios: `/device/channels` then `/device/usb`, every 5 s; every 2 s while any channel is `starting`.
  - Ethernet: `/device/names` and `/device/time`, every 10 s each. Network and status come from the store.
  - USB/IP: `/device/usbip` every 3 s.
  - Firmware: `GET /device/update` once on open; every 5 s while its state is `checking`. Status comes from the store.
  - Logs: `GET /device/logging` on open; every 2 s, at most 10 times, while syslog is `resolving`. Nothing else.
  - Capture: status from the store, plus one store refresh 1.5 s and one 5.5 s after Start.
  - About: one GET each of `/get_properties`, `/device/names`. Status from the store.
- **Timeouts:**
  - GET: 5000 ms. The reboot-wait probe (`/device/diag`): 3000 ms.
  - PUT `/device/channels/{id}`: 20000 ms. DELETE channel and PUT `/device/usb`: 10000 ms.
  - PUT `/device/usbip`, `/device/names`, `/device/time`: 10000 ms. PUT `/device/logging`: 5000 ms.
  - Install POSTs (`/device/ota`, `/device/ota/url`, `/device/radio/firmware`, `/device/update`,
    `/device/radio/recover`): no timeout. The board holds the request until the job ends.
- **Upload limits:**
  - Bundle: 10,485,804 bytes, shown as "Up to 10 MB".
  - Radio firmware: 1,572,864 bytes, shown as "Up to 1.5 MB".
- **Reboot wait:**
  - Probe `/device/diag` every 2000 ms for at most 180000 ms.
  - The board is back when a probe answers after a failed one, or when the probed uptime is lower than the baseline.
  - The baseline is the store's last `status.uptime_s`.
- **Words:** sentence case, the docs' vocabulary ("radio", "Thread channel", "Zigbee channel"). Keep today's texts
  unless this plan lists a change. Server text renders as text only; no `dangerouslySetInnerHTML` anywhere.
- **Size budget** (Plan 1, enforced by `make web-size`):
  - packed new UI at most 400 KB;
  - first-screen JS + CSS at most 90 KB gzipped;
  - first load at most 6 requests under `/ui/`.
- **Breakpoints:** phone below 700 px, tablet 700–1099 px, wide 1100 px and up.
- **On-board checks:** no flashing inside tasks. One batched on-board pass after review (see the end).

## Review Focus

1. **A firmware install replaces the web image while the page is open.**
   - The running app's hashed assets no longer exist on the board.
   - Expected: after the board is back, the page reloads itself once and then shows the "Update done: …" note.
   - Pinned in Task 11.
2. **The user leaves a page while its operation runs** (a held install POST, a reboot wait, a Radios move).
   - Expected:
     - the operation goes on;
     - every page's actions stay disabled until it ends;
     - coming back shows the progress or result line;
     - no second operation can start from another page.
   - Pinned in Task 2, and in each page task's "leave and come back" scenario.
3. **Network settings that move the board to another address or VLAN.**
   - The old origin never answers again.
   - Expected: the reboot wait gives up after 3 minutes with the text naming the new address (`reachText`), and the
     controls come back.
   - Pinned in Task 8.
4. **The board refuses an action** (409 busy, 503 not started, 400 with `detail`).
   - Expected:
     - the action's own line shows `errorMessage()` (or the page's special text);
     - the controls are enabled again;
     - nothing is retried;
     - for Logs, the controls snap back to the last good reply.
   - Pinned in every page task.
5. **The board's text is hostile or long** (radio labels, log lines, USB product names, release notes URLs).
   - Expected: shown as text; long values wrap at group boundaries (`Row`, `CopyField` from Plan 1). Links are made
     only from `https:` URLs.
   - Pinned in Task 1 (a Biome rule) and Tasks 3, 5, 7 and 10.

---

### Task 1: Plan 1's deferred minors — shared words, formats, hrefs and clocks

**Files:**
- Create: `p4/web/src/lib/words.ts`, `p4/web/src/lib/clock.ts`
- Modify:
  - `p4/web/src/shell/nav.ts`: `hrefFor(id)`;
  - `shell/status_logic.ts`, `shell/top_bar.tsx`, `shell/trial_banner.tsx`, `pages/overview/logic.ts`: hrefs and
    words from the new modules;
  - `lib/format.ts`: `pct`, `groupNumber`, `bytesText`;
  - `state/poller.ts`, `shell/offline_banner.tsx`, `shell/trial_banner.tsx`, `pages/board/logic.ts`: the clock;
  - `biome.json`: `noDangerouslySetInnerHtml` as an error;
  - `STYLEGUIDE.md`, Web UI section: one bullet, "Shared words: mode, stack and radio names come from
    `lib/words.ts`; routes from `hrefFor()`".
- Test: `tests/lib/words.test.ts`, `tests/lib/clock.test.ts`, `tests/lib/format.test.ts`, `tests/shell/nav.test.ts`,
  plus the existing shell and Overview tests updated to the new texts.

**Interfaces:**
- Produces:
  - `hrefFor(id: string): string`: the `route` of the `NAV` item with that id. It throws on an unknown id, so a typo
    fails the tests.
  - `words.ts`:
    - `MODE_NAMES: Record<'off' | 'otbr' | 'rcp-proxy' | 'ziggurat', string>`, with today's Radios names: "Off",
      "Thread border router", "RCP proxy", "Zigbee (Ziggurat)";
    - `MODE_SHORT`: "Off", "Thread", "RCP proxy", "Zigbee";
    - `STACK_NAMES: Record<'thread' | 'zigbee', string>` ("Thread", "Zigbee").
  - `clock.ts`: `monotonicMs(): number` (`performance.now()`) for intervals and waits, and `wallMs(): number`
    (`Date.now()`) only for wall-clock displays.
  - `format.ts`:
    - `pct(value: number, digits = 1): string` gives `"12.3 %"`, with a narrow no-break space (U+202F) before `%`.
    - `groupNumber(n: number | null | undefined): string` groups thousands with U+202F and gives `"-"` for null.
    - `bytesText(bytes: number): string`, 1024-based: "0 B", "500 B", "4 KB", "64 KB", "1 MB", "408 KB". One
      decimal when the value is under 100 and the unit is above B; otherwise an integer.

  Overview, Board and every later page use these, and no other copy of the same wording.

BDD skeleton:

```
nav.hrefFor
    On a known id
        - returns that item's route ("radios" → "/ui/radios")
    On an unknown id
        - throws
words
    On every mode id the board sends
        - MODE_NAMES and MODE_SHORT have a non-empty entry
format.pct
    On 12.34
        - returns "12.3 %" with U+202F before %
    On 100
        - returns "100.0 %"
format.groupNumber
    On 11950
        - returns "11 950" with U+202F
    On null or undefined
        - returns "-"
format.bytesText
    On 0, 500, 4096, 65536, 1048576, 417792
        - returns "0 B", "500 B", "4 KB", "64 KB", "1 MB", "408 KB"
    On 1536
        - returns "1.5 KB"
clock.monotonicMs
    On the wall clock jumping back
        - poller delays and reboot-wait limits are unaffected (poller test with a mocked performance.now)
shell, overview, board (existing suites)
    On every link to a page
        - the href equals hrefFor(<id>) (no NAV route literal outside nav.ts; checked by a test that greps src/)
    On load and temperature percentages
        - Overview and Board show the same pct format
lint
    On any dangerouslySetInnerHTML in src/
        - make web-lint fails
```

- [ ] **Step 1: Write the failing tests**: the new `words`, `clock`, `format` and `hrefFor` tests; update the
  existing shell, Overview and Board expectations to the unified texts; and add a test that `src/` holds no NAV route
  literal (`'/ui/'`, `'/ui/radios'`, …) outside `shell/nav.ts`. Asset paths such as `/ui/licenses.txt` are not routes.
- [ ] **Step 2: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/task1-red.log`.
- [ ] **Step 3: Implement** the modules and replace the literals. Add the Biome rule and the `STYLEGUIDE.md` bullet.
- [ ] **Step 4: Run; expect a pass.**

  ```bash
  bash -c 'make web-test && make web-lint && npm --prefix p4/web run typecheck' 2>&1 | tee <scratch>/task1-green.log
  ```
- [ ] **Step 5: Commit** — `refactor(web): one source for hrefs, mode names, percent and byte formats; monotonic timers`.

### Task 2: Shared page machinery — operation lock, reboot wait, page poller, form primitives

**Files:**
- Create:
  - `p4/web/src/state/operation.ts`
  - `p4/web/src/state/board_wait.ts`: moved out of `pages/board/logic.ts`
  - `p4/web/src/state/use_page_poller.ts`
  - `p4/web/src/ui/` primitives, each with a `.module.css`: `chip.tsx`, `segmented.tsx`, `field.tsx`,
    `message_line.tsx`, `switch.tsx`, `file_drop.tsx`, `fold.tsx`, `modal.tsx`, `page_sections.tsx`
- Modify:
  - `pages/board/logic.ts` and `board_page.tsx`: use `board_wait` and `operation`;
  - `ui/confirm_dialog.tsx`: built on `Modal`.
- Test: `tests/state/operation.test.ts`, `tests/state/board_wait.test.ts`, `tests/state/use_page_poller.test.tsx`,
  one test file per primitive under `tests/ui/`; the existing Board tests keep passing.

**Interfaces:**
- Consumes: `request`, `createPoller`, store `status`, `refreshStatus`, `clock.monotonicMs` (Task 1).
- Produces:
  - **Operation lock** (`operation.ts`):
    - `operation: ReadonlySignal<{ label: string } | null>`.
    - `runOperation<T>(label: string, fn: () => Promise<T>): Promise<T | null>` returns null, and runs nothing, while
      another operation runs. Otherwise it holds the lock until `fn` settles.
    - `holdOperation(label: string): { release(): void } | null` is for flows that keep the lock past `fn`, such as a
      reboot wait.
    - Pages disable their action buttons while `operation.value !== null`.
  - **Reboot wait** (`board_wait.ts`):
    - Moved from Plan 1: `bootObserved`, `REBOOT_WAIT_STEP_MS`, `REBOOT_WAIT_MAX_MS`, `GIVE_UP_TEXT`.
    - `waitForBoard(signal: AbortSignal): Promise<'back' | 'gave_up' | 'aborted'>` takes its baseline from the
      store's last `status.uptime_s` (null when unknown).
    - `afterBoardBack(kind: 'refresh' | 'reload'): void`: `'refresh'` refreshes the store, `'reload'` calls
      `location.reload()`.
  - **Page poller** (`use_page_poller.ts`): `usePagePoller(task: () => Promise<boolean>, periodMs: number,
    opts?: { fastMs?: () => number | null }): { refreshNow(): void }`.
    - It wraps `createPoller` for the life of the component.
    - It skips ticks while an operation runs, and runs once as soon as the operation ends.
    - `fastMs` returning a number shortens the next delay (Radios' 2 s while `starting`).
  - **Primitives** (props named here are the contract):
    - `Chip({ tone: 'ok' | 'warn' | 'bad' | 'plain', children })`: text always present; colour is never the only
      signal.
    - `Segmented<T>({ label, options: { value: T; text: string; disabled?: boolean }[], value, onChange })`: a group of
      buttons with `aria-pressed`, keyboard reachable.
    - `Field({ label, hint?, error?, children })`: wires `aria-describedby` and sets `aria-invalid` when there is an
      error. The error is in a `role="alert"` element that is rebuilt only when its text changes.
    - `MessageLine({ text, tone: 'plain' | 'error' })`: `role="status"`, `aria-live="polite"`.
    - `Switch({ label, checked, disabled, onChange })`: `role="switch"`.
    - `FileDrop({ label, accept?, maxBytes, file, onFile, disabled })`: a drop zone plus a file input.
      - It shows the chosen name.
      - Dropping beside the zone does not navigate the browser.
    - `Fold({ title, summary, open, onToggle, children })`: a disclosure with `aria-expanded`.
    - `Modal({ open, title, onClose, children, footer })`: native `<dialog>` opened with `showModal`. A backdrop
      click and Escape close it.
    - `PageSections({ sections: { id, title, summary?, content }[] })`: the spec's rule for long pages.
      - On wide and tablet screens: every section open, with an "On this page" index of in-page links above them.
      - On phones: each section is a `Fold`, closed except the first.
      - The Ethernet (Tasks 8–9) and Firmware (Task 11) pages use it.

BDD skeleton:

```
operation.runOperation
    On no operation running
        - sets operation to {label} while fn runs and clears it when fn resolves
        - clears it when fn rejects, and rethrows
    On an operation already running
        - returns null and does not call fn
operation.holdOperation
    On release()
        - clears operation; a second release() does nothing
board_wait.bootObserved
    (the Plan 1 cases, moved unchanged)
board_wait.waitForBoard
    On a failed probe, then an answer
        - resolves 'back'
    On no failed probe and an uptime lower than the store's status.uptime_s
        - resolves 'back'
    On no store status yet and steady answers
        - resolves 'gave_up' after 180 s (fake timers, monotonic clock)
    On abort
        - resolves 'aborted' and sends no further probe
board_wait.afterBoardBack
    On 'refresh'
        - calls refreshStatus and refreshNetwork; does not reload
    On 'reload'
        - calls location.reload once
usePagePoller
    On mount
        - runs the task at once, then every period
    On unmount
        - stops; no later task runs
    On an operation running
        - skips ticks; runs once right after the operation ends
    On fastMs returning 2000
        - the next tick comes after 2000 ms instead of the period
Chip / Segmented / Field / MessageLine / Switch / FileDrop / Fold / Modal
    On render
        - exposes the ARIA contract listed in Interfaces (pressed, describedby, invalid, live, switch, expanded)
    On Field error text unchanged across renders
        - the alert element is not replaced (no repeated announcement)
    On FileDrop drop of a file
        - calls onFile with it and shows its name
    On FileDrop drop beside the zone
        - the drop event's default is prevented
    On Modal Escape or backdrop click
        - calls onClose
    On PageSections at 1280 px
        - every section is open and the index links to each section id
    On PageSections at 375 px
        - each section is a closed Fold except the first; opening one shows its content
BoardPage (existing suite)
    On Reboot confirmed
        - holds the operation lock until the wait ends; other actions are disabled meanwhile
```

- [ ] **Step 1: Write the failing tests.**
- [ ] **Step 2: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/task2-red.log`.
- [ ] **Step 3: Implement.** Move the wait out of `pages/board/logic.ts`; the Board page imports it from
  `state/board_wait.ts`. `ConfirmDialog` keeps its props and is built on `Modal`.
- [ ] **Step 4: Run; expect a pass.** `make web-test 2>&1 | tee <scratch>/task2-green.log`; typecheck and lint clean.
- [ ] **Step 5: Commit** — `feat(web): operation lock, shared reboot wait, page poller and form primitives`.

### Task 3: USB/IP page

**Files:**
- Create: `p4/web/src/pages/usbip/logic.ts`, `usbip_page.tsx`, `usbip_page.module.css`
- Modify: `p4/web/src/api/types.ts` (`DeviceUsbip`), `shell/shell.tsx` (register `usbip`)
- Test: `tests/pages/usbip/logic.test.ts`, `tests/pages/usbip/usbip_page.test.tsx`

**Interfaces:**
- Consumes: Task 2's lock, wait, poller and primitives; `hrefFor('radios')`; `bytesText` and `groupNumber`
  (Task 1).
- Produces:
  - `logic.ts`, ported from `UsbipLogic` with today's texts:
    - `view(status, host) → { chip: { text, tone }, show: { device, client, stats, attach }, commands: { linux: string[], windows: string[] } }`;
    - `startFailed`, `hostOnly`, `sinceText`, `switchText`, `rebootText(turningOn)`, `deviceFacts`,
      `interfaceName`, `statFigures`.
    - `sizeText` becomes `bytesText` and `groupText` becomes `groupNumber`.
  - `<UsbipPage>` sections:
    - the switch card with its staged change and "Save and Reboot";
    - the security note;
    - the refused box (409 `usb_channel_in_use`), linking to Radios;
    - the blocked, failed and pending notes;
    - device, client and counters cards;
    - "How to attach" with Linux and Windows tabs (a `Segmented`).

BDD skeleton (behaviour spec: every case in `test_usbip_page.py`):

```
usbip.logic
    (one scenario per ported function, with today's texts; sizes and groups in the Task 1 formats)
UsbipPage
    On load
        - polls /device/usbip every 3 s and shows the chip, switch text and the cards of a live state
    On a read failure
        - shows "The USB/IP status could not be read: <errorMessage>" and keeps the last state
    On a switch click
        - stages the change, shows the Save row with rebootText; sends nothing
    On a second switch click
        - unstages; the Save row hides
    On Save and Reboot answered {reboot:true}
        - shows "Saved. The board is rebooting (about 30 s); this page updates when it is back."
        - holds the operation lock through waitForBoard; afterBoardBack('refresh') when back
    On Save answered {reboot:false}
        - unstages and reads /device/usbip again
    On Save answered 409 usb_channel_in_use
        - unstages and shows the refused box with the detail and a link to hrefFor('radios')
    On Save answered another error
        - unstages and shows errorMessage in the switch's line
    On Save with no answer
        - shows the message + " If the board accepted the change it is rebooting: reload this page in a minute."
    On Kick
        - PUTs {kick:true} without a confirmation, then reads again; an error shows in the line
    On another operation running
        - switch, Save and Kick are disabled
    On leaving the page during the reboot wait and coming back
        - the waiting line is still shown and the controls stay disabled
    On a hostile product name
        - it renders as text
```

- [ ] **Step 1: List the behaviours** of `test_usbip_page.py` with their new test or drop reason (for the PR).
- [ ] **Step 2: Write the failing tests.**
- [ ] **Step 3: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/task3-red.log`.
- [ ] **Step 4: Implement** `logic.ts`, the page and its route.
- [ ] **Step 5: Run; expect a pass.** `make web-test 2>&1 | tee <scratch>/task3-green.log`.
- [ ] **Step 6: Commit** — `feat(web): USB/IP page`.

### Task 4: Packet capture page

**Files:**
- Create: `p4/web/src/pages/capture/logic.ts`, `capture_page.tsx`, `capture_page.module.css`
- Modify: `shell/shell.tsx` (register `capture`)
- Test: `tests/pages/capture/logic.test.ts`, `tests/pages/capture/capture_page.test.tsx`

**Interfaces:**
- Consumes: store `status` and `refreshStatus`; Task 2 primitives; `formatRemaining`.
- Produces:
  - `logic.ts`:
    - `LENGTHS = [30, 60, 600, 3600]`.
    - `captureUrl(channel: string, duration: number): string | null`: channel blank, or a whole number 11–26;
      duration a whole number 1–3600.
    - `liveCommand(host, url)`, `activeView(sniffer)`.
    - `startBlock(status) → string | null`: "A capture is already running." in `SNIFFER`, "The border router is not
      running (<mode>)." in any other mode except `BR_RUNNING`, null before any status.
    - `threadNotice(status)`: the old shared notice texts for kind "capture", linking to `hrefFor('radios')`.
  - `<CapturePage>`:
    - idle card: channel field, Length segmented (default "1 min"), Start as an `<a download="sniffer.pcap">` whose
      `href` is the capture URL, and the fault note;
    - running card: title, Stop, progress, time left, frames, dropped;
    - the "Watch live in Wireshark" card with the `curl … | wireshark -k -i -` command and a `CopyField`.

BDD skeleton (behaviour spec: every case in `test_capture_page.py`):

```
capture.logic
    (one scenario per ported function, with today's texts)
CapturePage
    On status idle
        - shows the idle card; Start's href is the capture URL of the chosen channel and length
    On an invalid channel typed
        - the command shows "Enter a channel from 11 to 26, or leave it empty, to get the command."
        - a Start click is prevented and shows "The channel must be empty or 11 to 26."
    On Start while startBlock returns text
        - the click is prevented and the text shows as an error
    On a valid Start
        - the download starts (default not prevented); the line says "Starting the capture: …"
        - the store is refreshed 1.5 s and 5.5 s later
    On sniffer.active seen within 5 s of Start
        - the line says "Capture running: your browser saves sniffer.pcap as the frames arrive."
    On no active capture 5 s after Start
        - the line shows the "did not start the capture" error text
    On status SNIFFER
        - shows the running card; time left counts down each second between store answers
    On Stop
        - DELETEs /device/sniffer; shows "Capture stopped." or errorMessage; refreshes the store
    On ended_by_fault while idle
        - shows "The last capture was ended by a radio fault."
    On the radio in fault or Thread stopped
        - shows the Thread notice with a link to Radios
```

- [ ] **Step 1: List the behaviours** of `test_capture_page.py`.
- [ ] **Step 2: Write the failing tests.**
- [ ] **Step 3: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/task4-red.log`.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run; expect a pass.** `make web-test 2>&1 | tee <scratch>/task4-green.log`.
- [ ] **Step 6: Commit** — `feat(web): Packet capture page`.

### Task 5: Logs page — channels, components and the live view

**Files:**
- Create:
  - `p4/web/src/pages/logs/logic.ts`
  - `p4/web/src/pages/logs/settings_store.ts`: the serialized PUT queue
  - `p4/web/src/pages/logs/live_log.ts`: the WebSocket client and line buffer, no DOM
  - `p4/web/src/pages/logs/logs_page.tsx`, `live_view.tsx` and their `.module.css`
- Modify: `api/types.ts` (`DeviceLogging`), `shell/shell.tsx` (register `logs`)
- Test: `tests/pages/logs/logic.test.ts`, `settings_store.test.ts`, `live_log.test.ts`, `logs_page.test.tsx`

**Interfaces:**
- Consumes: `request`, `copyText`, Task 2 primitives (`Fold`, `Field`, `MessageLine`, `Chip`).
- Produces:
  - `logic.ts`, ported from `LogsLogic` with today's texts:
    - `levelName`, `levelsUpTo`, `componentLevels`;
    - `targetParse`, `targetValid`;
    - `summaryChannels`, `summaryComponents`;
    - `withComponent`, `withoutComponent`, `tagValid`;
    - `classify`, `matches`, `channelStatus`, `putError`.
    - Constants: `MAX_LINES = 5000`, `FLUSH_MS = 50`, `FILTER_MS = 150`, `TAG_MAX = 23`, `DEFAULT_PORT = 514`,
      `RESOLVE_POLL_MS = 2000`, `RESOLVE_POLLS = 10`, `MAX_VIEWERS = 2`, `COMPONENTS_MAX = 32`.
  - `settings_store.ts`:
    - signals `reply: DeviceLogging | null` and `note: { text, tone }`;
    - `loadSettings(): Promise<boolean>`;
    - `putSettings(makeBody: (last: DeviceLogging | null) => object | null): Promise<void>`. PUTs run one at a time.
      `makeBody` is called when the PUT is due, so queued component edits build on the previous reply.
  - `live_log.ts`:
    - `createLiveLog(env: { WebSocket, host, now })` returns
      `{ state: Signal<'disconnected'|'connecting'|'connected'>, lines, shown, paused, connect(level), disconnect(), setLevel(level), clear(), setFilter(text) }`.
    - It flushes received frames to `lines` at most every `FLUSH_MS`, as one batch.
    - It caps the buffer at `MAX_LINES`, dropping the oldest.
    - It ignores events from sockets other than the current one.
  - `<LogsPage>`:
    - Channels and Components cards, folded by default, with their summaries.
    - The Live card: pill, Connect/Disconnect, level, Pause, Clear, Copy all, filter, count, Fullscreen.

Algorithm sketch for the live buffer (it pins ordering and batching):

```
on frame: line = classify(frame); fresh.push(line); if no flush timer: start one (FLUSH_MS)
on flush: for each fresh line: push to lines; if lines > MAX_LINES: drop oldest (and its shown count)
          update shown count; one render; scroll to the end once unless paused
on filter change (debounced FILTER_MS): recompute shown from all lines; notices always match
```

BDD skeleton (behaviour spec: every case in `test_logs_page.py`):

```
logs.logic
    (one scenario per ported function, with today's texts)
settings_store
    On two component edits queued back to back
        - the second PUT's body contains both overrides
    On a refused PUT
        - note shows putError; reply snaps back to the last good reply (controls restore)
    On 400 with detail channels.syslog.target
        - note shows "Syslog needs a valid host[:port] before it can be turned on."
    On a component edit before the first GET succeeded
        - note shows "The settings are not loaded yet; reload the page."; nothing is sent
    On syslog state resolving
        - loads again every 2 s, at most 10 times; a non-resolving reply resets the count
live_log
    On connect
        - opens ws://<host>/device/logging/ws?level=<level>; state connecting
    On open
        - state connected; adds "# Connected to <host> at level <level>. Lines from now on."
        - sends {"level":"<new>"} when the level changed while connecting
    On 200 frames in one tick
        - lines grow once after FLUSH_MS, not per frame
    On more than 5000 lines
        - the oldest are dropped; the count stays at 5000
    On close before open
        - GETs /device/logging and adds the 403 / too-many-viewers / could-not-connect notice
    On close after open with 1013, 1001 or another code
        - adds the matching notice; no automatic reconnect (none after 30 s)
    On disconnect
        - closes with 1000, adds "# Disconnected. The board stops sending to this page."; lines are kept
    On events from an old socket
        - ignored
    On a level change while connected
        - sends {"level":"<lv>"}; while disconnected sends nothing
LogsPage
    On load
        - GETs /device/logging once; folds closed with summaries
    On a channel level change
        - PUTs {channels:{<name>:{level}}}
    On an invalid syslog target typed
        - aria-invalid true, hint changes; nothing is sent on change
    On Add with an invalid tag or over 32 components
        - shows the matching error; nothing is sent
    On Copy all
        - copies every stored line, notices included, filter ignored; button says "Copied" for 2 s
    On Fullscreen then Escape
        - enters and leaves fullscreen; other keys do nothing
    On a hostile log line
        - renders as text
    On max_level below verbose
        - level menus stop at max_level and the ceiling hint shows
```

- [ ] **Step 1: List the behaviours** of `test_logs_page.py`.
- [ ] **Step 2: Write the failing tests** (a fake WebSocket class and fake timers).
- [ ] **Step 3: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/task5-red.log`.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run; expect a pass.** `make web-test 2>&1 | tee <scratch>/task5-green.log`.
- [ ] **Step 6: Commit** — `feat(web): Logs page with channels, components and the live view`.

### Task 6: Radios logic

**Files:**
- Create: `p4/web/src/pages/radios/logic.ts`, `p4/web/src/pages/radios/move_tracker.ts`
- Modify: `api/types.ts` (`DeviceChannels` completed per `docs/api.md`, `DeviceUsb`)
- Test: `tests/pages/radios/logic.test.ts`, `tests/pages/radios/move_tracker.test.ts`

**Interfaces:**
- Consumes: `MODE_NAMES` (Task 1), `errorMessage`.
- Produces:
  - `logic.ts`, ported from `RadiosLogic` with today's texts:
    - `modeAvailable`, `present`, `standby`, `currentMode`, `external`, `labelOf`;
    - `threadElsewhere`, `rebootNote`, `closingNote`, `cardWhy`;
    - `rowView(ch, snap) → { gone, mode, modeText, modeSub, fwText, fwSub, state: { text, tone }, activity, external }`;
    - `subtitle`, `proxyOf`;
    - `plan(ch, snap, draft, status) → { error } | { requests: object[], move: boolean }`;
    - `errorText(status, body)`, `saveFailureText(requests, replies)`;
    - `threadChip(status, label)`;
    - USB card: `usbValid`, `usbHubNote`, `usbRestartNeeded`, `usbCost`.
    - Constants: `BAUDS`, `PORT_DEFAULT = 6638`, `USBIP_REASON`, `UNDETECTED_TEXT`.
  - `move_tracker.ts`: the settle tracking that the old page kept inside `render`, as a pure reducer.
    - `startMove({ from, to, stop, mode, atMs }) → Tracker`.
    - `settle(tracker, snap, status, nowMs) → { tracker: Tracker | null, outcome: { text, tone } | null }`.
    - `anyStarting(snap): boolean`.

Algorithm sketch for `settle` (it pins the timing rules):

```
stop:  done when target.stored_mode == mode → "Thread stopped on <label>."
       failed when (target.stored_mode still otbr and target.error) or now − at > 90 s
       otherwise keep waiting
move:  seen ← seen or target.state in {starting, fault}
       ok   = status.otbr_channel == target and status.mode in {BR_RUNNING, SNIFFER}
       kept = target.state == fault and target.stored_mode != otbr and status.otbr_channel == from (from not null)
       if any channel starting and now − at ≤ 90 s: wait
       ok → "Thread now runs on …"; kept → "Thread did not move …"; seen or > 90 s → "Thread did not start on …"
       otherwise wait (the first answers after the 202 may still show the old picture)
```

BDD skeleton (behaviour spec: every Radios-logic case in `test_radios_page.py`; cases tagged for other pages are left
to those pages):

```
radios.logic
    (one scenario per ported function and per branch the old tests pin, with today's texts)
    plan
        On settings and an otbr pick together
            - settings go in their own first request, the mode request after it
        On otbr picked on an rcp-proxy radio
            - {mode:'off'} precedes {mode:'otbr'}
        On a hidden proxy panel (pick is not rcp-proxy)
            - no rcp_proxy settings are sent
        On an unplugged radio
            - settings only; no mode request
        On port 0 or 65536, connect without host, host of 64 chars
            - returns the matching error text; no requests
    cardWhy
        (one scenario per rule, in priority order, with today's texts)
    errorText
        (one scenario per error code in the table, plus the errorMessage fallback)
    saveFailureText
        On off done then otbr refused / settings done then mode refused / first refused
            - returns the three partial-failure texts
move_tracker.settle
    On a stop whose target stores the new mode
        - outcome "Thread stopped on <label>." ok; tracker null
    On a stop still otbr with an error, or after 90 s
        - outcome "Thread did not stop on <label> (<error>): it keeps running there." error
    On a move that reaches otbr_channel == target in BR_RUNNING
        - outcome "Thread now runs on <label>." ok
    On a move whose target faults and Thread stays on the source
        - outcome "Thread did not move …: it still runs on <from>. Try the move again." error
    On a move seen starting, then nothing starting and not ok
        - outcome "Thread did not start on <label> … in fault: …" error
    On the first answers after the 202 still showing the old picture
        - no outcome
    On 90 s passing with no outcome
        - outcome "Thread did not start on <label> …" error
```

- [ ] **Step 1: List the Radios-logic behaviours** of `test_radios_page.py`.
- [ ] **Step 2: Write the failing tests.**
- [ ] **Step 3: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/task6-red.log`.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run; expect a pass.** `make web-test 2>&1 | tee <scratch>/task6-green.log`.
- [ ] **Step 6: Commit** — `feat(web): Radios logic and move tracking`.

### Task 7: Radios page — table, Configure dialog, USB port speed

**Files:**
- Create: `p4/web/src/pages/radios/radios_page.tsx`, `configure_dialog.tsx`, `usb_speed_card.tsx`, their
  `.module.css`, and `radios_state.ts` (module signals: snapshot, usb, tracker, result line)
- Modify: `shell/shell.tsx` (register `radios`)
- Test: `tests/pages/radios/radios_page.test.tsx`, `configure_dialog.test.tsx`, `usb_speed_card.test.tsx`

**Interfaces:**
- Consumes: Task 6; Task 2's lock, wait, page poller, `Modal`, `Segmented`, `Field`, `Chip`, `MessageLine`; store
  `status`.
- Produces:
  - `<RadiosPage>`:
    - the header chip from `threadChip`;
    - the radio table (Radio, Firmware, Mode, State, Activity, Configure; the whole row opens the dialog);
    - the stale line;
    - the result line;
    - the footer hint;
    - the USB port speed card;
    - a link to USB/IP for exported rows.
  - `<ConfigureDialog>`:
    - title and subtitle;
    - the unavailable note and the USB/IP link;
    - mode cards as a radio group, disabled with `cardWhy`;
    - the otbr, Zigbee and closing notes;
    - the RCP proxy panel (direction, adapter, host, port, framing, hint);
    - the serial line panel (baud list plus the current baud, flow control and its hint);
    - Forget for unplugged radios;
    - Cancel, and Save, which is labelled "Move Thread here" when that is what it does.

BDD skeleton (behaviour spec: every Radios-page case in `test_radios_page.py`):

```
RadiosPage
    On load
        - polls /device/channels then /device/usb every 5 s; status comes from the store (no own /device/status poll)
    On a channel starting
        - the next poll comes after 2 s
    On a channels read failure
        - shows "The radio list could not be read: …" and keeps the last rows
    On a row or Configure click
        - opens the dialog for that radio
    On the opened radio disappearing from a later snapshot
        - the dialog closes
    On Save answered 202
        - closes the dialog, shows the move / start / stop line, and tracks the move to its outcome
    On Save answered 200 without reboot
        - shows "Saved <label>." and reads the list again
    On any reply with reboot:true
        - shows "Saved. The board is rebooting to apply the change; this page updates when it is back."
        - holds the operation lock through waitForBoard; afterBoardBack('refresh')
    On a refused Save
        - the dialog stays open with saveFailureText
    On Save with no change
        - closes the dialog; nothing is sent
    On Forget confirmed
        - DELETEs the channel; "Forgot <label>." or errorText in the dialog
    On leaving during a move and coming back
        - the tracker keeps running and its outcome shows on return
    On a hostile radio label
        - renders as text
ConfigureDialog
    On picking otbr on a radio that does not run Thread while Thread runs elsewhere
        - Save reads "Move Thread here" and the otbr note shows the move text
    On a standby dongle
        - the Off card is pressed initially; picking its stored mode is a change
    On a USB/IP-exported radio
        - every mode card is disabled with the USB/IP reason and the USB/IP link shows
    On a built-in radio
        - no serial line panel
UsbSpeedCard
    On /device/usb 404 or an invalid body
        - the card is hidden
    On a speed click
        - PUTs {speed}; shows "Saved <name>. It applies after a restart." or "… already runs at this speed."
    On a hub behind High-Speed
        - shows "Radios behind a hub need USB port speed Full-Speed"
    On Restart now confirmed and 200
        - shows "Restarting; this page updates when the board is back." and waits for the board
```

- [ ] **Step 1: List the Radios-page behaviours** of `test_radios_page.py`; together with Task 6 every case of that
  file is mapped.
- [ ] **Step 2: Write the failing tests.**
- [ ] **Step 3: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/task7-red.log`.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run; expect a pass.** `make web-test 2>&1 | tee <scratch>/task7-green.log`.
- [ ] **Step 6: Commit** — `feat(web): Radios page with Configure dialog and USB port speed`.

### Task 8: Ethernet page — setup, interfaces, review and apply, TREL

**Files:**
- Create:
  - `p4/web/src/pages/ethernet/logic.ts`
  - `p4/web/src/pages/ethernet/network_state.ts`: module signals for the draft, review, ack, result lines and a
    `blocked` computed
  - `ethernet_page.tsx`, `setup_section.tsx`, `interface_card.tsx`, `review_card.tsx`, `trel_card.tsx`, and their
    `.module.css`
- Modify: `api/types.ts` (`DeviceNetwork` completed, `TrelStatus`), `shell/shell.tsx` (register `ethernet`)
- Test: `tests/pages/ethernet/logic.test.ts`, `network_state.test.ts`, `ethernet_page.test.tsx`, `trel_card.test.tsx`

**Interfaces:**
- Consumes: store `network`, `status`, `refreshNetwork`; Task 2's lock, wait, `Segmented`, `Field`, `Chip`,
  `MessageLine`; `groupNumber`.
- Produces:
  - `logic.ts`, ported from `EthernetLogic` with today's texts. It mirrors the firmware's `netcfg_validate`; keep the
    two identical.
    - `ipv4Valid`, `maskValid`, `parseCidr`, `prefixToMask`, `maskToPrefix`;
    - `draftFromConfig`, `requestBody`;
    - `validate(draft) → { ifaces, global, count }`, `changes(cur, draft)`, `trelOnly`;
    - `vlanText`, `ipText`, `reachText`, `taggedVlans`;
    - `trelView`, `trelPeerView`;
    - the preference text helpers from `DeviceCommon`.
  - `network_state.ts`:
    - signals `draft`, `editing`, `review`, `ack`, `netMsg`, `trelMsg`, `trelSending`.
    - `blocked: ReadonlySignal<boolean>` is true while an operation runs or `network.trial` is set. Task 9's sections
      read it.
    - `fillDraftOnce(network)`: the draft is filled from the running config (`trial ?? active`) on the first answer
      only. Later answers update the running config and the facts, never the draft.
    - Review closes when an answer shows a running config different from the one held.
  - `<EthernetPage>`, top to bottom:
    - the fallback banner and the stale line;
    - the two setup cards ("In use now" from the running mode, pressed from the draft);
    - interface cards (VLAN and Link chips, Edit/Done, live facts or summary, the editor);
    - the dropped-frames counter and the global errors;
    - the TREL card;
    - the action bar;
    - the Review card (changes table, what happens, the tagged-VLAN tick, the locked-out hint, Back and "Apply and
      reboot");
    - the sections from Task 9.

BDD skeleton (behaviour spec: every case in `test_ethernet_page.py`):

```
ethernet.logic
    (one scenario per ported function and validation message, with today's texts; "010" equals 10; 0.0.0.0 is unset;
     a missing trel means on)
network_state
    On the first network answer
        - fills the draft from trial ?? active
    On a later answer
        - updates the running config and facts, never the draft
    On an answer showing a changed running config while reviewing
        - closes the review and clears the tick
    On any draft edit
        - closes the review and clears the tick
    On an operation running or network.trial set
        - blocked is true
EthernetPage
    On a valid change and Review
        - shows the changes table and the reach text; Apply needs the tick when tagged VLANs are in the draft
    On Apply answered {status:'trial'} (or any status other than applied/saved)
        - shows "Saved as a trial. The board is rebooting: open <reach> and press Keep new settings within 5 minutes."
        - holds the lock through waitForBoard; afterBoardBack('refresh') when back
    On the board never answering at this address
        - after 3 min shows "The board did not come back at this address. Open <reach> …" and releases the lock
    On Apply when only TREL differs
        - PUT answered applied/saved shows "TREL on."/"TREL off." or the detail; no reboot
    On Apply refused
        - shows errorMessage; the review stays open; Apply is enabled again
    On Apply with no answer
        - shows the message + " If the board saved the new settings, it is rebooting: open <reach> …"
    On a TREL switch as the only change
        - reads /device/network first and PUTs the running config with trel flipped
        - refuses with "Keep or undo the network settings on trial first." while a trial runs
        - shows "The network state could not be read; TREL was not switched." when that read fails
    On a TREL switch with other edits pending
        - only changes the draft; it appears as a review row
    On interface edits while a TREL PUT is in flight
        - ignored
    On a hostile peer address or error string
        - renders as text
    On the radio in fault or Thread stopped
        - the page renders; the TREL card follows status.trel (hidden when null)
```

- [ ] **Step 1: List the behaviours** of `test_ethernet_page.py`.
- [ ] **Step 2: Write the failing tests.**
- [ ] **Step 3: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/task8-red.log`.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run; expect a pass.** `make web-test 2>&1 | tee <scratch>/task8-green.log`.
- [ ] **Step 6: Commit** — `feat(web): Ethernet setup, review and apply, and TREL`.

### Task 9: Ethernet page — mDNS, hostname and time sections

**Files:**
- Create: `p4/web/src/pages/ethernet/names_logic.ts`, `time_logic.ts`, `names_section.tsx`, `time_section.tsx`, and
  their `.module.css`
- Modify: `api/types.ts` (`DeviceNames` completed, `DeviceTime`), `pages/ethernet/ethernet_page.tsx` (mount both,
  pass the time-server facts to the interface cards; lay the page out with `PageSections`: Setup and interfaces, TREL,
  mDNS, Hostname, Time)
- Test: `tests/pages/ethernet/names_logic.test.ts`, `time_logic.test.ts`, `names_section.test.tsx`,
  `time_section.test.tsx`

**Interfaces:**
- Consumes: `blocked` from Task 8; Task 2's page poller, `Field`, `Segmented`, `Chip`, `MessageLine`; `wallMs`
  (Task 1).
- Produces:
  - `names_logic.ts`, ported from `NamesLogic` with today's texts:
    - `normaliseHostname`, `utf8Bytes`, `labelError`, `haNameError`;
    - `validate`, `dirty`, `merge`, `toBody`;
    - `effectiveHostname`, `conflict`, `redirectTarget`;
    - `PARTS`.
  - `time_logic.ts`, ported from `TimeLogic`: `chip`, `lastSynced`, `sourceLine`, `dhcpHint`, `ifaceRow`,
    `serverError`, `validate`, `dirty`, `toBody`.
  - `<NamesSection>`: two forms, mDNS and Hostname, each with its own Save and Discard.
  - `<TimeSection>`: the facts (board time ticking each second in the browser's time zone), the form, Save and
    Discard.

BDD skeleton (behaviour spec: every case in `test_names_page.py` and `test_time_page.py`):

```
names_logic / time_logic
    (one scenario per ported function and validation message, with today's texts)
NamesSection
    On a poll while any field is dirty
        - the form is not overwritten
    On Save of one part
        - PUTs the other part's last saved values, not its unsaved edits
    On 400 with field hostname/ha_name/dhcp_name
        - the detail shows under that field; the line says "The board refused the name: see the field above."
    On 200 with applied false
        - shows "Saved, but not everything took effect yet: <detail>" as an error
    On 200
        - shows "Saved."; reads /device/names after 2 s and keeps the other part's unsaved edits
    On a hostname change while the page was opened at <old live>.local
        - shows "Saved. Moving to <target> …" and navigates to the new .local address
    On a name conflict
        - shows "Renamed" and the banner; Save is enabled with the unchanged form
    On blocked
        - every input and button is disabled
    On split mode
        - the web UI advert is disabled with its note
TimeSection
    On Custom with an empty or invalid server
        - shows the matching error; Save is disabled
    On Automatic with an invalid typed server
        - sends server ""
    On Save 200
        - shows "Saved." and reads /device/time again after 500 ms; the typed server stays
    On 400 field server
        - shows the detail under the field and "The board refused the server: see the field above."
    On a read failure
        - shows "The time settings could not be read: …"
    On blocked
        - every input and button is disabled
    On dhcp_iface naming an interface
        - that interface card's "Time server" row lists the DHCP servers
```

- [ ] **Step 1: List the behaviours** of `test_names_page.py` and `test_time_page.py`.
- [ ] **Step 2: Write the failing tests.**
- [ ] **Step 3: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/task9-red.log`.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run; expect a pass.** `make web-test 2>&1 | tee <scratch>/task9-green.log`.
- [ ] **Step 6: Commit** — `feat(web): Ethernet mDNS, hostname and time sections`.

### Task 10: Firmware logic

**Files:**
- Create: `p4/web/src/pages/firmware/logic.ts`
- Modify: `api/types.ts` (`DeviceUpdate` completed per `docs/api.md`)
- Test: `tests/pages/firmware/logic.test.ts`

**Interfaces:**
- Consumes: `errorMessage`, `compatText` (Plan 1, Board logic).
- Produces: `logic.ts`, ported from `FirmwareLogic` and `DeviceCommon` with today's texts.
  - **Files and limits:**
    - `radioFirmwareUrl`, `checkUpdateUrl`, `radioFiles(chip)`;
    - `checkUploadSize(kind: 'bundle' | 'rcp', size: number): string | null`;
    - `BUNDLE_MAX_BYTES`, `RCP_MAX_BYTES`.
  - **Fault and install texts:**
    - `faultHint(reason, otbrChannel, chip) → { highlight, text }`;
    - `jumperPresent`, `installQuestion`, `afterUpdateText`, `rcpInstalledText`.
  - **Update card:**
    - `releaseName`, `updateNeedsCheck`, `appDiffers`;
    - `updateChip → { text, tone }`, `versionRow`, `checkedText`;
    - `updateAction → { label, primary, force } | null`;
    - `releaseHasRcp`, `factoryInstall`, `afterInstaller`, `updateHint`, `updateQuestion`;
    - `installerProgressText`, `installerFailureText`, `updateAfterWrongInstaller`;
    - `checkFailedText`, `updateReplyText`, `rcpFailedText`;
    - `repoLabel`, `linkUrl` (https only).
  - **Constants:** `FACTORY_FAULT`, `POWER_WARNING`, `UPDATE_CHECK_MAX_AGE_S = 3600`, `REBOOT_TEXT`.
- **Changed text:** `faultHint`'s "wrong radio chip" text links to the Flash page. Today the banner hides it, which is
  a bug the inventory found. The new page shows it, without the highlight.

BDD skeleton (behaviour spec: `TestFirmwareLogic`, `TestUpdateLogic` and the logic cases of `TestInstallConfirms`,
`TestUpdatesCard` and `TestFactoryInstall` in `test_firmware_page.py`):

```
firmware.logic
    (one scenario per ported function and per branch the old tests pin, with today's texts)
    updateNeedsCheck
        On state never
            - true
        On checked_age_s 3600
            - false (strictly greater)
        On checked_age_s 3601
            - true
        On state checking
            - false
    updateAfterWrongInstaller
        On 400 invalid_image "wrong c6_installer.bin: …" with a bundle to install
            - true (go on to the bundle)
        On the same with the app unchanged
            - false
    checkUploadSize
        On 0 / max / max + 1 bytes, for bundle and rcp
            - "The file is empty." / null / "Too large: <n> bytes, the device accepts at most <max> bytes."
    radioFiles
        On esp32c5
            - c5_rcp.bin, c5_installer.bin, ESP32-C5
        On anything else
            - the C6 names
    linkUrl
        On http:, javascript: or a relative URL
            - null
```

- [ ] **Step 1: List the logic behaviours** of `test_firmware_page.py`.
- [ ] **Step 2: Write the failing tests.**
- [ ] **Step 3: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/task10-red.log`.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run; expect a pass.** `make web-test 2>&1 | tee <scratch>/task10-green.log`.
- [ ] **Step 6: Commit** — `feat(web): Firmware logic`.

### Task 11: Firmware page — updates from GitHub, manual installs, radio recovery

**Files:**
- Create:
  - `p4/web/src/pages/firmware/firmware_state.ts`: module signals for update, card lines, `sticky`, and the
    after-reboot note
  - `firmware_page.tsx`, `updates_card.tsx`, `install_card.tsx` (used for the bundle and the radio),
    `recovery_card.tsx`, and their `.module.css`. The page lays its four cards out with `PageSections`.
- Modify: `shell/shell.tsx` (register `firmware`); `state/board.ts` (writes from the Firmware page update the store's
  `update` signal, so the Overview row and the sidebar dot follow)
- Test: `tests/pages/firmware/firmware_state.test.ts`, `firmware_page.test.tsx`, `updates_card.test.tsx`,
  `install_card.test.tsx`, `recovery_card.test.tsx`

**Interfaces:**
- Consumes: Task 10; Task 2's lock, wait, `FileDrop`, `Segmented`, `MessageLine`, `Chip`, `ConfirmDialog`; store
  `status` and `update`.
- Produces:
  - `firmware_state.ts`:
    - `openUpdates()`: on page open, `GET /device/update`; then `check=true` when `updateNeedsCheck`.
    - `checkAgain()`.
    - `followCheck`: a page poller every 5 s while the state is `checking`.
    - `installUpdate()`, which carries the factory-install sequence below.
    - `installBundle(source)`, `installRadio(source)`, `recoverRadio()`, `showRadioConsole()`.
    - The after-reboot note is kept in `sessionStorage` under today's keys `ota:before` and `update:after`, read and
      written in try/catch. It survives the reload.
  - `<FirmwarePage>`:
    - the Updates from GitHub card;
    - the Border Router card (installed version, slot, file/URL source, "Install and reboot");
    - the Radio Co-Processor card (names from `status.radio_chip`, the fault hint, installed version, "Matches this
      build", file/URL source, "Install radio firmware");
    - the Radio recovery card (jumper chip, Recover, Show radio console).

Algorithm sketch for `installUpdate` (it pins the ordering):

```
hold the operation lock; sticky ← true
if factoryInstall(update, fault_reason):
    line ← installerProgressText
    r ← POST /device/radio/firmware?from_url=<release.installer_url>     (no timeout)
    if r ok: refresh store; prefix ← "<installer> installed."
    elif updateAfterWrongInstaller(update, r): prefix ← none             (the new bundle's base fits)
    else: line ← installerFailureText(r, …) as error; refresh store if r had a status; release; stop
r ← POST /device/update[?force=1 when older]                              (no timeout)
reply ← updateReplyText(r, stamp)
if reply.rebooting: store ota:before and update:after; line ← prefix + REBOOT_TEXT;
                    waitForBoard → afterBoardBack('reload')               (keeps the lock until the reload)
elif r ok:          line ← prefix + "Radio firmware installed: <stamp>."; refresh store; checkAgain (lines stay sticky)
else:               line ← prefix + errorMessage as error; release
```

BDD skeleton (behaviour spec: the page cases of `test_firmware_page.py`):

```
firmware_state.openUpdates
    On a cached state never, or checked_age_s > 3600
        - sends GET /device/update?check=true once
    On a fresh cached state
        - sends no check
    On the cached read failing
        - sends no check
    On state checking
        - polls GET /device/update every 5 s until it leaves checking; stops when the page closes
    On a check answer
        - updates the store's update signal (Overview row and sidebar dot follow)
UpdatesCard
    On Check again
        - sends check=true; disabled while checking or while an operation runs
    On a check failing
        - shows checkFailedText as an error unless sticky
    On Install confirmed (bundle differs)
        - POSTs /device/update; on rebooting:true shows REBOOT_TEXT, waits, then reloads the page once
    On the reload after an update
        - shows afterUpdateText (+ rcpFailedText when the radio step failed) from sessionStorage, then clears the keys
    On sessionStorage throwing
        - the install still runs; no note after the reload; no exception
    On a factory install
        - posts the installer first, then the update, with the prefix; the installer's failure stops before the update
    On a wrong-installer refusal with a bundle to install
        - goes on to POST /device/update without the prefix
InstallCard (bundle and radio)
    On no file / an empty file / an oversize file / a bad URL
        - shows the matching text; nothing is sent; no lock taken
    On Install confirmed with a file
        - POSTs the file as application/octet-stream; the line says "Uploading <name> (<size> bytes)..."
    On the bundle answered 200
        - REBOOT_TEXT, waits, reloads once
    On the radio answered 200
        - "Radio firmware installed: <installed>."; store refreshed; lock released
    On the connection lost during an upload
        - "The board closed the connection (likely rejected the upload: check size and busy state)."
    On a 409 busy / 412 / 413 / 502
        - shows errorMessage; lock released
RecoveryCard
    On the jumper not fitted
        - shows the jumper link text; no Recover button
    On Recover confirmed
        - POSTs /device/radio/recover; shows the detail or "Done."; refreshes the store
    On Show radio console
        - GETs /device/radio/log as text into a pre block; "(empty)" for no text
FirmwarePage
    On the radio in fault (esp-hosted firmware, no rcp firmware, rcp incompatible)
        - the Radio card is highlighted with the hint; every card works without Thread
    On leaving during an install and coming back
        - the progress line still shows and every install button stays disabled
    On a hostile release tag or notes URL
        - the tag renders as text; a non-https URL is not linked
```

- [ ] **Step 1: List the page behaviours** of `test_firmware_page.py`; together with Task 10 every case is mapped.
- [ ] **Step 2: Write the failing tests.**
- [ ] **Step 3: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/task11-red.log`.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run; expect a pass.** `make web-test 2>&1 | tee <scratch>/task11-green.log`.
- [ ] **Step 6: Commit** — `feat(web): Firmware page with updates, manual installs and radio recovery`.

### Task 12: About page with licences

**Files:**
- Create:
  - `p4/web/src/pages/about/logic.ts`, `about_page.tsx`, `about_page.module.css`
  - `p4/web/public/licenses.txt`: the full texts of the MIT licences (Preact, @preact/signals, preact-iso) and the
    SIL OFL 1.1 (IBM Plex), assembled from the files the release zip already ships
- Modify:
  - `shell/shell.tsx` (register `about`);
  - `tools/pack_web.py` only if `.txt` is not packed yet (served gzipped, `text/plain`);
  - the vendored route module's content-type table if `.txt` is missing, with a `PATCHES.md` entry.
- Test: `tests/pages/about/logic.test.ts`, `about_page.test.tsx`; `tools/tests/test_pack_web.py` if packing changes

**Interfaces:**
- Consumes: store `status`; `request`.
- Produces:
  - `aboutRows(props: GetProperties | null, status: DeviceStatus | null, names: DeviceNames | null) → { group, rows: { label, value }[] }[]`.
    - Groups: Border Router (App version, Project, Compiled, mDNS name), ESP-IDF, OpenThread (Version, API version),
      Radio Co-Processor (Version, Base image, IEEE EUI-64).
    - Status wins over properties for the fields both give.
    - Every missing value is "-".
  - `<AboutPage>`:
    - Firmware information;
    - Resources (today's six links, opening in a new tab with `rel="noopener"`);
    - Licences: one row per component with its licence name, and "Show licence texts", which fetches
      `/ui/licenses.txt` on demand into a `pre` block (it is not part of the first screen).

BDD skeleton (behaviour spec: about.html's rules, inventoried; there is no old test file):

```
about.logic.aboutRows
    On properties and status both present
        - status's app.version and rcp.installed win
    On properties failing (Thread not running)
        - status fields fill; the others are "-"
    On rcp.installed null / ""
        - "unknown" / "none installed"
    On jumper.base_installed empty
        - "unknown (expected <base_expected>)"
    On status without rcp or jumper (older firmware)
        - "-" (no exception)
AboutPage
    On load
        - GETs /get_properties and /device/names once; no polling of its own
    On Show licence texts
        - fetches /ui/licenses.txt once and shows it; a failure shows errorMessage
    On render
        - lists Preact, @preact/signals, preact-iso (MIT) and IBM Plex Sans (SIL OFL 1.1)
```

- [ ] **Step 1: Write the failing tests.**
- [ ] **Step 2: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/task12-red.log`.
- [ ] **Step 3: Implement.** Check that `make web-build` packs `licenses.txt` within the 31-byte SPIFFS name limit.
- [ ] **Step 4: Run; expect a pass.**

  ```bash
  bash -c 'make web-test && make web-build && make test-tools' 2>&1 | tee <scratch>/task12-green.log
  ```
- [ ] **Step 5: Commit** — `feat(web): About page with licence texts`.

### Task 13: End-to-end, rescue and size checks for the new pages

**Files:**
- Modify:
  - `p4/web/e2e/board.ts`: canned answers for the GETs the recording lacks: `/device/usbip`, `/device/usb`,
    `/device/logging`, `/device/channels` where the recording is too thin, and a fake `/device/logging/ws` via
    `page.routeWebSocket`;
  - `e2e/routes.spec.ts`, `e2e/rescue.spec.ts`, `e2e/screenshots.spec.ts`;
  - `tools/docs_preview.py`, only if it must answer a new path for the preview;
  - `p4/web/scripts/check_size.mjs` budgets, unchanged unless a budget is exceeded (then stop and report; do not
    raise a budget).
- Test: the e2e specs above.

**Interfaces:**
- Consumes: every page from Tasks 3–12.
- Produces: the e2e coverage the spec asks for, for this plan's pages.

BDD skeleton:

```
routes.spec
    On each of /ui/radios, /ui/ethernet, /ui/usbip, /ui/firmware, /ui/logs, /ui/capture, /ui/about
        - loads in both themes at 375 px and 1280 px with no console error and no horizontal overflow
        - a deep-link reload of the route works
rescue.spec
    On the radio in fault, with every Thread REST and Thread GUI request aborted
        - Radios, Ethernet, Firmware and Logs render their sections and make no Thread request
    On a packet capture running (status SNIFFER)
        - the same four pages render
firmware.spec (new, in routes.spec or its own file)
    On opening /ui/firmware with a cached update older than 3600 s
        - exactly one GET /device/update?check=true is sent
    On opening any other page
        - no request carries check=true
logs.spec (new)
    On Connect with the fake socket sending 300 frames
        - the live view shows them and the count reads "300 lines"
size
    On make web-size
        - packed ≤ 400 KB, first screen ≤ 90 KB gzipped, ≤ 6 requests on first load of each new route
```

- [ ] **Step 1: Write the e2e tests.**
- [ ] **Step 2: Run them.** `make web-e2e 2>&1 | tee <scratch>/task13-e2e.log`. Locally Playwright needs the
  `executablePath` override from the PR #71 notes; CI installs its own browser.
- [ ] **Step 3: Fix what fails** in the pages, never by loosening a check.
- [ ] **Step 4: Run every suite.**

  ```bash
  bash -c 'make web-test && make web-lint && make web-size && make web-e2e && make test-tools' 2>&1 | tee <scratch>/task13-all.log
  ```
- [ ] **Step 5: Commit** — `test(web): e2e, rescue and size checks for the hardware and system pages`.

## On-board pass (after review, once, batched; not a task)

Check the board-lease rules before touching the board: lease through the clerk and re-read `app.version` before every
on-board action. Then flash a test build of the branch tip (`make ota`). Use a board with a USB radio and a USB/IP
device at hand if one is free; otherwise note what was not checked.

1. **Radios:**
   - the list matches `/device/channels`;
   - Configure opens;
   - a Thread move between two radios ends in "Thread now runs on …";
   - Zigbee on a radio reboots the board, and the page shows "Back" without a reload.
2. **Ethernet:**
   - a trial with a changed VLAN or static address: the reboot, the global trial banner, "Keep new settings";
   - a TREL-only switch applies without a reboot;
   - a hostname rename moves the page to the new `.local` name;
   - time and names save.
3. **USB/IP:** turn it on and off (two reboots); attach from Linux; Kick.
4. **Firmware:**
   - opening the page checks GitHub once (not again within the hour);
   - an install of the same release ends with the page reloading itself and the "still runs" note;
   - a radio firmware upload from a file;
   - the recovery card with and without the jumper, if the board has one.
5. **Logs:** Connect at debug, filter, Copy all, two viewers plus a third refused, syslog to a host.
6. **Capture:** a 30 s capture downloads and opens in Wireshark; Stop works; the Wireshark command streams.
7. **About:** every field filled with Thread running; dashes for the Thread-only fields with Thread stopped.
8. **Load:**
   - Logs live, a capture running and the Overview open in a second tab together: no failed requests;
   - note `httpd` socket use (7 sockets).
9. **Re-record** `tools/docs_preview/recording.json` (still blocked on `p4-otbr-a` while the soak logger holds its
   port). Then drop the e2e stubs from Plan 1 and this plan.
10. **A real phone** (left over from Plan 1): `/ui/` live list, Radios table, Ethernet forms, Logs live view.
