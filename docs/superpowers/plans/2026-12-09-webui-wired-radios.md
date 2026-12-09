# Web UI redesign, Plan 3b: wired radios on the Radios page — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the Radios page of the new UI adds, rewires, renames and deletes wired radios (radio modules on the header's
UART pins), shows their pins and their locked state, and switches the maintenance jumper setting.

**Architecture:**
- No firmware change. The firmware and its API are on master since PR #81 (merge `4d5e4a44`). This plan only reads
  and writes endpoints that `docs/api.md` documents there.
- The Radios page keeps its shape (Plan 2): pure decisions in `logic.ts`, module-level signals and actions in a state
  module, components that only render and wire events.
- The new decisions go into a new `wired_logic.ts` and the new actions into a new `wired_state.ts`, because
  `logic.ts` (511 lines) and `radios_state.ts` (274 lines) are large already.
- One component, `WiringFields`, holds the pin dropdowns. The Add dialog and the Configure dialog both use it.
- The board is the authority on pins. The UI greys what `GET /device/pins` says is not free, and shows the board's
  own refusal text when a request is refused anyway.

**Tech Stack:** as Plans 1 to 3. Preact 10, `@preact/signals`, Vite, TypeScript (strict), Biome, Vitest with
`@testing-library/preact` and happy-dom, Playwright. No new runtime dependency.

**Spec:** `docs/superpowers/specs/2026-12-08-wired-uart-radios-design.md` (on master): §5.8 is the UI, §5.12 the
jumper setting, §5.7 the API, §5.5 the pins. The agreed mockup is
`docs/superpowers/specs/2026-12-08-wired-uart-radios-mockup.html`, option A (dropdowns); its pin numbers are made up.
The API reference is `docs/api.md`, sections "Radio channels", "Wired radios" and "Maintenance jumper setting". The
user guide is `docs/wired-radios.md`.

**Styleguide:** `STYLEGUIDE.md`, section "Web UI (`p4/web/`)":
- source layout `api/ state/ shell/ pages/<page>/ ui/ lib/ styles/`;
- `snake_case` file names;
- pure logic in `logic.ts`-style modules, unit tested; components only render and wire events;
- `ApiResult` errors and `errorMessage()`;
- CSS Modules with tokens only;
- shared words from `lib/words.ts`, routes from `hrefFor()`;
- tests mirror `src/`, nested `describe(module) > describe(function) > describe(scenario) > it(effect)`;
- Biome lint.

Every task follows it. No task changes it.

## Roadmap

1. Foundation (PR #71).
2. Hardware and System pages (PR #74). The Radios page is here.
3. Thread and Zigbee pages (PR #79).
4. **3b: wired radios on the Radios page (this plan).** Branch `feat/webui-wired-radios`, cut from
   `feat/webui-redesign-plan3`; its PR targets that branch.
5. Topology.
6. Switch-over.

## Decisions I made that the spec leaves open

Each one is marked *(my call)* where it appears below. Say so if you want one changed.

1. **RTS and CTS are two dropdowns**, "Board RTS → radio CTS" and "Board CTS ← radio RTS", under the mockup's
   "RTS / CTS" heading. The mockup shows one dropdown, but they are two pins.
2. **`GET /device/pins` is also read once per visit of the Radios page**, not only when a dialog opens. The row needs
   the header labels ("pins 11 TX"), and the Add button must be disabled on a board whose header is not mapped
   (§5.5). It is never read on the 5 s poll.
3. **Rename** is a Name field at the top of a wired radio's Configure dialog.
4. **The Serial line panel shows for a wired radio too**, with all eight speeds of the API. Today it shows for USB
   dongles only, and `docs/wired-radios.md` says the speed is "API only for now".
5. **Turning the jumper off asks first**, with the warning from the docs (remove the jumper wires first).
6. **A "Restart now" button** next to the jumper's "applies after a restart" note, as on the USB port speed card.
7. **The Firmware page's recovery card says "off in settings"** when the jumper setting is off. Today it would say
   "Jumper not fitted" and tell the reader to fit it.
8. **No "check again" button.** The firmware has no re-detect action. The dialog says that a wiring fix with the same
   pins is checked at the next restart.
9. **The jumper switch always shows** on firmware that has the setting, also when the board has not seen the jumper:
   `jumper.present` only says the radio's ROM was seen on the pins at this start, and is always false with the
   setting off. The off question is stronger when the board sees the jumper now.

## Firmware facts the plan relies on

Confirmed by the firmware session on 2026-12-09, from the code on master. The fixtures of Task 1 follow them.

- **Pins and settings in one request:** new pins may travel with the name, the speed, flow control and the proxy
  settings in one PUT while the stored mode is Off. `flow_control: true` is checked against the pins of the same
  request.
- **Dropping RTS or CTS while flow control is on** is refused (400 `bad_value`, "flow_control needs pins.rts and
  pins.cts"). The board never switches flow control off by itself, so the page sends `flow_control: false` in the
  same request.
- **While the board checks the firmware** (after an add and after a rewire, 2 to 3 s with a real module): `state`
  `starting`, `channel_state` `reinit`, `channel_reason` "detecting firmware". The 201 body of an add already shows
  it. The page's poll already runs every 2 s while a radio is `starting`.
- **Nothing wired or nothing answering**, mode Off: `state` `idle`, `channel_state` `ready`, `channel_reason` null,
  and `error` "no answer: check board TX goes to radio RX and RX to TX, and the baud". `firmware` is null on a new
  radio; after a rewire the earlier record can still be there. In the RCP proxy the radio runs and `error` is null.
- **A wired radio is never unplugged.** It is `unavailable` only for a moment, while a rewire or a delete closes it.
- **A locked radio:** `mode` and `stored_mode` `off`, `state` and `channel_state` `fault`, `open` false,
  `uart.locked` true, and `error` and `channel_reason` both "pins.<role>: GPIO <n> is used by the maintenance jumper
  (on in settings)".
- **`GET /device/pins`:** `used_by` is set for every wired radio's pins, locked ones too. A pin of uart-1 stays
  `usable: true` with `used_by: "uart-1"`; uart-2 gets 409 `pin_taken` for it. The jumper's pins are `usable: false`
  with the reason "maintenance jumper" while the jumper is on now or will be after the restart.
- **`jumper.enabled` and `jumper.restart_required`** are in the status of every board with this firmware. Every
  board has the jumper's pins; the jumper is optional wires, not a board variant. `jumper.present` keeps its value
  from this start until the restart.

## Global Constraints

- **Branch:** all work lands on `feat/webui-wired-radios`. The PR targets `feat/webui-redesign-plan3`. Nothing merges
  to master.
- **Old UI:** untouched. `make test-tools` keeps passing.
- **API:** no firmware change. Only `/device/...` endpoints of `docs/api.md` are used: `GET` and `POST
  /device/channels`, `PUT` and `DELETE /device/channels/{id}`, `GET /device/pins`, `PUT /device/radio/jumper`,
  `POST /device/reboot`. The Radios page stays a rescue page: no Thread REST, no Thread web GUI.
- **Older firmware:** a board whose channel list has no `uart_max` shows no Add button, and one whose status has no
  `jumper.enabled` shows no jumper switch. Nothing else changes for it.
- **Polling:** unchanged. The Radios poll is 5 s, and 2 s while a radio is `starting`, which covers the firmware
  check after an add or a rewire.
- **Reads of `/device/pins`:** once per visit of the Radios page when the channel list has `uart_max`; when the Add
  dialog or a wired radio's Configure dialog opens; after a successful add, rewire, delete or jumper change. Never on
  the 5 s poll.
- **Order of requests in a Save** (the board refuses a Thread start, move or stop that carries anything else, and a
  rewire only works while the mode is Off):
  1. everything but the mode in one request: the name, the new pins, the speed, flow control and the proxy settings.
     Pins that drop RTS or CTS carry `flow_control: false` when flow control is stored on;
  2. the mode, alone (as today: `off` first when Thread goes to a radio that runs the RCP proxy).
  A refusal ends the chain, and the dialog says what the earlier requests did (`saveFailureText`, as today).
- **Timeouts:** `GET /device/pins` 5000 ms; `POST /device/channels` 20000 ms; `PUT /device/channels/{id}` 20000 ms
  and `DELETE` 10000 ms (as today); `PUT /device/radio/jumper` 5000 ms.
- **Operation lock:** add, delete, rewire and the jumper change take the lock (`runOperation('Radios', …)`), and their
  buttons are disabled while another operation runs.
- **Limits checked in the page before a request:** the name is not empty and at most 47 bytes in UTF-8; TX and RX
  are picked; RTS and CTS are both picked or neither; no pin is picked for two roles.
- **Words:** sentence case, the vocabulary of `docs/wired-radios.md` ("wired radio", "maintenance jumper", "Off").
  Server text (labels, reasons, refusal details) renders as text only. Links only from this app's routes and the
  fixed documentation URLs.
- **Size budget** (`make web-size`): packed UI at most 400 KB; first screen at most 90 KB gzipped (71.9 KB today, and
  the Radios page is part of it); 6 requests under `/ui/` on the first load. If the first screen passes 85 KB, the Add
  dialog and `WiringFields` move into a chunk of their own, loaded when a dialog opens, and the styleguide's
  "Lazy pages" rule gets that line.
- **Breakpoints:** phone below 700 px, tablet 700–1099 px, wide 1100 px and up.
- **On-board checks:** no flashing inside tasks. One batched on-board pass after review (see the end).
- **Command output:** every command runs as `<command> 2>&1 | tee <scratch>/<name>.log`.

## Review Focus

1. **The board refuses a pin the page offered.**
   - The pin table is read when the dialog opens, so it can be stale: another tab added a radio, or the jumper
     setting changed.
   - Expected: the dialog stays open, the message line shows the board's detail, the dropdown of the role the detail
     names is marked invalid, and nothing else changes.
   - Pinned in Tasks 2 and 3.
2. **A Save of several requests that stops in the middle** (the rewire is accepted, the mode is refused; Thread is
   being moved onto the radio; the mode is no longer Off because another tab changed it).
   - Expected: the dialog says what was saved and what was refused, the list is read again, and no request repeats.
   - Pinned in Tasks 2 and 4.
3. **A locked radio.**
   - Expected: no control of the page sends a mode other than Off for it; the row and the dialog say why it is
     locked and how to unlock it; turning the jumper on names the radios the restart will switch off before it sends
     anything.
   - Pinned in Tasks 4 and 5.
4. **A phone.**
   - Expected: at 375 px the Add dialog and the Wiring panel fit without sideways scrolling, a long reason in a
     dropdown does not widen the page, and a 47-character name wraps in the row.
   - Pinned in Task 6's end-to-end tests.
5. **Text from the board and from the user** (the name, pin reasons, refusal details, header labels).
   - Expected: shown as text; nothing becomes markup, a class name or a link; a name of only spaces is refused in the
     page.
   - Pinned in Tasks 1, 3 and 4.

---

### Task 0: Rebase the stack on master and cut the branch

No BDD skeleton: this task changes no behaviour (a rebase and a new branch).

- [ ] **Step 1:** rebase `feat/webui-redesign-modern-8c55f9`, `feat/webui-redesign-plan2` and
  `feat/webui-redesign-plan3` on master `4d5e4a44` (record the old tips first; make the backups after the rebase from
  the recorded tips, because `git rebase --update-refs` moves branches inside the range).
- [ ] **Step 2:** `make web-lint web-test web-build web-size`, `make test-tools`, `make test-host`, and the end-to-end
  tests; all pass.
- [ ] **Step 3:** ask the user before force-pushing the three branches.
- [ ] **Step 4:** cut `feat/webui-wired-radios` from `feat/webui-redesign-plan3` and commit this plan there.

### Task 1: Types and the wired-radio decisions

**Files:**
- Modify: `p4/web/src/api/types.ts`, `p4/web/src/pages/radios/logic.ts`
- Create: `p4/web/src/pages/radios/wired_logic.ts`
- Test: `p4/web/tests/pages/radios/wired_logic.test.ts`, `logic.test.ts`, `fixtures.ts`

**Interfaces:**
- `api/types.ts`:
  - `ChannelInfo.kind` gains `'uart'`; `ChannelInfo.uart?: { port: number; pins: WiredPins; locked?: boolean } | null`.
  - `DeviceChannels.uart_max?: number`.
  - `type PinRole = 'tx' | 'rx' | 'rts' | 'cts' | 'reset'`; `type WiredPins = Record<PinRole, number | null>`.
  - `interface HeaderPin { gpio: number; header: string; usable: boolean; reason: string | null; used_by: string | null }`.
  - `interface DevicePins { board: string; mapped: boolean; pins: HeaderPin[] }`.
  - `DeviceStatus.jumper` gains `enabled?: boolean` and `restart_required?: boolean`.
  - `interface JumperReply { enabled: boolean; restart_required: boolean; disables: string[] }`.
- `wired_logic.ts` (all pure):
  - `WIRED_BAUDS: number[]` — 38400, 57600, 115200, 230400, 460800, 921600, 1000000, 2000000.
  - `JUMPER_GPIOS: number[]` — 4, 5, 22.
  - `type WiringDraft = { name: string; tx: string; rx: string; rts: string; cts: string; reset: string }` — a pin is
    its GPIO number as text, `''` for none.
  - `isWired(ch: ChannelInfo): boolean`, `isLocked(ch: ChannelInfo): boolean`.
  - `addButton(snap: DeviceChannels | null, table: DevicePins | null): { show: boolean; disabled: boolean; hint: string }`.
  - `pinsLine(ch: ChannelInfo, table: DevicePins | null): string`.
  - `type PinOption = { value: string; text: string; disabled: boolean }`.
  - `pinOptions(table: DevicePins, role: PinRole, draft: WiringDraft, ownId: string | null): PinOption[]`.
  - `draftOf(ch: ChannelInfo): WiringDraft`, `emptyDraft(): WiringDraft`.
  - `type WiringProblem = { text: string; field: PinRole | 'name' }`.
  - `checkWiring(draft: WiringDraft): WiringProblem | null`.
  - `pinsBody(draft: WiringDraft): WiredPins`, `samePins(a: WiredPins, b: WiredPins): boolean`.
  - `refusedRole(detail: string | null): PinRole | null` — the role in a detail that starts with `pins.<role>`.
  - `jumperView(status: DeviceStatus | null): { show: boolean; enabled: boolean; restartRequired: boolean; seen: boolean }`
    (`seen`: the board saw the jumper at this start).
  - `jumperDisables(snap: DeviceChannels | null): ChannelInfo[]`.
- `logic.ts`:
  - `errorText` learns `pin_unavailable`, `pin_taken`, `no_free_port`, `no_free_channel`, and shows the board's
    detail for `in_use` when there is one;
  - `rowView` gains `idSub: string` (the pins line) and the locked and no-answer views;
  - `cardWhy` gains the locked reason;
  - `plan` gains the wired radio's requests in the order of the Global Constraints, from a `Draft` that now carries
    `wiring: WiringDraft | null`.
- `fixtures.ts` gains `WIRED` (uart-1, off, spinel detected, TX 23, RX 21, reset 20), `WIRED_SILENT` (no firmware, the
  no-answer reason), `WIRED_CHECKING` (the firmware check runs), `WIRED_LOCKED`, `PINS` (a mapped table with usable
  pins, one "Ethernet" pin, the three jumper pins, one pin used by uart-1) and `PINS_UNMAPPED`.

BDD skeleton:

```
wired_logic
    isWired
        On kind uart
            - is true
        On the built-in radio or a USB dongle
            - is false
    isLocked
        On uart.locked true
            - is true
        On a wired radio without the key (older answer)
            - is false
    addButton
        On a channel list without uart_max (older firmware)
            - is not shown
        On fewer wired radios than uart_max and a mapped header
            - is shown and enabled, with no hint
        On uart_max wired radios
            - is disabled with "The board takes 2 wired radios. Delete one to add another."
        On a header that is not mapped
            - is disabled with "This board's header is not mapped yet."
        On no pin table yet
            - is shown and enabled
    pinsLine
        On TX, RX and reset wired and the table known
            - is "uart-1 · pins 7 TX, 11 RX, 13 reset" with the header labels
        On RTS and CTS wired too
            - names all five roles in the order TX, RX, RTS, CTS, reset
        On a NANO label
            - uses it as it is ("P1-12 TX")
        On no table, or a GPIO the table does not list
            - falls back to "GPIO 23 TX"
        On a channel that is not a wired radio
            - is its id alone
    pinOptions
        On a usable free pin
            - is "Pin 7 · GPIO 23" and enabled
        On a pin the board uses
            - is "Pin 13 · GPIO 6 — built-in radio" and disabled
        On a pin of the other wired radio
            - is "… — used by uart-2" and disabled
        On a pin of the radio being rewired
            - is enabled
        On a pin picked for another role in this draft
            - is disabled with that role's name
        On the role's own current pick
            - is enabled
        On an optional role (reset, RTS, CTS)
            - the list starts with "— none —"
        On TX and RX
            - the list starts with a disabled "Choose a pin"
        On a hostile reason or label
            - the text holds it unchanged, as plain text
    checkWiring
        On a complete draft
            - is null
        On an empty name or a name of only spaces
            - names the field "name": "Give the radio a name."
        On a name over 47 bytes (counted in UTF-8)
            - names the field "name"
        On no TX, or no RX
            - names that role
        On RTS without CTS, or CTS without RTS
            - names the missing one: "RTS and CTS go together: pick both or neither."
        On one pin in two roles
            - names the second role
    pinsBody
        On TX, RX and reset
            - is {tx, rx, rts: null, cts: null, reset} with numbers
    samePins
        On the same five values
            - is true
        On one role changed, added or removed
            - is false
    refusedRole
        On "pins.tx: GPIO 4 is used by the maintenance jumper (on in settings)"
            - is "tx"
        On a detail that names no pin role, or null
            - is null
    jumperView
        On a status without jumper.enabled (older firmware), or no status
            - is not shown
        On enabled true and restart_required false
            - is shown, on, with no restart note
        On restart_required true
            - says a restart is pending
        On present true
            - seen is true
    jumperDisables
        On a wired radio that uses GPIO 4, 5 or 22 in any role and is not locked
            - lists it
        On a locked radio, or one clear of those pins
            - does not list it

logic
    errorText
        On pin_unavailable or pin_taken with a detail
            - is "Refused: <detail>."
        On no_free_port
            - is "The board takes 2 wired radios. Delete one first."
        On no_free_channel
            - is "The board remembers 8 radios and all are used. Forget an unplugged USB radio first."
        On in_use with a detail
            - shows the detail
        On in_use without one
            - keeps today's text
    rowView
        On a wired radio
            - idSub is its pins line
        On a locked radio
            - the state is "Locked" in the bad tone and the activity is the board's reason
        On a wired radio in Off with an error (nothing answering)
            - the reason shows under the firmware, also when an earlier firmware record is still there
        On a wired radio while the board checks its firmware (channel_state reinit)
            - the firmware cell says "Checking…" and the state is "Starting"
        On a wired radio that is unavailable for a moment (a rewire or a delete closes it)
            - the state is "Restarting", not "Unplugged"
        On the built-in radio or a USB dongle
            - idSub is '' and everything else is as today
    cardWhy
        On a locked radio and a mode other than Off
            - is "Locked: it uses a pin of the maintenance jumper."
        On a locked radio and Off
            - is ''
    plan
        On a wired radio with only the name changed
            - one request: {label}
        On new pins while the mode is Off
            - one request: {pins}, together with any other changed setting
        On new pins and a mode picked
            - the settings request with the pins, then {mode} alone
        On the same pins as stored
            - the request holds no pins
        On RTS or CTS dropped while flow control is stored on
            - the request holds the pins and flow_control false
        On RTS and CTS added and flow control ticked
            - the request holds the pins and flow_control true
        On a stored mode that is not Off
            - the request never holds pins
        On a speed from the eight of the API
            - {baud} goes with the settings
        On a wiring problem (checkWiring)
            - is {error} with its text, and no request
        On a radio that is not wired
            - the requests are as today
```

- [ ] **Step 1: Write the failing tests**, with fixtures shaped after "Firmware facts the plan relies on".
- [ ] **Step 2: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/wr1-red.log`.
- [ ] **Step 3: Implement** the types, `wired_logic.ts` and the `logic.ts` changes.
- [ ] **Step 4: Run; expect a pass.** `make web-test web-lint 2>&1 | tee <scratch>/wr1-green.log`.
- [ ] **Step 5: Commit** — `feat(web): wired radio decisions and types`.

### Task 2: State and actions

**Files:**
- Create: `p4/web/src/pages/radios/wired_state.ts`
- Modify: `p4/web/src/pages/radios/radios_state.ts`
- Test: `p4/web/tests/pages/radios/wired_state.test.ts`, `harness.tsx`

**Interfaces:**
- Consumes: Task 1; `request`, `runOperation`, `holdOperation`, `waitForBoard`, `loadRadios`, `refreshStatus`.
- Produces `wired_state.ts`:
  - `wired = { pins: signal<DevicePins | null>, jumperLine: signal<Line> }`;
  - `resetWired(): void`;
  - `loadPins(): Promise<boolean>`;
  - `type Refusal = { text: string; role: PinRole | null }`;
  - `addWired(draft: WiringDraft): Promise<Refusal | null>` — POSTs `{kind: 'uart', label, pins}`;
  - `deleteWired(ch: ChannelInfo): Promise<string | null>`;
  - `setJumper(enabled: boolean): Promise<string | null>`;
  - `restartForJumper(): Promise<void>`.
- `radios_state.ts`: `saveChannel` reads the pin table again after a save that sent pins; `resetRadios` also resets
  the wired state. The harness's fake board answers `GET /device/pins` from `board.pins`.

BDD skeleton:

```
wired_state
    loadPins
        On 200 with a pin table
            - stores it and resolves true
        On an error, or a body without a pins list
            - keeps the earlier table and resolves false
    addWired
        On 201
            - resolves null, sets the page line "Added <name>. The board is checking its firmware (about 3 s)."
            - reads the channel list and the pin table again
        On 409 pin_unavailable or pin_taken
            - resolves with the board's detail as text and the role it names
            - reads the pin table again, sets no page line
        On 409 no_free_port or no_free_channel, or 400 bad_value
            - resolves with its text and no role
        On 503 mux_busy
            - resolves with "The board took the request but did not answer in time. Check the list: the radio may have been added."
            - reads the channel list again
        On no answer from the board
            - resolves with the "no answer" text
        On another operation running
            - sends nothing
    deleteWired
        On 204
            - resolves null, sets the page line "Deleted <name>.", reads the list and the pin table again
        On 409 in_use
            - resolves with "Set its mode to Off first." and reads the list again
        On no answer
            - resolves with the "no answer" text
    setJumper
        On 200 with restart_required true
            - resolves null, sets the jumper line "Saved. It applies after a restart."
            - refreshes the status and reads the pin table again
        On 200 with restart_required false
            - the jumper line is "Saved. The board already runs with this setting."
        On a refusal or no answer
            - resolves with its text; the status is unchanged
    restartForJumper
        On an accepted restart
            - holds the operation lock until the board is back, then reads the list, the status and the pin table
        On a refused restart
            - shows the error on the jumper line and releases the lock
    saveChannel
        On a save whose requests held pins
            - reads the pin table again
        On a save without pins
            - is as today
```

- [ ] **Step 1: Write the failing tests.**
- [ ] **Step 2: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/wr2-red.log`.
- [ ] **Step 3: Implement** the state module and the `saveChannel` change.
- [ ] **Step 4: Run; expect a pass.** `make web-test web-lint 2>&1 | tee <scratch>/wr2-green.log`.
- [ ] **Step 5: Commit** — `feat(web): wired radio actions`.

### Task 3: Add a wired radio, and the row

**Files:**
- Create: `p4/web/src/pages/radios/wiring_fields.tsx`, `add_wired_dialog.tsx`, `wiring.module.css`
- Modify: `p4/web/src/pages/radios/radios_page.tsx`, `radios_page.module.css`
- Test: `p4/web/tests/pages/radios/wiring_fields.test.tsx`, `add_wired_dialog.test.tsx`, `radios_page.test.tsx`

**Interfaces:**
- Consumes: Tasks 1 and 2; `Modal`, `Field`, `Button`, `MessageLine`.
- Produces:
  - `<WiringFields table draft ownId disabled invalid onChange>`: four groups as in the mockup. "Wiring": "Board TX →
    radio RX", "Board RX ← radio TX". "Optional": "Reset (active low)", and under "RTS / CTS" the two dropdowns
    "Board RTS → radio CTS" and "Board CTS ← radio RTS" *(my call 1)*. `invalid` is the role to mark
    (`aria-invalid`).
  - `<AddWiredDialog onClose>`: Name, `WiringFields`, the note "Power the radio from the header's 3V3 and GND. After
    adding, the board checks which firmware answers (about 3 s).", a link "Wiring guide" to
    `docs/wired-radios.md` on GitHub, the message line, Cancel and "Add radio".
  - `RadiosPage`: the button "Add a wired radio" in the page header with its hint under it; the pins line under a
    wired radio's id; the hint under the table also says "A wired radio is checked when it is added and at every
    start."

BDD skeleton:

```
WiringFields
    On a pin table
        - shows the five dropdowns with their labels, grouped as "Wiring" and "Optional"
        - each option reads "Pin <label> · GPIO <n>", greyed ones with their reason
    On a pick
        - calls onChange with the draft changed in that role only
    On "— none —" for an optional role
        - calls onChange with that role empty
    On invalid="rx"
        - the RX dropdown has aria-invalid and the others do not
    On disabled
        - every dropdown is disabled
    On no pin table
        - shows "Reading the board's pins…" and no dropdown

AddWiredDialog
    On open
        - reads /device/pins once and focuses the Name field
    On the pin table failing to load
        - says "The board's pins could not be read: <reason>" and "Add radio" is disabled
    On "Add radio" with a complete draft
        - POSTs {kind: "uart", label, pins} with GPIO numbers and null for roles not wired
        - the label is the name without leading or trailing spaces
        - closes, and the page line says the radio was added
    On "Add radio" with a problem (no name, no TX, RTS without CTS, a pin twice)
        - shows the problem on the message line, marks the field, sends nothing
    On a refusal that names a role
        - stays open, shows the board's detail, marks that dropdown, and its options are read again
    On another refusal, or no answer
        - stays open and shows the text
    On Cancel or Escape
        - closes and sends nothing
    On another operation running
        - "Add radio" is disabled
    On a hostile name
        - is sent as typed and shown as text

RadiosPage
    On a channel list with uart_max and a free slot
        - shows "Add a wired radio"; a click opens the dialog
    On uart_max wired radios
        - the button is disabled and its hint says why
    On a header that is not mapped
        - the button is disabled with "This board's header is not mapped yet."
    On a channel list without uart_max
        - shows no button and does not read /device/pins
    On the first load with uart_max
        - reads /device/pins once; the 5 s polls do not read it again
    On a wired radio in the list
        - its row shows the pins line under its id
    On a locked radio
        - the row's state is "Locked" and its activity cell holds the reason
    On a wired radio whose firmware is being checked
        - its row says "Checking…", and the list is read every 2 s until the check ends
```

- [ ] **Step 1: Write the failing tests.**
- [ ] **Step 2: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/wr3-red.log`.
- [ ] **Step 3: Implement** the two components and the page changes.
- [ ] **Step 4: Run; expect a pass.** `make web-test web-lint 2>&1 | tee <scratch>/wr3-green.log`.
- [ ] **Step 5: Commit** — `feat(web): add a wired radio on the Radios page`.

### Task 4: Configure a wired radio — name, wiring, serial line, delete, locked

**Files:**
- Modify: `p4/web/src/pages/radios/configure_dialog.tsx`, `configure_dialog.module.css`, `radios_page.tsx`
- Test: `p4/web/tests/pages/radios/configure_dialog.test.tsx`

**Interfaces:**
- Consumes: Tasks 1 to 3. `ConfigureDialog` gains the props `table: DevicePins | null` and
  `onDelete: () => Promise<string | null>`.
- Produces, for a wired radio only (the dialog of the built-in radio and of a USB dongle keeps today's content):
  - a Name field at the top *(my call 3)*;
  - a "Wiring" panel with `WiringFields`. While the stored mode is not Off the dropdowns are disabled and the panel
    says "Set the mode to Off and save to change the wiring."; under it: "After a wiring fix with the same pins, the
    board checks the radio again at its next restart.";
  - the "Serial line" panel with the eight speeds and "Hardware flow control", which is enabled only with RTS and CTS
    picked; its hint is "Needs RTS and CTS wired." *(my call 4)*;
  - "Delete this radio" in the footer, enabled only while the stored mode is Off (else its hint "Set the mode to Off
    first."), with the confirm "Delete <name>? Its wiring and settings are deleted.";
  - on a locked radio: a warning with the board's reason and "Rewire it onto other pins, or turn the maintenance
    jumper off in the built-in radio's settings and restart."; every mode card but Off is disabled with the locked
    reason.

BDD skeleton:

```
ConfigureDialog (a wired radio)
    On open
        - reads /device/pins once
        - shows the Name field, the Wiring panel with the stored pins picked, and the Serial line panel
    On the stored mode Off
        - the pin dropdowns are enabled; "Delete this radio" is enabled
    On another stored mode
        - the dropdowns are disabled, the panel says to set the mode to Off first
        - "Delete this radio" is disabled with its hint
    On a new name and Save
        - PUTs {label} and closes
    On new pins and Save
        - PUTs {pins}; the page line says the radio was saved
    On new pins and a mode picked
        - PUTs the pins first and the mode alone after them
    On RTS and CTS picked
        - "Hardware flow control" becomes available
    On RTS or CTS removed while flow control is ticked
        - the tick is cleared, and Save sends flow control off in the request that holds the pins
    On the radio unavailable for a moment (a rewire closes it)
        - shows no "Unplugged" warning and no "Forget this radio"
    On a wiring problem at Save
        - shows it, marks the field, sends nothing
    On a refused rewire (409 pin_taken, pin_unavailable, in_use, busy)
        - stays open, shows the board's text, marks the role it names
    On a rewire accepted and the mode refused
        - says what was saved and what was refused
    On "Delete this radio" and its confirm
        - DELETEs the channel and closes; the page line says it was deleted
    On Cancel in the confirm
        - sends nothing
    On a refused delete
        - stays open and shows the text
    On a locked radio
        - shows the reason and how to unlock it
        - only Off can be picked; the name, the wiring and Delete work
    On the radio leaving the list while the dialog is open
        - the dialog closes (as today)

ConfigureDialog (the built-in radio, a USB dongle)
    On open
        - shows no Name field, no Wiring panel and no Delete button, and does not read /device/pins
```

- [ ] **Step 1: Write the failing tests.**
- [ ] **Step 2: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/wr4-red.log`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; expect a pass.** `make web-test web-lint 2>&1 | tee <scratch>/wr4-green.log`.
- [ ] **Step 5: Commit** — `feat(web): rewire, rename and delete a wired radio`.

### Task 5: The maintenance jumper setting

**Files:**
- Create: `p4/web/src/pages/radios/jumper_panel.tsx`
- Modify: `p4/web/src/pages/radios/configure_dialog.tsx`, `p4/web/src/pages/firmware/recovery_card.tsx`,
  `p4/web/src/pages/firmware/logic.ts`
- Test: `p4/web/tests/pages/radios/jumper_panel.test.tsx`, `configure_dialog.test.tsx`,
  `p4/web/tests/pages/firmware/recovery_card.test.tsx`, `logic.test.ts`

**Interfaces:**
- Consumes: Tasks 1 and 2; `Switch`, `ConfirmDialog`, `Button`, `MessageLine`.
- Produces:
  - `<JumperPanel>` in the built-in radio's Configure dialog, shown when `jumperView(status).show`: the heading
    "Maintenance jumper", the switch "Listen on the maintenance jumper's pins", the text "On: the board can recover
    the built-in radio and show its console through the jumper, and GPIO 4, 5 and 22 are kept for it. Off: wired
    radios may use those pins.", a link to `docs/maintenance-jumper.md`, the jumper line, and while a restart is
    pending "Applies after a restart." with "Restart now" *(my call 6)*.
  - Turning it on with radios in `jumperDisables`: a confirm "Turn the maintenance jumper on?" that lists their
    names: "At the next restart these wired radios are switched off and locked, because they use its pins: …".
    With none: no question.
  - Turning it off: a confirm "Turn the maintenance jumper off?" with "Remove the jumper wires first. With the wires
    fitted, a wired radio on these pins can disturb the built-in radio." *(my call 5)*. When the board saw the
    jumper at this start, the text begins "The board sees the jumper fitted now." *(my call 9)*.
  - `firmware/logic.ts`: `jumperOff(status: DeviceStatus | null): boolean` (the setting runs off: `enabled` false and
    no restart pending). The recovery card then shows the chip "Jumper off in settings" and "The maintenance jumper
    is off in settings. Turn it on in the built-in radio's settings on the Radios page, then restart." with a link
    to Radios, instead of the "fit the jumper" text *(my call 7)*.

BDD skeleton:

```
JumperPanel
    On a status without jumper.enabled
        - renders nothing
    On enabled true
        - the switch is on
    On a restart pending
        - shows "Applies after a restart." and "Restart now"
    On turning it off
        - asks first, with the warning about the wires
    On turning it off while the board sees the jumper
        - the question says the jumper is fitted now
    On a board that has not seen the jumper (present false)
        - the switch still shows
    On the confirm
        - PUTs {enabled: false}; the line says it applies after a restart
    On Cancel
        - sends nothing; the switch stays as it was
    On turning it on with no wired radio on its pins
        - PUTs {enabled: true} without a question
    On turning it on with wired radios on its pins
        - asks first and names each of them
    On a refusal or no answer
        - shows the text; the switch shows the stored value again
    On "Restart now"
        - POSTs /device/reboot and waits for the board
    On another operation running
        - the switch and "Restart now" are disabled

ConfigureDialog
    On the built-in radio
        - holds the jumper panel
    On a USB dongle or a wired radio
        - holds no jumper panel

firmware logic
    jumperOff
        On enabled false and no restart pending
            - is true
        On enabled false with a restart pending (still running on)
            - is false
        On enabled true, or a status without the key
            - is false

RecoveryCard
    On the jumper off in settings
        - shows "Jumper off in settings", the text that says where to turn it on, and a link to Radios
        - shows no Recover button
    On the jumper on and not fitted, or fitted
        - is as today
```

- [ ] **Step 1: Write the failing tests.**
- [ ] **Step 2: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/wr5-red.log`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; expect a pass.** `make web-test web-lint 2>&1 | tee <scratch>/wr5-green.log`.
- [ ] **Step 5: Commit** — `feat(web): maintenance jumper setting on the Radios page`.

### Task 6: End-to-end, size and docs

**Files:**
- Create: `p4/web/e2e/wired.spec.ts`
- Modify: `p4/web/e2e/board.ts`, `docs/wired-radios.md`, `docs/radios.md`, `docs/maintenance-jumper.md`,
  `docs/api.md`, `docs/web-ui.md` if it lists what the Radios page does
- Test: `tools/tests/test_wired_radio_docs.py` if a changed sentence is pinned there

**Interfaces:**
- `e2e/board.ts` gains `stubWired(page, { channels, pins })`: answers `GET /device/channels` with a list that holds a
  wired radio and `uart_max`, `GET /device/pins`, and records `POST`, `PUT` and `DELETE` bodies. The committed
  recording has no wired radio; it is recorded again in the on-board pass and the stub is then dropped where the
  recording covers it.
- Docs: the "Over the API only, for now" note of `docs/wired-radios.md` becomes the steps on the Radios page (the
  `curl` examples stay as the API way); `docs/radios.md` line "Add one over the API for now" and the "no switch on the
  web page yet" sentences of `docs/maintenance-jumper.md` and `docs/api.md` are corrected. The docs BDD is skipped:
  docs edits only.

BDD skeleton (end-to-end, Chromium, the stubbed board):

```
Wired radios
    On "Add a wired radio" with a name and TX and RX picked
        - the POST body holds the label and the GPIO numbers
        - the dialog closes and the page line says the radio was added
    On a pin the board uses
        - its option is disabled and names the reason
    On a refusal with "pins.tx: …"
        - the dialog stays open, shows the detail and marks the TX dropdown
    On a wired radio's Configure with the mode Off
        - the new pins are sent in a PUT without a mode
    On "Delete this radio" and its confirm
        - a DELETE is sent
    On a phone (375 px), light and dark
        - the Add dialog and the Wiring panel do not scroll sideways
        - a 47-character name wraps in its row
    On the keyboard alone
        - the Add dialog can be filled and sent, and focus returns to the button after it closes
    On the Radios page with a wired radio
        - no request goes to Thread REST or the Thread web GUI
```

- [ ] **Step 1: Write the end-to-end tests and the stub; run; expect failures only where a fix is needed.**
- [ ] **Step 2: Fix what they find.**
- [ ] **Step 3: `make web-build web-size`:** the budget holds; if the first screen is over 85 KB, move the Add
  dialog and `WiringFields` into their own chunk (Global Constraints) and add the styleguide line.
- [ ] **Step 4: Update the docs; `make test-tools`.**
- [ ] **Step 5: Full run:** `make web-lint web-test web-build web-size`, the end-to-end tests, `make test-tools`,
  `make test-host`; all pass.
- [ ] **Step 6: Commit** — `test(web): e2e and size checks for wired radios` and `docs: wired radios in the web UI`.

## On-board pass (after review, once, batched; not a task)

Lease the board through the clerk and re-read `app.version` before every on-board action. Install a test build of
the branch tip (`make build-test`, then `make ota`), and do not restart it in its first 60 s. A spinel module must be
on the header (the ESP32-C6 `ot_rcp` module of the PR #81 pass, header pins 7, 11 and 13 plus GND). Thread tests use
`ha-thread-bbc1`; nothing forms on channels 11, 15 or 25. Note the board's network mode right after every restart.

1. **Add:** the dropdowns match `GET /device/pins` (labels, reasons, the jumper pins greyed); the row says "Checking…" and
   then shows the module's firmware within 10 s; the row shows the pins.
2. **Refusals:** a second radio on a taken pin; a third radio (the button is disabled); a rewire while its mode is
   the RCP proxy.
3. **Rewire, rename, delete:** new pins while Off (the firmware is detected again); a rename; flow control only with
   RTS and CTS; delete with the confirm. Added by the final review: new pins and a mode in one Save, once with Thread,
   once with Zigbee, once with the RCP proxy (the page waits for the firmware check before it sends the mode; the
   reviewer read in the firmware that a start during the check is refused with 409 `busy`, which was never seen on a
   board).
4. **Modes:** Thread moved onto the wired radio and back; the RCP proxy with a remote client.
5. **Nothing answering:** add a radio on free pins with nothing wired: the row shows the "no answer" reason.
6. **Jumper:** off, restart: GPIO 4, 5 and 22 become usable; a radio added on one of them; on again: the confirm
   names it; restart: it is locked, the row and dialog say why, only Off, rename, rewire and delete work; a rewire
   unlocks it. The Firmware page's recovery card in all four states of `enabled` and `restart_required`: "off in
   settings", "on after a restart", and fitted or not as before. Put the setting back as found.
7. **A phone, or 375 px:** the Add dialog and the Wiring panel.
8. **Record** `tools/docs_preview/recording.json` again with a wired radio in the list and `/device/pins`; drop the
   stubs the recording covers.
9. **Left over:** the items still open from Plans 2 and 3 (a Thread move between two radios, a USB/IP attach, a
   real phone).
