# Wired UART radios: radio modules on the P4's header pins: design

Status: draft for review, 2026-12-08.

Marks used below: *(my call)* is a choice made while writing this spec, not one the user made; everything else not so
marked was decided with the user.

## 1. Purpose

Today a radio reaches the board in two ways: the built-in ESP32-C6/C5 over SPI, and one USB dongle on the USB-A port.
People also own bare radio modules with a UART: EFR32 and nRF52840 modules, and CC2652P boards
([issue 68](https://github.com/t3hk0d3/esp32-p4-otbr/issues/68): a CC2652P on a WT32-ETH01's UART, driven by
zigbee2mqtt, that its owner wants to move to the P4 without a USB-serial board in between).

A **wired radio** is such a module wired to free GPIOs on the P4's header. The user adds it in the web UI (name, then
pins from dropdowns), and it becomes one more channel on the Radios page, next to the built-in radio and USB dongles,
with the same modes.

Why UART and not USB: the USB port stays free for USB/IP, which takes the whole port and makes every USB channel
`unavailable` while it is on. A wired radio never competes for the USB port or its one open slot.

What a wired radio can run, by its firmware:

- spinel RCP (nRF52840 `ot-rcp`, EFR32 RCP): `otbr`, `ziggurat` (it runs on any spinel RCP) or `rcp-proxy`;
- EZSP or ZNP coordinator firmware (EFR32 NCP, CC2652P Z-Stack): `rcp-proxy` only (ZHA or zigbee2mqtt on another host).

## 2. Goals, non-goals, anti-goals

Goals:

- Up to **2** wired radios at once *(my call: UART2–UART4 are free, but each wired radio costs a frame pool, an
  eventfd, an RX task and rcp-proxy sockets; 2 covers "one for Thread or Zigbee, one for a remote coordinator")*.
- Pins: TX and RX required; an RTS/CTS pair and a RESET line optional.
- Everything a USB channel has: firmware detection, modes, line settings (baud, flow control), counters, rcp-proxy
  settings, the move of Thread onto it.
- Live: adding, rewiring and deleting a wired radio never reboots the board (a mode change that reboots today, such as
  entering or leaving `ziggurat`, still does).
- The board refuses pins that would break it (boot straps, Ethernet, the built-in radio's lines, the console) and pins
  another wired radio uses. The firmware enforces this, not only the UI.

Non-goals:

- **SPI wired radios**, and moving the built-in radio onto the same connector mechanism. The user's idea, kept for
  later and optional; nothing here may make it harder, nothing here prepares it.
- Flashing a wired radio's firmware from the board (its boot or BSL pin). Users flash the module elsewhere.
- A UI in the old web pages (`radios.html`): the connector UI lives only in the new SPA (§5.8).
- Wired radios on other UART-like links (RS-485, a second board over UART).

Anti-goals (a failure even if it works):

- A pin choice that stops the board from booting, cuts Ethernet or disturbs the built-in radio.
- Any regression in the built-in radio's or the USB dongles' paths: they are hardware-verified, and this feature must
  leave them alone (§4 is chosen for that).
- A wired radio silently taking Thread or Zigbee away from another radio: deleting or rewiring one never moves a mode.

## 3. Constraints

Hardware:

- The P4 has UART0–UART4 plus an LP UART. UART0 is the console (`CONFIG_ESP_CONSOLE_UART_DEFAULT`, the CH343 bridge);
  UART1 is the maintenance jumper's log receiver and flasher (`rcp_sync/jumper.h`, P4 GPIO 4/5, boot line 22). Wired
  radios use UART2 and UART3 *(my call: a fixed mapping, `uart-1` → UART2, `uart-2` → UART3; UART4 stays spare)*.
  UART signals go through the GPIO matrix, so any suitable GPIO works.
- Pins the board uses, from `p4/main/board.h` (equal on all five boards): Ethernet RMII and MDIO (28–31, 34, 35, 49–52),
  the built-in radio's SPI/SDIO lines (14–19), its UPDATE (6) and RESET (54) lines, the jumper (4, 5, 22). Plus the
  console's UART0 pins, the flash, PSRAM and USB pins, the P4's strapping pins (P4 datasheet), and pins wired to
  on-board parts on a given board (an audio codec's I2C, an amplifier enable, as its schematic shows).
- The jumper pins (4, 5, 22) are refused only while the maintenance jumper is on in settings (§5.12, decided with the
  user 2026-12-08; it replaces the first draft's "refused whether or not a jumper is fitted"). The UART1 receiver
  listens on GPIO 4 and ROM recovery drives 5 and 22 only while it is on.
- Pins on a 1.8 V I/O bank are never offered: the modules are 3.3 V.
- Header layouts differ per board (pin numbering, which GPIOs reach a header at all). The five boards' headers must be
  read from Waveshare's schematics.
- A module with a power amplifier can draw well over 100 mA from the header's 3V3. The docs warn; the board cannot
  check.

Codebase (as of master 1958dd91):

- `radio_mux` channels are `RADIO_MUX_KIND_BUILTIN` or `RADIO_MUX_KIND_USB`; `mux.c` branches on the kind in about 54
  places. Transports are files next to each other: `radio_transport.c` (the C6, SPI) and `usb_transport.c` (USB,
  byte stream, HDLC or raw), each owning its `mux_port_t` (frame pool of `RADIO_MUX_POOL_SLOTS` × ~2.2 KB internal RAM,
  eventfd, RX ring).
- `RADIO_MUX_CHANNELS_MAX` is 8 and handles pack the slot in 3 bits (`RADIO_MUX_HANDLE_SLOT_BITS`).
  `RADIO_MUX_EVENTFD_COUNT` (2 today) feeds `app_main`'s eventfd VFS registration.
- The channel NVS blob is version 1, 336 bytes, guarded by a `_Static_assert` (`mux_nvs.c`).
- Firmware detection (`radio_mux_detect.h`) drives any byte transport: reopen at a baud, write, collect. It records the
  baud that answered.
- `rcp_proxy` sizes its sockets for two channels at once (`RCP_PROXY_SOCKETS`, the C6 and one USB device); the board
  runs close to lwIP's socket limit (USB/IP, HTTP, routing).
- USB-only rules stay USB-only: at most one USB channel stored in a mode other than `off`, standby, eviction, the USB/IP
  refusal (`radio_mux_usb_external_refuses`).
- Core placement (`common/board_cores`): radio transports run on `NET_CORE`, never `MGMT_CORE`.
- The web UI redesign (Preact SPA in `p4/web/`, draft PRs #71 and #74, stacked, merged to master once at the end) has
  a Radios page reading `GET /device/channels`. The old pages key off `ch.usb` and treat any other channel like the
  built-in one.
- Styleguide: `STYLEGUIDE.md` (astyle, component prefixes, `esp_err_t` with `ESP_RETURN_ON_ERROR`, fixed hardware facts
  as header constants, host tests in `<component>/test_host/` named `"<scenario>: <effect>"`, target tests in
  `p4/pytest/`).

## 4. Approaches

1. **UART as a third channel kind in the mux (chosen).** A new `uart_transport.c` next to `usb_transport.c`, with the
   same shape (open at baud and flow, change line, close, write, RX feeding the mux's byte path). A wired radio's
   definition is stored like a remembered channel; adding one is a plug-in, deleting one an unplug, so the attach
   state machine, detection, modes and rcp-proxy work unchanged. Cost: a UART case at each kind branch in `mux.c`.
   Chosen because it serves issue 68 and the EFR32/nRF modules fastest and leaves the built-in and USB paths untouched.
2. **A transport interface first, then UART.** Pull an ops table out of the mux, move USB onto it, add UART as the
   second implementation; SPI and the built-in radio later as a third. Cleanest base for SPI, but it rewrites the
   hardware-verified USB path before UART gives anything. Not chosen; if SPI wired radios become real, the interface is
   easier to cut with three concrete transports in hand.
3. Dropped: UART posing as a USB device (it would share the single USB slot and the USB/IP refusal, the thing this
   feature avoids); rcp-proxy straight on a UART outside the mux (issue 68 taken literally, but no `otbr` or `ziggurat`
   and no Radios row).

Pin picking in the UI: **dropdowns** (chosen) over a clickable header drawing (a drawing per board, more UI, cramped
on a phone). The drawing goes into the docs' wiring guide as a static picture instead.

## 5. Design

### 5.1 What a wired radio is

- A channel of the new kind `uart` (`RADIO_MUX_KIND_UART`, wire name `"uart"`).
- Id `uart-1` or `uart-2`, by the UART it uses; a deleted id is free for the next one added *(my call)*.
- A label the user gives (the name in the Add dialog), at most `RADIO_MUX_LABEL_MAX` - 1 characters, not empty.
- Its wiring: `tx`, `rx` (required), `rts`, `cts` (optional, both or neither), `reset` (optional), as P4 GPIO numbers.
  The header label is presentation only (§5.5).
- Wired radios count toward `RADIO_MUX_CHANNELS_MAX` (8) *(my call: no change to the handle packing; with 2 wired radios
  the board remembers up to 5 USB dongles instead of 7)*.
- Caps in the API: `hw_reset` true when a reset pin is wired, `flow_control` true when RTS/CTS are wired,
  `firmware_update` false.

### 5.2 Lifecycle

- **Add:** the definition is checked (§5.5) and stored, the channel is created in mode `off`, and it is plugged in: its
  port opens, firmware detection runs as for a USB dongle at plug-in, and the channel shows the result.
- **Boot:** every stored wired radio is plugged in at mux start, like the built-in radio. One whose pins this firmware
  no longer accepts (a pin table changed in an update) is listed in fault with a reason naming the pin and is not
  opened.
- **Rewire** (pins changed) and **delete**: allowed only while the stored mode is `off` *(my call: no surprise move of
  Thread or Zigbee, and no question of what a running consumer sees)*; refused otherwise. A rewire is an unplug
  followed by a plug-in at the new pins. A delete unplugs, releases the UART and pins, and forgets the channel's
  settings.
- **Rename** (label only) and line, mode and rcp-proxy changes: any time, as for other channels.
- **Nothing wired or nothing answering:** detection finds no firmware; the channel stays in `off` or `rcp-proxy` (which
  fits any firmware); `otbr` and `ziggurat` are refused as for an undetected USB dongle. There is no presence signal.

### 5.3 Line, detection and modes

- The UART runs 8N1 at the channel's stored baud (default 460800, the accepted list in `radio_mux_baud_ok`), with
  hardware flow control when `flow_control` is on, which needs RTS/CTS wired (refused otherwise).
- Detection, its recorded baud and the "a detection that found nothing keeps the earlier record" rule are the USB
  ones.
- Framing: a byte transport like USB: HDLC-decoded frames for frame consumers (`otbr`, `ziggurat`), raw bytes for
  rcp-proxy's raw framing.
- Modes follow the mode rules (`otbr` and `ziggurat` on one channel each, `rcp-proxy` on any number). The USB rule "at
  most one USB channel in a mode" does not apply to wired radios. Moving Thread onto a wired radio uses the existing
  move (`RADIO_MUX_MOVE`, its RCP probe and refusals).
- USB/IP never refuses or affects a wired radio.

### 5.4 Reset

- With a reset pin: a reset drives the pin low for a pulse, then releases it, and the RESET event goes to the consumer
  when the radio answers or after a deadline, as on the built-in radio. The pin is driven open-drain (released = high
  impedance, the module's own pull-up holds it high) *(my call: safe with a module that has its own reset button)*.
  Active low only.
- Without one: a reset closes and reopens the UART and flushes the ring, as a USB dongle's reset.
- In both cases the USB rule applies: the third reset in a row with nothing received in between is not carried out;
  the channel goes to fault with `RADIO_MUX_USB_DEAD_REASON` (or a wired-radio wording of it) until rewired, its mode
  set again, or the board restarts.

### 5.5 Pins

- **The board's header table:** a fixed hardware fact per board (a header constant selected by `OTBR_BOARD_ID`, per
  the styleguide): every GPIO that reaches a header on that board, its header label as printed on the board or in
  Waveshare's pinout (e.g. "P1-12"), and either "usable" or the reason it is not ("Ethernet", "built-in radio",
  "console", "maintenance jumper", "boot strap", "1.8 V", "on-board part"). Read from each board's schematic; the
  source and date are noted next to the table, as `board.h` does. Schematics: the WIFI6-POE-ETH's is in
  `docs/hardware/` of the main checkout (untracked); the user approved downloading the other four boards' from
  Waveshare's docs (2026-12-08).
- **A board whose header has not been checked against its schematic ships with no usable pins** *(my call)*: its
  table lists nothing usable, the API refuses every definition with `pin_unavailable` ("this board's header is not
  mapped yet"), and the UI's Add button is disabled with that reason. A wrong table is the first anti-goal; an empty
  one only delays the feature on that board.
- **A definition is accepted** when every pin is usable in this board's table, no pin is given twice within the
  definition, none is used by the other wired radio, and RTS and CTS are given together. Refusals name the role and
  the pin.
- The check is one pure function (a `radio_mux_core.h`-style decision: table, definition, the other definition →
  verdict), shared by the API, the boot-time load and the host tests.
- **Served to the UI** by a new `GET /device/pins` (below), so the dropdowns list header pins by label and GPIO, with
  the reason for the ones that are not free.

### 5.6 Storage

The wiring survives reboots and firmware updates, in the `radio_mux` NVS namespace, **outside the existing channel
index** *(my call)*: a separate index key lists the wired radios, and each has its own key holding its definition and
its channel settings. The `chans` index and the v1 channel blob stay exactly as they are.

Why: an older build loads every id in `chans` as a USB channel (`mux_load_chans` passes `RADIO_MUX_KIND_USB`), and
drops ids whose blob it cannot read from the index on its next write. Kept apart, an older build after a downgrade
simply never sees the wired radios, and they are all still there after upgrading again. What a downgrade cannot keep:
a mode held by a wired radio does not run on the older build (Thread moved onto a wired radio is off there until set on
another radio). `docs/radios.md` says so: set wired radios off before going back to an older release.

### 5.7 API

All under the existing `/device/channels` resource, plus one read-only endpoint. Errors follow the existing
`{"error": "<code>", "detail": ...}` shape and codes where one fits *(my call for the new codes)*.

- `GET /device/channels`: wired radios appear with `"kind": "uart"`, `"usb": null` and a `"uart"` object:
  `{"port": 2, "pins": {"tx": 23, "rx": 24, "rts": null, "cts": null, "reset": 32}}` (GPIO numbers in this section are
  examples, not checked against a board). Top level gains
  `"uart_max": 2`. Everything else as for a USB channel.
- `POST /device/channels`: add one. Body: `kind` (`"uart"`, required), `label`, `pins` (as above), optionally `baud`,
  `flow_control`. Replies 201 with the channel. Errors: 400 `bad_value` (`detail` names the field, e.g. `pins.rx`),
  `length_required`; 409 `pin_unavailable` (`detail`: the pin and why), `pin_taken` (the pin and which radio holds it),
  `no_free_port` (both wired radios exist), `no_free_channel` (all 8 channel slots used); 413 over 512 bytes; 500
  `failed`; 503 `not_started`, `mux_busy`.
- `PUT /device/channels/{id}`: as today, plus `label` and `pins` on a wired radio. `pins` while the stored mode is not
  `off` is 409 `in_use`; `pins` or `label` on another kind is 400 `bad_value`.
- `DELETE /device/channels/{id}`: on a wired radio, deletes it (204) while its stored mode is `off`, else 409 `in_use`.
  Unchanged for other kinds.
- `GET /device/pins` (new): this board's header table:
  `{"board": "<OTBR_BOARD_ID>", "pins": [{"gpio": 23, "header": "P1-7", "usable": true, "reason": null, "used_by": "uart-1"}, ...]}`
  where `used_by` is the wired radio's id holding it. Static apart from `used_by` and the jumper pins (§5.12); the UI
  reads it when the Add or Configure dialog opens, not on the Radios poll.
- The maintenance jumper setting (§5.12): `PUT /device/radio/jumper`, `jumper.enabled` and
  `jumper.restart_required` in `GET /device/status`, `uart.locked` on a wired radio in `GET /device/channels`.
- `docs/api.md` documents all of it.

### 5.8 Web UI (new SPA only)

In the Radios page of `p4/web/` (stacked on the redesign branch, after PR #74), as in the agreed mockup
(`2026-12-08-wired-uart-radios-mockup.html` next to this spec; option A, dropdowns, was chosen; its pin numbers are
made up):

- An "Add a wired radio" button in the page header (disabled with a hint when `uart_max` radios exist).
- The Add dialog: Name; Wiring with "Board TX → radio RX" and "Board RX ← radio TX" dropdowns; Optional with "Reset
  (active low)" and "RTS / CTS"; each dropdown lists header pins as "Pin <label> · GPIO <n>", the ones not free greyed
  with their reason. A note on powering the module from the header's 3V3 and GND, and that the board checks the
  firmware after adding. Server refusals show on the dialog's message line.
- A wired radio's row shows its pins under its id ("uart-1 · pins 11 TX, 12 RX, 18 reset").
- Its Configure dialog gains a Wiring panel (the same dropdowns; editable only while the mode is Off, else a note
  saying why) and "Delete this radio" (only while the mode is Off, with a confirm).
- The old pages get nothing new; they must still list a wired radio without breaking (they treat it like the built-in
  radio) until the redesign replaces them.
- The maintenance jumper switch (§5.12) *(my call: in the built-in radio's Configure dialog, where the jumper's other
  actions, recovery and the radio log, belong)*: on/off, the "applies after a restart" note, and before turning it on
  the list of wired radios it will switch off. A locked wired radio's row says why and offers only Rewire, Rename and
  Delete.

### 5.9 Docs

- `docs/radios.md`: wired radios (what fits, modes, limits, reset and flow control, what "nothing answering" looks
  like).
- A wiring guide per board (a new page or a section of `radios.md`, the builder's call): the header drawing with the
  usable pins, TX↔RX crossing, 3V3/GND, the power warning, and the firmware settings the common modules need (baud,
  flow control) as far as known.
- `docs/api.md` (§5.7).

### 5.10 Delivery

Two PRs *(my call)*:

1. Firmware, API, docs, host and target tests: against master, independent of the redesign. Usable by `curl` and
   Home Assistant-side tooling at once.
2. The UI (§5.8): stacked on the redesign branch, reaching users when the redesign merges.

### 5.11 Verification

- Host tests (`radio_mux/test_host/`, and `test_host_c5/` where the built-in radio's pins differ): the pin check, id
  and port allocation, the blob or key read-back (including a v1 blob), the reset decisions, the attach paths of a
  UART channel, the API's parsing of the new bodies.
- Target tests (`p4/pytest/`): add, rewire, delete and the refusals over HTTP; a wired radio surviving a reboot; the
  jumper setting (§5.12): off frees the pins after a restart, on switches off and locks a wired radio on them after a
  restart, a rewire unlocks it.
- One batched on-board pass after review and fixes (per the usual hardware budget), with a real module wired to the
  header: detection, `otbr` moved onto it and back, `rcp-proxy` with a remote client, reset with and without a reset
  pin, 2 wired radios plus a USB dongle under USB/IP at once, heap and socket headroom, and the old pages listing it.
- Test modules: the user names what is on hand when the plan is written. Fallback *(my call)*: Espressif's `ot_rcp`
  example (UART by default) built for a spare ESP32-C6 or ESP32-H2 dev board, once with its EN pin wired as reset and
  once without; an EZSP or ZNP module only if one is on hand (rcp-proxy is checked with the spinel module otherwise).

### 5.12 Maintenance jumper setting (added 2026-12-08)

The user's rule: the jumper pins are refused only when the maintenance jumper is enabled in settings, and turning the
jumper on switches off and locks a wired radio that uses one of its pins.

- **The setting:** `enabled`, stored on the board, **on by default** *(my call: first install "way B" and boards that
  already have the jumper fitted keep the radio log, ROM recovery and automatic recovery after the update)*. Owned by
  `rcp_sync`, which owns the jumper.
- **Applies at the next restart** *(my call)*: the running state is read once at boot. Off: `rcp_sync` never starts
  the UART1 receiver and never touches GPIO 4, 5 or 22; the board treats the jumper as absent (no detection, no radio
  log, no ROM recovery, no automatic recovery). The built-in radio's path changes only by that "do not start" gate,
  with no live stop of the log task or the flasher hand-over.
- **Pins:** GPIO 4, 5 and 22 are refused for a new wired radio or a rewire while the jumper is on now *or* will be on
  after the restart, with the reason "maintenance jumper". Otherwise they are usable like any header pin.
- **Turning it on while a wired radio uses a jumper pin:** accepted. The reply lists those radios (`disables`); they
  keep running until the restart. At the restart (and at every boot with the jumper on) such a radio is **switched
  off** (its stored mode becomes `off`, so Thread or Zigbee on it does not start; nothing moves them elsewhere) and
  **locked**: listed in fault with a reason naming the pin and the jumper, its UART never opened, `uart.locked` true.
  While locked, a mode other than `off` is refused with 409 `pin_unavailable` (the lock's reason); a rename, a delete
  and a rewire are allowed. A rewire onto pins clear of the jumper's unlocks it (plugged in, mode still `off`);
  turning the jumper off unlocks it at the restart (mode still `off`) *(my call: the user turns it back on; nothing
  is switched on by surprise)*.
- **API:** `PUT /device/radio/jumper` body `{"enabled": bool}` (required, no other keys) replies
  `{"enabled": bool, "restart_required": bool, "disables": ["uart-1", ...]}` (`restart_required` true when the stored
  value differs from the running one; `disables` empty when turning it off). Errors as `PUT /device/console`: 400
  `invalid_request`, `length_required`, 413 over 512 bytes, 500 `storage_failed`. `GET /device/status` `jumper` gains
  `enabled` (stored) and `restart_required`. With the jumper off, `POST /device/radio/recover` and
  `GET /device/radio/log` answer 412 `no_jumper` with the detail "the maintenance jumper is off in settings".
- **Wires left fitted with the setting off:** a wired radio on GPIO 4 then drives against the C6's TX, and one on 22
  can hold the C6's BOOT low at its next reset (the built-in radio stays in download mode until the board restarts).
  The board cannot see the wires while it does not listen. The docs say to remove the wires before turning the
  setting off *(my call: a docs warning, no boot-time check, which would mean more change in `rcp_sync`)*.
- **Old pages:** nothing new. **New UI:** §5.8.

## 6. Left to the builder

- The header tables' contents for all five boards (from the schematics), and the header label format per board.
- The NVS key names and the wired radio record's layout (§5.6), versioned and guarded like the channel blob.
- The UART driver details: RX buffer sizes, event queue or ISR-to-ring, RX task priority (on `NET_CORE`, near the
  C6 task's), the reset pulse length and answer deadline.
- Where the frame pool of a wired radio lives (internal or PSRAM) and when it is allocated (at add or at boot, freed
  at delete), given the internal-RAM headroom measured on the board.
- Raising `RCP_PROXY_SOCKETS` and any lwIP socket limit so that every channel can be in rcp-proxy at once, or a stated
  lower limit with its refusal, checked against the socket budget.
- The wording of new reasons and errors, within the existing style.
