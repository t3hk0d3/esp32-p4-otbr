# Flasher Board Outline Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.
> Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The live board drawing on the Flash page (`docs/overrides/flash.html`) shows the board that is selected, and
changes when the user picks another board. During the radio step it shows where the data actually goes.

**Radio animation today (wrong):** all traces share one `traceClass`. While the page sends the radio image and while
the board installs it (`radio_sending`, `radio_installing`), the USB→P4 traces **and the P4→flash trace** run, and
the flash part stays lit. There is no trace from the P4 to the radio, and the radio chip only gets a static "found"
glow. But the radio step never touches the P4's flash: the board holds the image in PSRAM
(`docs/reference/radio-console.md`, `no_memory`) and writes it to the radio over UART.

**Radio animation after the fix:**

| Stage | USB→P4 traces | P4→flash trace | P4→radio trace (new) | Radio chip |
| --- | --- | --- | --- | --- |
| `radio_checking` | live | good (P4 done) | live | as today |
| `radio_sending` | run | good | live | as today |
| `radio_installing` | live | good | run | busy (copper glow, as the flash while writing) |
| `radio_done`, `radio_current` | good | good | good | found |
| `radio_failed`, `radio_port_lost`, `radio_fault` | bad | good | bad | as today |
| any P4 stage | unchanged (today's `traceClass`) | unchanged | idle | unchanged |

`traceClass` splits into `usbTraceClass`, `flashTraceClass` and `radioTraceClass`; `radioChipClass` gains the busy
state (`chip on`, a new `.fl .chip.on` rule in `docs/assets/flash.css` styled like `.flash-part.on`). Every board
outline draws the P4→radio trace.

**Today:** the page has one inline SVG (`.fl-board`), drawn after the ESP32-P4-WIFI6-POE-ETH: a USB-C port with RST and
BOOT on its left, RJ45 and TF on the bottom edge, the P4, a flash part labelled `32 MB` (fixed text), the radio chip
(name bound to `radioName`). `flasher.js` lights its parts through `data-class` / `data-text` bindings from `view()`.
Nothing in it depends on `state.board`, so a DEV-KIT or a NANO is shown as a POE-ETH with 32 MB of flash.

**Architecture:**

- **Where the mapping lives: the page.** The drawing is presentation; `targets.json` already carries the board id
  (`board`) and the facts the drawing shows (`flash_mb`, `radio_name`). The registry (`p4/targets/targets.json`,
  `tools/targets.py`) and `tools/flash_manifest.py` do not change.
- The SVG keeps its frame (viewBox, cable, labels) and holds one `<g data-board="<board_id>">` per board of the registry
  plus one `<g data-board="any">`: the fallback, a generic board (P4, flash, radio, USB-C with RST/BOOT; no RJ45/TF,
  no edge layout claims). Each group carries the same bindings as today's drawing (`chipClass`, `flashClass`,
  `portRing`, `buttonRing`, `traceClass`, `radioName`, ...), so the step lighting works on every outline unchanged.
- `view()` gains `outline` (the selected board id, `''` before a board is chosen), `flashText` (the chosen target's
  `flash_mb`, else the detected flash size, else empty: the part then reads just `flash`) and `outlineLabel` (the SVG's
  `aria-label`, naming the board when one is chosen).
- New pure function `Flasher.pickOutline(available, board)`: the group to show. `render()` calls it with the
  `data-board` values in the page and hides every other group. A board id without a group (a newer release's board)
  gets `any`.
- New binding kind `data-aria="<key>"` sets `aria-label`; added to the template binding test.
- Drawings: hand-drawn SVG in the page's existing style (`docs/assets/flash.css` classes `pcb`, `part`, `chip`,
  `ring`, `silk`, ...), top view, the USB-C port the page tells the user to plug in at the cable (`M133 470 V540`
  path moves with it per group). Simplified: board shape, the P4 USB-C port, RST/BOOT, P4, flash, radio module, and the
  one or two big landmarks that help the user orient the board (RJ45, USB-A, header).
    - POE-ETH: today's drawing, moved into its group (source: `docs/images/board.svg`).
    - NANO-WIFI6-DB: from `docs/images/nano-db-c5-wiring.svg` (USB-C, BOOT, RESET on the top edge, RJ45 and the C5
      module on the bottom edge, P1/P2 headers along the sides), turned so the USB-C edge faces the cable.
    - Module-DEV-KIT: one edge carries the USB-C "UART" port (CH343, the one to plug in), the RJ45 and two stacks
      of two USB-A sockets (the stack next to the RJ45 holds the direct port, bottom, and a hub port; the other stack
      two hub ports); the 40-pin header from `docs/images/devkit-c6-wiring.svg`. Checked on moddevkit-a 2026-12-02/03.
      Where RST and BOOT sit is not known: the drawing marks them near the USB-C port only once confirmed, else draws
      them in the generic spot of the `any` outline.
    - WIFI6-DEV-KIT, NANO: **layout unknown to the repo** (Waveshare's wiki refuses automated fetches; no photos on
      this machine). See the open question; until it is answered these two use the `any` outline.

**Update 2026-12-03 (after review):** every board gets its own outline, to scale from Waveshare's dimension drawings
(docs.waveshare.com, read in the browser): `tools/flash_outlines.py` writes the groups into the page
(`make flash-outlines`, `--check` in `tools/tests/test_flash_outlines.py`). Corrections to the layout notes above:
on both DEV-KITs the flashing port is the USB-C marked USB TO UART on the bottom edge next to the native USB-C,
BOOT and RST are on the left edge, the USB-A ports and the RJ45 on the right edge. "any" is a plain generic board.

**Tech Stack:** Jinja/HTML + inline SVG, vanilla JS (`docs/assets/flasher.js`), pytest + node page tests
(`tools/tests/test_flash_page.py`, `tools/tests/flash_page_harness.js`), `make test-tools`.

**Styleguide:** `STYLEGUIDE.md` ("Commands and docs": guide page, images; tests: a pytest class per scenario, one
`test_<effect>` per effect, as in `tools/tests/`). JS follows the file's existing style (2-space indent, `/* */`
comments, pure helpers exported on `api`).

## Open question (blocks the three drawings, not the mechanism)

Where on the WIFI6-DEV-KIT and the NANO are: the USB-C port used for flashing (the CH343 one), RST and BOOT, RJ45,
USB-A, and the pin header (which edge, left/middle/right)? Does the WIFI6-DEV-KIT share the Module-DEV-KIT's layout?
And on the Module-DEV-KIT, where are RST and BOOT? A phone photo of each board's top side, or one line per part, is
enough. Without it those two ship on the `any` outline and `docs/flash.md` says so.

## BDD skeleton

```
Flasher.pickOutline(available, board)
    On a board with a drawing
        - returns that board id
    On a board without a drawing (a board newer than the page)
        - returns 'any'
    On no board chosen ('' or null)
        - returns 'any'

Flasher.view (live board)
    Before detection (idle)
        - outline is ''
        - flashText is ''
        - outlineLabel names no board ("The board with its USB-C port, ...")
    After detecting a chip that fits one board (POE-ETH, 32 MB)
        - outline is ESP32-P4-WIFI6-POE-ETH
        - flashText is "32 MB"
        - outlineLabel names "Waveshare ESP32-P4-WIFI6-POE-ETH"
    After detecting a chip that fits several boards (v3, 16 MB), before a pick
        - outline is ''
        - flashText is "16 MB" (the detected size)
    On picking a board among several
        - outline is the picked board id
        - radioName is the picked board's radio (ESP32-C5 for the NANO-WIFI6-DB)
    On picking another board after that
        - outline is the newly picked board id
    On choose by hand with several boards, after a pick
        - outline is the picked board id
    On restart
        - outline is '' again
    During the radio step
        - outline stays the installed board's id

Flasher.view (radio animation)
    During a P4 stage (reading, writing, done, ...)
        - usbTraceClass and flashTraceClass equal today's traceClass for that stage
        - radioTraceClass is 'trace'
    While checking the radio (radio_checking)
        - radioTraceClass is 'trace live'
    While sending the radio image (radio_sending)
        - usbTraceClass is 'trace live run'
        - flashTraceClass is 'trace good' (not running)
        - radioTraceClass is 'trace live'
    While the board installs it (radio_installing)
        - usbTraceClass is 'trace live' (not running)
        - flashTraceClass is 'trace good'
        - radioTraceClass is 'trace live run'
        - radioChipClass is 'chip on'
    When the radio is done or current (radio_done, radio_current)
        - radioTraceClass is 'trace good'
        - radioChipClass is 'chip found'
    When the radio step fails (radio_failed, radio_port_lost, radio_fault)
        - usbTraceClass and radioTraceClass are 'trace bad'
        - flashTraceClass is 'trace good'

flash.html (template)
    The live board
        - has one data-board group per board of p4/targets/targets.json, plus 'any'
        - every group carries the port, button, chip, flash and radio bindings
        - every data-board / data-aria binding names a view key or a registry board
```

`render()` itself stays untested (no DOM in the harness, as today); it only feeds `pickOutline` and sets `hidden`.

## Tasks

### Task 1: outline selection in flasher.js

**Files:** `docs/assets/flasher.js`, `tools/tests/test_flash_page.py`

- [ ] Tests first for `pickOutline` and the `view` scenarios above (new classes `TestPickOutline`,
      `TestLiveBoardOutline`; the several-boards scenarios use `run_sized` / `run_several_boards`). Run
      `make test-tools 2>&1 | tee <scratch>/test-tools.log`; they fail.
- [ ] Add `pickOutline`, the `outline`, `flashText`, `outlineLabel` view keys, the `data-board` handling and the
      `data-aria` binding in `render()`; export `pickOutline`. Tests pass.

### Task 1b: radio animation in flasher.js

**Files:** `docs/assets/flasher.js`, `docs/assets/flash.css`, `tools/tests/test_flash_page.py`

- [ ] Tests first (`TestLiveBoardRadio`, one test per effect of "Flasher.view (radio animation)"); they fail.
- [ ] Split `traceClass` into `usbTraceClass`, `flashTraceClass`, `radioTraceClass`; add the `chip on` state to
      `radioChipClass` and the `.fl .chip.on` rule (kept still under `prefers-reduced-motion`, as the other rules).
      Tests pass.

### Task 2: per-board groups in flash.html

**Files:** `docs/overrides/flash.html`, `docs/assets/flash.css` (only if a group needs a new class),
`tools/tests/test_flash_page.py`

- [ ] Template tests first (`TestTemplate`: groups per registry board, bindings per group, `data-aria` in the
      binding test).
- [ ] Move today's drawing into `data-board="ESP32-P4-WIFI6-POE-ETH"`; bind the flash text to `flashText`; bind the
      USB→P4 traces to `usbTraceClass`, the P4→flash trace to `flashTraceClass`, and add a P4→radio trace bound to
      `radioTraceClass`.
- [ ] Draw `any`, `ESP32-P4-NANO-WIFI6-DB` and `ESP32-P4-Module-DEV-KIT`; the WIFI6-DEV-KIT and the NANO get their
      own drawing once the open question is answered, else a group that reuses the `any` drawing (kept so the
      template test lists every board).
- [ ] Check by eye: `make docs`, serve the site, open `/flash/`, step through idle → detected → board switch with the
      fake-free page (pick boards in **Choose firmware by hand**), light and dark scheme, at 375 px width. Screenshot
      each outline to the scratchpad for the user.

### Task 3: docs

**Files:** `docs/flash.md`

- [ ] One sentence under "How it works" step 2: the drawing shows the picked board, and changes when another is picked;
      a board the page has no drawing for is shown as a generic board.

### Task 4: commit

- [ ] `make lint` and `make test-tools`, both through `tee`. Commit on `feat/flasher-board-outline` (from
      `feat/esp32-p4-board-adaptation-7ba687`). Not pushed.
