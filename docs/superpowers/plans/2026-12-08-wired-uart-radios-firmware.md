# Wired UART Radios (firmware, API, docs) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Radio modules wired to the P4's header (UART) become radio channels of kind `uart`, managed through `/device/channels` and `/device/pins`, with the same modes as a USB dongle.

**Architecture:** A third channel kind in `radio_mux` (spec §4, approach 1): a new `uart_transport.c` beside `usb_transport.c`, two UART ports in the mux (UART2, UART3), wired radios stored outside the existing channel index. A new pure component `board_header` holds each board's header pin table; a pure check in `radio_mux` core decides which pins a wired radio may use. `device_api` adds `POST /device/channels`, `GET /device/pins` and the `uart` fields.

**Tech Stack:** ESP-IDF (C, the repo's pinned version), FreeRTOS, ESP-IDF UART driver, NVS, Unity host tests on the `linux` target, `pytest-embedded` target tests, MkDocs.

**Spec:** `docs/superpowers/specs/2026-12-08-wired-uart-radios-design.md` (mockup next to it). This is plan 1 of 2: plan 2 (the Radios page UI in the new SPA, spec §5.8) is written once the web UI redesign branch (PR #74) is its base.

## Global Constraints

- Styleguide: `STYLEGUIDE.md` (astyle via `make lint`; component prefixes; `esp_err_t` + `ESP_RETURN_ON_ERROR`; one `TAG` per file; fixed hardware facts as header constants or tables, not Kconfig; host tests in `<component>/test_host/` named `TEST_CASE("<scenario>: <effect>", "[<component>]")`; target tests in `p4/pytest/test_<feature>.py`).
- At most `RADIO_MUX_UART_MAX` = 2 wired radios; `uart-1` uses `UART_NUM_2`, `uart-2` uses `UART_NUM_3`; the lowest free index is taken.
- Kind wire name `"uart"`; ids `"uart-1"`, `"uart-2"`.
- Pins are P4 GPIO numbers 0..54; roles `tx`, `rx` (required), `rts` + `cts` (together or neither), `reset` (optional).
- Refused pins: not on this board's header; Ethernet; built-in radio lines (14–19, 6, 54); console UART0; maintenance jumper (4, 5, 22) while its setting is on (addendum, spec §5.12); P4 strapping pins; USB PHY pins; 1.8 V banks; on-board parts; a pin the other wired radio uses; any pin on a board whose header is not mapped.
- Reset pin: active low, open-drain (released = high impedance).
- Rewire (`pins`) and delete only while the stored mode is `off`; label, line, mode and rcp-proxy changes any time.
- Flow control on requires RTS and CTS wired.
- Default baud 460800, accepted bauds as `radio_mux_baud_ok`.
- Wired radios never in the `chans` NVS index; their own index key; v1 channel blobs untouched.
- Channel order everywhere (slots, snapshot, API): built-in, wired radios, USB channels.
- Wired radios count toward `RADIO_MUX_CHANNELS_MAX` (8).
- UART RX tasks and interrupts on `NET_CORE`.
- New API error codes: 409 `pin_unavailable`, `pin_taken`, `in_use`, `no_free_port`, `no_free_channel`; request bodies at most 512 bytes (413).
- No on-board runs inside tasks: target tests are written in their task and run in Task 9's batched pass.
- Command output: every command runs as `<command> 2>&1 | tee <scratch>/<name>.log`, `<scratch>` being the session's scratchpad directory (user rule).

## Review Focus

1. **Nothing wired, or TX/RX swapped:** a wired radio whose RX floats or carries noise must sit idle with "no firmware found", not loop resets or flood the log, and its reason must hint at the TX→RX crossing. Pinned in Task 7 (`test_unwired_radio_stays_idle`).
2. **Two adds at once:** two parallel `POST /device/channels` must get `uart-1` and `uart-2`, never the same id or UART. Pinned in Task 7 (`test_parallel_adds_get_distinct_ids`).
3. **Delete or rewire while Thread is being moved onto the radio:** a leased wired radio refuses both with `busy`, like every other change. Pinned in Task 5 (rule in `handle_forget` and `handle_set`) and Task 7 (`test_forget_refused_while_leased`, best effort with a slow probe).
4. **A firmware update that makes a stored pin unusable:** the radio loads in fault with a reason naming the pin, is never opened, and can still be rewired or deleted. Pinned in Task 3 (pins check scenario "pin no longer usable") and Task 5 (load path).
5. **Downgrade to a build without wired radios:** the `chans` index must never hold a `uart-*` id. Pinned in Task 3 (`radio_mux_nvs_index_of`) and Task 5 (every index write goes through it).

## BDD skeleton

The contract. Each task's tests come from its part of this tree, one `TEST_CASE` (host) or test function (target) per effect, named after its scenario and effect.

```
board_header
    board_header_for
        Known board id
            - returns that board's table (board_id, mapped, source, pins)
        Unknown board id or NULL
            - returns NULL
    board_header_find
        GPIO on the header
            - returns its entry (gpio, label, use)
        GPIO not on the header
            - returns NULL
    board_header_use_reason
        USABLE
            - returns NULL
        Any other use
            - returns its fixed text ("Ethernet", "built-in radio", "console", "maintenance jumper", "boot strap", "USB", "1.8 V", "on-board part")
    every board table (invariants)
        Any table
            - lists no GPIO twice and no header label twice
            - marks every GPIO board.h names (Ethernet, RCP SPI/SDIO, UPDATE, RESET, jumper) as not usable
        Unmapped table
            - has mapped false and no usable pin

radio_mux core
    radio_mux_uart_id / radio_mux_uart_index
        Index 0 or 1
            - gives "uart-1" or "uart-2"
        "uart-1" or "uart-2"
            - gives 0 or 1
        Any other id ("uart-0", "uart-3", "uart-", a USB id, the built-in id, NULL)
            - gives -1
    radio_mux_uart_free_index
        Some index free
            - returns the lowest free one
        Both used
            - returns RADIO_MUX_UART_MAX
    radio_mux_uart_pins_check
        TX and RX on usable pins, nothing else
            - returns OK
        All five roles on usable, distinct pins
            - returns OK
        TX or RX not given
            - returns MISSING with that role
        RTS without CTS, or CTS without RTS
            - returns HALF_FLOW with the given one's role
        One GPIO in two roles
            - returns TWICE with the later role
        A GPIO not on the header
            - returns UNAVAILABLE with its role
        A GPIO the board uses (any non-usable use)
            - returns UNAVAILABLE with its role
        Pin no longer usable (stored pins checked against a changed table)
            - returns UNAVAILABLE with its role
        Unmapped board
            - returns UNAVAILABLE for TX
        A GPIO the other wired radio uses
            - returns TAKEN with its role
        No other wired radio (NULL)
            - applies the header rules only
    radio_mux_uart_pins_reason
        Each check result
            - writes its fixed text naming the role and GPIO ("pins.rx: GPIO 20 is used by uart-2", "this board's header is not mapped yet", ...)
    radio_mux_uart_flow_ok
        Flow on with RTS and CTS wired, or flow off
            - true
        Flow on without RTS/CTS
            - false
    radio_mux_nvs_index_of
        Kind UART
            - returns the wired index key, never "chans"
        Kind BUILTIN or USB
            - returns "chans"
    radio_mux_usb_external_refuses
        Kind UART, mode change, USB/IP on
            - does not refuse
    radio_mux_singleton_dedupe (existing)
        Built-in and a wired radio both stored otbr (interrupted move)
            - the built-in keeps otbr; the wired radio is stored off

radio_mux (owner task; target tests)
    radio_mux_uart_add
        Valid label and pins
            - creates uart-N on the lowest free index, stored in mode off
            - opens UART 2 + index at the stored baud and runs firmware detection
            - returns APPLY with the id
        Pins refused
            - returns PIN_UNAVAILABLE or PIN_TAKEN with the reason; nothing stored
        Both indexes used
            - returns NO_FREE_PORT
        No channel slot free and no USB channel evictable
            - returns NO_FREE_CHANNEL
        Empty or too long label, bad baud, flow on without RTS/CTS
            - returns BAD_VALUE
    radio_mux_set (wired radio)
        pins while stored mode is off
            - closes the UART, releases the old pins, opens on the new pins, detection runs, stored
        pins while stored mode is not off
            - returns IN_USE; nothing changes
        Any change while leased
            - returns BUSY
        label
            - stored and shown
        otbr on an undetected wired radio
            - returns UNDETECTED
        rcp-proxy
            - attaches raw bytes
        Any mode change while USB/IP owns the USB port
            - applies (never USB_EXTERNAL)
    radio_mux_forget (wired radio)
        Stored mode off, not leased
            - closes the UART, releases its pins, erases its record and index entry; ESP_OK
        Stored mode not off, or leased
            - ESP_ERR_INVALID_STATE
    radio_mux_reset (wired radio)
        Reset pin wired
            - drives it low for the pulse, releases it, posts RESET when the radio answers or at the deadline
        No reset pin
            - closes and reopens the UART, posts RESET
        Third reset in a row with nothing received
            - not carried out; channel in fault with the dead-radio reason; consumer gets GONE
    radio_mux_start
        Stored wired radios
            - listed right after the built-in, opened, detected
        Stored pins this build refuses
            - listed in fault naming the pin; never opened
    radio_mux_get_snapshot
        A wired radio
            - kind UART, uart.index, uart.pins, caps.hw_reset = reset wired, caps.flow_control = RTS/CTS wired, caps.firmware_update false

device_api
    device_api_channels_json
        A wired radio
            - "kind":"uart", "usb":null, "uart":{"port":<2|3>,"pins":{"tx":..,"rx":..,"rts":..|null,"cts":..|null,"reset":..|null}}
        A built-in or USB channel
            - "uart": null
        Any snapshot
            - top-level "uart_max": 2
    device_api_channel_post_parse
        Valid body
            - fills label, pins, and baud/flow when given
        kind missing or not "uart"
            - bad field "kind"
        label missing, empty, or longer than RADIO_MUX_LABEL_MAX - 1
            - bad field "label"
        pins missing or not an object
            - bad field "pins"
        A pin not an integer 0..54 or null
            - bad field "pins.<role>"
        Bad baud or flow_control
            - bad field "baud" / "flow_control"
        Unknown keys
            - ignored
    device_api_channel_put_parse (extended)
        label or pins given
            - has_label / has_pins set with the values; same field rules as POST
    device_api_channel_refusal (extended)
        PIN_UNAVAILABLE, PIN_TAKEN, IN_USE, NO_FREE_PORT, NO_FREE_CHANNEL
            - 409 with codes pin_unavailable, pin_taken, in_use, no_free_port, no_free_channel
    device_api_pins_json
        Mapped board
            - "board", "mapped": true, every header GPIO with "gpio", "header", "usable", "reason", "used_by"
        A pin a wired radio uses
            - "used_by": its id
        Unmapped board or unknown board
            - "mapped": false, "pins": []
    HTTP (target)
        POST /device/channels
            - 201 with the channel; 400/409/413/503 as the spec lists
        GET /device/pins
            - 200 with this board's table
        DELETE /device/channels/uart-N
            - 204 when off; 409 in_use otherwise
```

---

### Task 1: `board_header` component and the WIFI6-POE-ETH table

**Files:**
- Create: `p4/components/board_header/CMakeLists.txt`, `include/board_header.h`, `board_header.c`, `boards.c` (the tables)
- Create: `p4/components/board_header/test_host/` (`CMakeLists.txt`, `main/CMakeLists.txt`, `main/test_board_header.c`), modelled on `p4/components/board_desc/test_host/`
- Modify: `STYLEGUIDE.md` (add `board_header_` to the prefix list)

**Interfaces:**
- Produces (pure, no ESP-IDF calls beyond `esp_err.h`-free C):
  - `typedef enum { BOARD_HEADER_USABLE, BOARD_HEADER_ETHERNET, BOARD_HEADER_BUILTIN_RADIO, BOARD_HEADER_CONSOLE, BOARD_HEADER_JUMPER, BOARD_HEADER_STRAP, BOARD_HEADER_USB, BOARD_HEADER_LOW_VOLTAGE, BOARD_HEADER_ONBOARD_PART } board_header_use_t;`
  - `typedef struct { uint8_t gpio; const char *label; board_header_use_t use; } board_header_pin_t;`
  - `typedef struct { const char *board_id; bool mapped; const char *source; const board_header_pin_t *pins; size_t n; } board_header_t;`
  - `const board_header_t *board_header_for(const char *board_id);`
  - `const board_header_pin_t *board_header_find(const board_header_t *h, int gpio);`
  - `const char *board_header_use_reason(board_header_use_t use);`

- [ ] **Step 0: Commit the spec, mockup and this plan** (`docs: wired UART radios spec, mockup and firmware plan`).
- [ ] **Step 1: Write the failing host tests** for `board_header` from the skeleton (lookup, find, reasons, invariants over every table `board_header_for` knows). The invariant test includes `p4/main/board.h` by path and checks every `P4_PIN_*` GPIO it defines is not usable.
- [ ] **Step 2: Run** `make test-host 2>&1 | tee <scratch>/host-board-header.log`; expected: the `board_header` project fails to build (no component yet).
- [ ] **Step 3: Implement** the component. CMake: on every target the same sources (pure), no `REQUIRES`. Tables in `boards.c`: one per board in `p4/targets/targets.json`; WIFI6-POE-ETH mapped from the 2026-11-10 header map (branch `docs/header-io-design`, `docs/superpowers/specs/2026-11-10-header-io-design.md` §6), re-checked against `docs/hardware/ESP32-P4-WIFI6-POE-ETH-Schematic.pdf` in the main checkout and the P4 datasheet (strapping pins, 1.8 V banks), with the spec's stricter rules: GPIO 36 (strap) and 53 (amplifier) are not usable, 7/8 are on-board part (codec I2C), 24–27 USB. Source and date in a comment above the table. The other four boards: `mapped = false`, no pins (Task 2 fills them).
- [ ] **Step 4: Run** `make test-host 2>&1 | tee <scratch>/host-board-header.log`; expected: all `[board_header]` cases pass, other projects unchanged.
- [ ] **Step 5: Commit** (`feat(board_header): header pin tables, WIFI6-POE-ETH mapped`).

### Task 2: Header tables for the other four boards

**Files:**
- Modify: `p4/components/board_header/boards.c`
- Test: `p4/components/board_header/test_host/main/test_board_header.c` (invariants already cover them)

**Interfaces:**
- Consumes: Task 1's types.
- Produces: mapped tables for WIFI6-DEV-KIT, Module-DEV-KIT, NANO, NANO-WIFI6-DB (or an explicit `mapped = false` with a comment saying why).

- [ ] **Step 1: Download the four schematics** (approved by the user 2026-12-08) from Waveshare's docs pages for each board into a new, empty directory under the main checkout's untracked `docs/hardware/`; note each URL and date.
- [ ] **Step 2: Fill each table** from its schematic and Waveshare's header pinout: every GPIO that reaches a header, its label as printed (the format per board is the builder's, spec §6), its use. The kits' 40-pin header carries P4 GPIO 6 and 54 (built-in radio), and the NANO/NANO-DB's P2-12/P2-13 too (spec 2026-11-15 more boards); check each board's own on-board parts (codec, amplifier, LEDs, buttons). A board whose schematic cannot be read with confidence stays `mapped = false` with the reason in a comment.
- [ ] **Step 3: Add one host test per newly mapped board** naming two GPIOs it must refuse (a board.h pin on its header, and one on-board part if it has one) and one it must allow, read from that board's schematic.
- [ ] **Step 4: Run** `make test-host 2>&1 | tee <scratch>/host-board-header.log`; expected: pass.
- [ ] **Step 5: Commit** (`feat(board_header): DEV-KIT, Module-DEV-KIT, NANO and NANO-DB header tables`).

### Task 3: `radio_mux` core: the `uart` kind and the pins check

**Files:**
- Modify: `p4/components/radio_mux/include/radio_mux_core.h`, `p4/components/radio_mux/core.c`, `p4/components/radio_mux/orch_core.c` only if the dedupe needs a kind-aware change (it should not: slot order decides)
- Modify: `p4/components/radio_mux/CMakeLists.txt` (`REQUIRES board_header` in both branches)
- Create: `p4/components/radio_mux/test_host/main/test_uart.c`; Modify: `test_host/main/CMakeLists.txt` and `test_host_c5/main/CMakeLists.txt` (it lists `test_host/main` sources by path); add the dedupe scenario to `test_registry.c`; the USB/IP scenario to `test_usb_slots.c`

**Interfaces:**
- Consumes: Task 1's `board_header_t`, `board_header_find`, `board_header_use_reason`.
- Produces (in `radio_mux_core.h`):
  - `RADIO_MUX_KIND_UART` appended to `radio_mux_kind_t`
  - `#define RADIO_MUX_UART_MAX 2`, `#define RADIO_MUX_UART_FIRST_NUM 2` (UART number of index 0)
  - `typedef enum { RADIO_MUX_UART_ROLE_TX, RADIO_MUX_UART_ROLE_RX, RADIO_MUX_UART_ROLE_RTS, RADIO_MUX_UART_ROLE_CTS, RADIO_MUX_UART_ROLE_RESET, RADIO_MUX_UART_ROLES } radio_mux_uart_role_t;`
  - `typedef struct { int8_t pin[RADIO_MUX_UART_ROLES]; } radio_mux_uart_pins_t;` (-1 = not wired)
  - `typedef enum { RADIO_MUX_UART_PINS_OK, RADIO_MUX_UART_PINS_MISSING, RADIO_MUX_UART_PINS_HALF_FLOW, RADIO_MUX_UART_PINS_TWICE, RADIO_MUX_UART_PINS_UNAVAILABLE, RADIO_MUX_UART_PINS_TAKEN } radio_mux_uart_pins_check_t;`
  - `const char *radio_mux_uart_role_name(radio_mux_uart_role_t r);` ("tx", "rx", "rts", "cts", "reset")
  - `void radio_mux_uart_id(size_t index, char out[RADIO_MUX_ID_MAX]);`
  - `int radio_mux_uart_index(const char *id);`
  - `size_t radio_mux_uart_free_index(const bool used[RADIO_MUX_UART_MAX]);`
  - `radio_mux_uart_pins_check_t radio_mux_uart_pins_check(const board_header_t *hdr, const radio_mux_uart_pins_t *want, const radio_mux_uart_pins_t *other, radio_mux_uart_role_t *bad_role);` (`hdr` NULL counts as unmapped; `other` may be NULL)
  - `void radio_mux_uart_pins_reason(radio_mux_uart_pins_check_t c, radio_mux_uart_role_t role, const radio_mux_uart_pins_t *want, const board_header_t *hdr, const char *other_id, char *out, size_t cap);`
  - `bool radio_mux_uart_flow_ok(bool flow, const radio_mux_uart_pins_t *pins);`
  - `#define RADIO_MUX_NVS_INDEX_CHANS "chans"`, `#define RADIO_MUX_NVS_INDEX_WIRED "wired"`; `const char *radio_mux_nvs_index_of(radio_mux_kind_t kind);`
  - New verdicts appended after `RADIO_MUX_REFUSE_UNDETECTED`: `RADIO_MUX_REFUSE_PIN_UNAVAILABLE`, `RADIO_MUX_REFUSE_PIN_TAKEN`, `RADIO_MUX_REFUSE_IN_USE`, `RADIO_MUX_REFUSE_NO_FREE_PORT`, `RADIO_MUX_REFUSE_NO_FREE_CHANNEL`
  - `#define RADIO_MUX_UART_NO_ANSWER_REASON` — the detection-found-nothing reason for a wired radio, naming the TX→RX crossing and the baud (exact text the builder's, one sentence)

- [ ] **Step 1: Write the failing host tests** from the skeleton's `radio_mux core` branch, with a fixture `board_header_t` of a few pins of each use (tests never depend on a real board's table). Reason texts are asserted exactly as listed in the skeleton for TAKEN and the unmapped case, by substring (role and GPIO) for the others.
- [ ] **Step 2: Run** `make test-host 2>&1 | tee <scratch>/host-mux-core.log`; expected: `radio_mux` host projects fail to build (missing symbols).
- [ ] **Step 3: Implement** the declarations above in `core.c`. `radio_mux_usb_external_refuses` returns false for kind UART.
- [ ] **Step 4: Run** `make test-host 2>&1 | tee <scratch>/host-mux-core.log`; expected: pass in `test_host` and `test_host_c5`.
- [ ] **Step 5: Commit** (`feat(radio_mux): uart channel kind, wired radio ids and pins check`).

### Task 4: `uart_transport.c`

**Files:**
- Create: `p4/components/radio_mux/uart_transport.c`
- Modify: `p4/components/radio_mux/radio_mux_priv.h` (port fields, transport declarations), `p4/components/radio_mux/CMakeLists.txt` (source, `PRIV_REQUIRES esp_driver_uart`)

**Interfaces:**
- Consumes: Task 3's `radio_mux_uart_pins_t`; the mux's receive entry `mux_rx_bytes(mux_port_t *p, const uint8_t *data, size_t len)`; `board_cores.h` (`NET_CORE`).
- Produces (in `radio_mux_priv.h`):
  - `mux_port_t` gains `int8_t uart_index` (-1 for other kinds), `radio_mux_uart_pins_t uart_pins`, `TaskHandle_t uart_rx_task`, `bool uart_open`
  - `esp_err_t uart_transport_open(mux_port_t *p, const radio_mux_uart_pins_t *pins, uint32_t baud, bool flow, char *err, size_t cap);` (installs the driver on `RADIO_MUX_UART_FIRST_NUM + p->uart_index`, routes the pins, configures the reset pin open-drain released, allocates the port's pool/ring/TX buffers on first open as `usb_transport_open` does, starts the RX task on `NET_CORE`)
  - `esp_err_t uart_transport_line(mux_port_t *p, uint32_t baud, bool flow, char *err, size_t cap);`
  - `void uart_transport_close(mux_port_t *p);` (stops the RX task, deletes the driver, returns every pin to its reset state)
  - `bool uart_transport_is_open(const mux_port_t *p);`
  - `esp_err_t uart_transport_write(mux_port_t *p, const uint8_t *data, size_t n);` (bounded by `radio_mux_tx_timeout_ms`)
  - `esp_err_t uart_transport_reset_pulse(mux_port_t *p);` (ESP_ERR_NOT_SUPPORTED without a reset pin)
  - `void uart_transport_free(mux_port_t *p);` (frees the port's buffers after a delete)

- [ ] **Step 1: Implement** the transport. RX buffer sizes, the RX loop's read timeout, task priority (near the C6 task's), the reset pulse length and the answer deadline are the builder's (spec §6); state each choice and why in the file's top comment, as `radio_transport.c` does.
- [ ] **Step 2: Build** `make build 2>&1 | tee <scratch>/build-uart-transport.log`; expected: success, no new warnings (`-Werror` as configured).
- [ ] **Step 3: Run** `make test-host 2>&1 | tee <scratch>/host-after-transport.log`; expected: unchanged pass (the linux build does not compile the transport).
- [ ] **Step 4: Commit** (`feat(radio_mux): UART transport for wired radios`).

### Task 5: Wired radios in the mux: add, change, delete, store, load

**Files:**
- Modify: `p4/components/radio_mux/include/radio_mux.h`, `mux.c`, `mux_api.c`, `mux_nvs.c`, `mux_deliver.c` (only where it branches on kind), `radio_mux_priv.h`
- Modify: `p4/components/rcp_proxy/include/rcp_proxy.h` (`RCP_PROXY_SOCKETS`), `p4/components/routing/task.c` (`SOCKETS_NEEDED`), `p4/sdkconfig.defaults` (`CONFIG_LWIP_MAX_SOCKETS` 27 → 33)
- Modify: `p4/main/app_main.c` only if the eventfd sum needs it (it uses `RADIO_MUX_EVENTFD_COUNT`)

**Interfaces:**
- Consumes: Tasks 3 and 4; `board_header_for(OTBR_BOARD_ID)`.
- Produces (in `radio_mux.h`):
  - `RADIO_MUX_EVENTFD_COUNT` becomes `(2 + RADIO_MUX_UART_MAX)`
  - `radio_mux_set_req_t` gains `bool has_label; char label[RADIO_MUX_LABEL_MAX]; bool has_pins; radio_mux_uart_pins_t pins;`
  - `radio_mux_chan_info_t` gains `struct { int8_t index; radio_mux_uart_pins_t pins; } uart; // kind UART only`
  - `radio_mux_verdict_t radio_mux_uart_add(const char *label, const radio_mux_uart_pins_t *pins, const radio_mux_set_req_t *line, char *id_out, size_t id_cap, char *reason, size_t reason_cap);` (`line`: only `has_baud`/`has_flow` read; may be NULL)
  - `radio_mux_set` and `radio_mux_forget` documented for wired radios as in the skeleton (forget: `ESP_ERR_INVALID_STATE` when the stored mode is not off or the radio is leased)
  - Snapshot comment: "c6 first, then wired radios, then USB channels in the order first seen"

- [ ] **Step 1: Ports and dispatch.** `mux_t` gains `mux_port_t uart[RADIO_MUX_UART_MAX]`, initialised in `radio_mux_start` with `port_init(..., RADIO_MUX_KIND_UART)` and `uart_index` set. `open_dev`, `line_dev`, `write_dev`, `close_device` and the reset path (`usb_reset` today) dispatch on `p->kind`: UART resets pulse the reset pin when wired, else close and reopen, both counted by the existing dead-reset rule with `RADIO_MUX_UART_NO_ANSWER_REASON`-style wording for the fault. The owner loop runs `detect_step` for UART ports in `PROBING` like USB ones. Presence: a stored wired radio is always present and supported. Every other branch on the kind in `mux.c`, `mux_api.c` and `mux_deliver.c` (about 54 today, `grep -n "KIND_USB\|KIND_BUILTIN\|usb_transport_"`) gets an explicit UART decision: a wired radio behaves as a USB channel (byte transport, HDLC or raw, lease for a Thread move, consumer attach) except for presence, the USB open slots and standby, eviction, the one-USB-mode rule, the USB/IP refusal and the reset.
- [ ] **Step 2: Add, change, delete.** New owner message `MUX_MSG_UART_ADD` (call carries label, pins, line). Its handler: free index (`radio_mux_uart_free_index`), a channel slot (`evict_slot` rules: an unplugged USB channel in mode off may be evicted; none → `NO_FREE_CHANNEL`), `radio_mux_uart_pins_check` against this board's table and the other wired radio, `radio_mux_uart_flow_ok`, label 1..47 characters; then store, list, `feed(p, RADIO_MUX_AEV_PLUG)`. `handle_set` on a wired radio: `has_pins` only while stored mode is off and not leased (else `IN_USE`/`BUSY`), checked like an add, applied as UNPLUG → store → PLUG; `has_label` stored; the merged line must pass `radio_mux_uart_flow_ok`. `has_label` or `has_pins` on another kind → `BAD_VALUE`. `handle_forget` on a wired radio: stored mode off and not leased, then UNPLUG, `uart_transport_close`, `uart_transport_free`, erase.
- [ ] **Step 3: Storage and load.** In `mux_nvs.c`: a `wired_blob_t` (version 1, `_Static_assert` on its size like `chan_blob_t`) holding index, pins, label and the channel settings; per-radio key from `radio_mux_nvs_key(id)`; ids listed under `RADIO_MUX_NVS_INDEX_WIRED`. Every index write picks its key with `radio_mux_nvs_index_of(kind)`, so `chans` never lists a wired radio. `mux_load_chans` loads wired radios into the slots right after the built-in, before USB channels, then `dedupe_singletons` as today. A loaded wired radio whose pins `radio_mux_uart_pins_check` now refuses is listed in fault with `radio_mux_uart_pins_reason`'s text and never opened.
- [ ] **Step 4: Snapshot.** Kind UART fills `uart.index`, `uart.pins`, caps (`hw_reset` = reset wired, `flow_control` = RTS and CTS wired, `firmware_update` false), `open` while its UART is open.
- [ ] **Step 5: Socket budget.** `RCP_PROXY_SOCKETS` = `(2 + RADIO_MUX_UART_MAX) * RCP_PROXY_CHANNEL_SOCKETS`; `SOCKETS_NEEDED` adds `RADIO_MUX_UART_MAX * RCP_PROXY_CHANNEL_SOCKETS` (comment updated); `CONFIG_LWIP_MAX_SOCKETS=33`. Check `rcp_proxy` holds no array sized for two channels elsewhere (`proxy.c`); widen it if it does.
- [ ] **Step 6: Build and host tests.** `bash -c 'make build && make test-host' 2>&1 | tee <scratch>/build-mux-wired.log`; expected: success, all host tests pass (the routing `#error` must not fire).
- [ ] **Step 7: Commit** (`feat(radio_mux): wired UART radios: add, rewire, delete, store and load`).

### Task 6: `device_api`: `POST /device/channels`, `GET /device/pins`, the `uart` fields

**Files:**
- Modify: `p4/components/device_api/channels_json.c`, `channels_json.h`, `device_api.c`
- Create: `p4/components/device_api/pins_json.c`, `pins_json.h`
- Modify: `p4/components/device_api/CMakeLists.txt` (sources, `REQUIRES board_header`), both host projects' `main/CMakeLists.txt`
- Test: `p4/components/device_api/test_host/main/test_channels_json.c`, new `test_pins_json.c`

**Interfaces:**
- Consumes: Tasks 1, 3, 5.
- Produces:
  - `esp_err_t device_api_channel_post_parse(const char *body, char label[RADIO_MUX_LABEL_MAX], radio_mux_uart_pins_t *pins, radio_mux_set_req_t *line, const char **bad_field);`
  - `device_api_channel_put_parse` fills `has_label`/`label` and `has_pins`/`pins`
  - `device_api_channel_refusal` maps the five new verdicts to 409 and their codes
  - `int device_api_pins_json(char *buf, size_t cap, const board_header_t *hdr, const radio_mux_snapshot_t *s);` and `#define DEVICE_API_PINS_BODY_MAX` sized for the largest table
  - JSON as in the skeleton; `"kind"` renders `"uart"`

- [ ] **Step 1: Write the failing host tests** from the skeleton's `device_api` branch (JSON compared as parsed cJSON objects, as the existing `test_channels_json.c` does).
- [ ] **Step 2: Run** `make test-host 2>&1 | tee <scratch>/host-device-api.log`; expected: build failure (missing symbols).
- [ ] **Step 3: Implement** the parsers, rendering and refusal mapping.
- [ ] **Step 4: Handlers.** `POST /device/channels` (body ≤ `DEVICE_API_CHANNEL_PUT_MAX`, 413 above; 503 `not_started`; `radio_mux_uart_add`; 201 with `device_api_channel_json` of the new channel; refusal detail = the mux's reason) and `GET /device/pins` (`board_header_for(OTBR_BOARD_ID)` + snapshot). `DELETE` on a wired radio maps `ESP_ERR_INVALID_STATE` to 409 `in_use` (existing `device_api_channel_forget_error`). Count the registered URI handlers against `max_uri_handlers` and its slack (`p4/components/PATCHES.md` items about it) and raise the count if the two new routes do not fit.
- [ ] **Step 5: Run** `bash -c 'make test-host && make build' 2>&1 | tee <scratch>/host-device-api.log`; expected: pass.
- [ ] **Step 6: Commit** (`feat(device_api): wired radios: POST /device/channels, GET /device/pins`).

### Task 7: Target tests and the old Radios page

**Files:**
- Create: `p4/pytest/test_wired_radios.py`
- Modify: `tools/tests/test_radios_page.py` (and `p4/components/esp_ot_br_server/frontend/static/radios.js` only if the new test fails)

**Interfaces:**
- Consumes: the HTTP API of Task 6; `conftest.py` fixtures (`base_url`, `dut`, `board_ip`).
- Produces: target tests run in Task 9.

- [ ] **Step 1: Write the target tests** from the skeleton's `radio_mux (owner task)` and `HTTP` branches, using two usable header GPIO pairs of the test board read from `GET /device/pins` (never hard-coded), nothing wired to them. Each test deletes what it added (set off, then DELETE). Plus the Review Focus tests: `test_unwired_radio_stays_idle` (firmware unknown with `RADIO_MUX_UART_NO_ANSWER_REASON`, counters' resets stop growing after the dead-radio fault, `/device/status` answers within its usual time), `test_parallel_adds_get_distinct_ids` (two threads POST at once), `test_forget_refused_while_leased` (skip when the probe cannot be held long enough), `test_wired_radio_survives_reboot`. Tests that need a real module (detection result, otbr move and back, reset pin pulse) are marked with a marker that skips them unless `WIRED_RADIO_TX`, `WIRED_RADIO_RX` (and optional `WIRED_RADIO_RESET`) are set; register the marker in `pytest.ini`.
- [ ] **Step 2: Collect-only run** `cd p4/pytest && python -m pytest --collect-only test_wired_radios.py 2>&1 | tee <scratch>/pytest-collect.log`; expected: every test collects, no import errors.
- [ ] **Step 3: Old page test.** Add a case to `tools/tests/test_radios_page.py`: a snapshot with a `uart` channel renders its row (label, mode) and its dialog opens without a script error and without a Forget button.
- [ ] **Step 4: Run** `make test-tools 2>&1 | tee <scratch>/test-tools.log`; expected: pass (fix `radios.js` minimally if not, listing the change in `p4/components/PATCHES.md` if the file is vendored there).
- [ ] **Step 5: Commit** (`test: wired radios target tests; old Radios page lists a wired radio`).

### Task 8: Docs

**Files:**
- Modify: `docs/radios.md`, `docs/api.md`, `mkdocs.yml`, `CHANGELOG.md`
- Create: `docs/wired-radios.md`, `tools/tests/test_wired_radio_docs.py`

**Interfaces:**
- Consumes: Tasks 1–2 tables, Task 6 API.

- [ ] **Step 1: Write the failing docs test** `tools/tests/test_wired_radio_docs.py`: for every mapped board in `p4/components/board_header/boards.c` (parsed with a regex over its table rows), the usable GPIO set equals the one marked usable in that board's table in `docs/wired-radios.md`; an unmapped board's section says it is not mapped yet.
- [ ] **Step 2: Run** `make test-tools 2>&1 | tee <scratch>/test-docs.log`; expected: fails (no page).
- [ ] **Step 3: Write the docs.** `docs/wired-radios.md`: what fits (spinel → otbr, ziggurat, rcp-proxy; EZSP/ZNP → rcp-proxy), wiring (board TX → radio RX, RX ← TX, 3V3 and GND, the power warning), reset and flow control, one table per board in header order (odd | even columns, usable pins marked, link to Waveshare's pinout picture), "nothing answering" and what to check, going back to an older release (set wired radios off first). `docs/radios.md`: wired radios as a channel kind, limits, order. `docs/api.md`: the endpoint table rows, the `uart` and `uart_max` fields in the Radio channels example, `POST /device/channels` and `GET /device/pins` with their errors. `mkdocs.yml` nav. `CHANGELOG.md` Unreleased entry.
- [ ] **Step 4: Run** `bash -c 'make test-tools && make docs' 2>&1 | tee <scratch>/test-docs.log`; expected: pass, site builds without warnings about the new page.
- [ ] **Step 5: Commit** (`docs: wired UART radios`).

### Task 9: On-board pass (batched, after review and fixes)

Not inside any earlier task. One pass with the user present, after the whole-branch review and its fixes, and after Tasks 10–13 (addendum) and their review.

**Files:** none (results go to the PR description and memory).

- [ ] **Step 1: Lease the board** through the clerk (`p4-otbr-boards/p4-otbr-a`, or the unit the user names) and re-read `app.version` before every flash.
- [ ] **Step 2: Flash** a test build: `make build-test` then flash per `docs/development.md`, logging to `<scratch>/flash.log`.
- [ ] **Step 3: Run** `make test-target TEST=p4/pytest/test_wired_radios.py 2>&1 | tee <scratch>/target-wired.log`; then the existing `test_channels.py` and `test_usbip.py` to show the old paths unchanged.
- [ ] **Step 4: With modules wired** (the user's, or Espressif's `ot_rcp` example on a spare ESP32-C6/H2 dev board, spec §5.11): run the marked tests with `WIRED_RADIO_*` set; by hand: Thread moved onto the wired radio and back, `rcp-proxy` with a remote client, reset with and without the reset pin, two wired radios plus a USB dongle under USB/IP at once, internal heap and free sockets before and after, the old Radios page listing the wired radio.
- [ ] **Step 4b: Maintenance jumper setting** (addendum): `-m jumper_setting` tests; with the jumper wires fitted and the setting on, ROM recovery and the radio log still work after the update (default on); with the wires removed and the setting off, GPIO 4/5/22 measure idle (no pull, not driven) after boot and a wired radio on 4/5 detects; turning the setting on with that radio running Thread: after the restart Thread is off and the radio is locked.
- [ ] **Step 5: Restore** the board's previous build and settings; release the lease; record results and anything unchecked.

---

## Addendum: maintenance jumper setting (spec §5.12, 2026-12-08)

Tasks 1–8 are done (commits da4b75b6..382a0423). Tasks 10–13 implement spec §5.12; Task 9 runs after them. The Global
Constraints, the styleguide and the review rules above still bind.

### Global Constraints (addendum)

- GPIO 4, 5, 22 (`P4_PIN_JUMPER_RX/TX/BOOT`) are refused for **new pins** (add, rewire) while the jumper is on now *or*
  after the restart; a **stored** radio's pins (boot, reopen, a mode change) are checked against the running state only.
- The setting is stored by `rcp_sync` in NVS, **on when the key is absent**, read once at boot (the running state); a
  change applies at the next restart.
- Jumper off at boot: `rcp_sync` never installs UART1 and never configures GPIO 4, 5 or 22; one info log line says so;
  no warning per updater entry.
- The lock is decided at `radio_mux_start` only. At runtime nothing locks a radio; only a rewire clear of the jumper
  pins unlocks one.
- Lock and refusal reason: `pins.<role>: GPIO <n> is used by the maintenance jumper (on in settings)` (fits
  `RADIO_MUX_REASON_MAX`).
- 412 detail with the jumper off: `the maintenance jumper is off in settings`.
- `PUT /device/radio/jumper`: body at most 512 bytes; errors as `PUT /device/console` (400 `invalid_request`,
  `length_required`; 413 `payload_too_large`; 500 `storage_failed`); one new URI registration (`EXTRA_HANDLER_SLOTS`
  47 → 48, PATCHES.md item 56, numbered 54 before the rebase, updated).
- Docs wording for the jumper pins in the pin tables: `GPIO <n>, usable when the maintenance jumper is off` (not bold).

### Review Focus (addendum)

1. **Upgrade from a build without the setting** (key absent): the jumper is on; recovery, the radio log and automatic
   recovery work as before. Pinned in Task 10 (decode: absent → on) and Task 12 (`test_jumper_default_on`).
2. **Turning the jumper on while Thread or Zigbee is stored on the radio that uses a jumper pin:** after the restart the
   mode is off, the radio locked, the built-in radio untouched, no reboot loop. Pinned in Task 11 (boot lock stores
   off) and Task 12 (`test_jumper_on_locks_radio_after_restart`, rcp-proxy; Thread in Task 9 step 4b).
3. **Setting toggled back before a restart** (off, then on): `restart_required` false, nothing locked, pins as before.
   Pinned in Task 12 (`test_jumper_toggle_back_needs_no_restart`).
4. **One PUT on a locked radio with new pins clear of the jumper's and a mode:** judged on the new pins: unlocked, the
   mode applies. Pinned in Task 11 (`radio_mux_set` scenario) and Task 12 (`test_locked_radio_rewire_and_mode`).
5. **Jumper turned on at runtime with a wired radio running on a jumper pin:** it keeps running (a reset or reopen
   before the restart does not knock it out). Pinned in Task 11 (stored pins use the running state).

### BDD skeleton (addendum)

```
rcp_sync (jumper setting)
    rcp_sync_jumper_setting_decode(found, raw)        [pure, host]
        Key absent
            - returns true
        Raw 0
            - returns false
        Raw 1, or any other value
            - returns true
    rcp_sync_jumper_enabled                           [target]
        Stored off at boot
            - returns false for the whole boot, whatever is stored later
    rcp_sync_jumper_set_enabled / rcp_sync_jumper_stored
        Set on or off
            - stores it; rcp_sync_jumper_stored returns it; rcp_sync_jumper_enabled unchanged
        NVS write fails
            - returns the error; rcp_sync_jumper_stored unchanged
    jumper_start
        Jumper off at boot
            - installs no UART1 driver and leaves GPIO 4, 5, 22 alone
            - rcp_sync_jumper_present stays false; rcp_sync_log_read returns 0

radio_mux core
    radio_mux_uart_pins_check (gains jumper_on)
        A jumper pin, jumper_on false, everything else usable
            - returns OK
        A jumper pin, jumper_on true
            - returns UNAVAILABLE with its role
    radio_mux_uart_pins_reason
        UNAVAILABLE on a jumper pin
            - writes "pins.<role>: GPIO <n> is used by the maintenance jumper (on in settings)"
    radio_mux_uart_jumper_hit(hdr, pins)
        Pins using a jumper pin
            - returns the first such role
        Pins clear of them, NULL or unmapped header
            - returns -1

board_header (invariant changed)
    every board table
        Any table
            - marks every GPIO board.h names as not usable, the jumper's as BOARD_HEADER_JUMPER

radio_mux (owner task; target tests)
    radio_mux_set_jumper(now, after_restart)
        after_restart or now true
            - add and rewire refuse a jumper pin (PIN_UNAVAILABLE, the jumper reason)
        both false
            - add and rewire accept a jumper pin
        now false, after_restart true, a wired radio running on a jumper pin
            - it keeps running; a reset or reopen of it is not refused
    radio_mux_start
        now true, a stored wired radio on a jumper pin
            - stores its mode off (a mode stored on it does not start)
            - lists it in fault with the jumper reason, its UART never opened, uart.locked true
        now false
            - plugs it in as any wired radio
    radio_mux_set (locked wired radio)
        mode other than off
            - refuses PIN_UNAVAILABLE with the jumper reason; nothing stored
        mode off, label
            - applies; stays locked
        pins clear of the jumper pins (with or without a mode)
            - applies; unlocks; plugs it in; the mode, when given, applies on the new pins
        pins still on a jumper pin
            - refuses PIN_UNAVAILABLE
    radio_mux_forget (locked wired radio)
        - deletes it (204)
    radio_mux_get_snapshot
        Locked wired radio
            - uart.locked true
        Any other channel
            - uart.locked false

device_api
    device_api_jumper_put_parse(body) -> enabled
        {"enabled": true|false}
            - ok with the value
        enabled missing, not a boolean, other keys, not JSON
            - invalid_request
    device_api_jumper_disables(snapshot, hdr, out)    [pure]
        Wired radios on a jumper pin
            - lists their ids in channel order
        None
            - empty
    device_api_pins_json (gains jumper_reserved)
        jumper_reserved true
            - GPIO 4, 5, 22: usable false, reason "maintenance jumper"
        jumper_reserved false
            - GPIO 4, 5, 22: usable true, reason null
    device_api_channels_json
        A wired radio
            - "uart" carries "locked"
    status_json
        Any status
            - "jumper" carries "enabled" (stored) and "restart_required"
    HTTP (target, marker jumper_setting)
        PUT /device/radio/jumper {"enabled": false}
            - 200 {"enabled": false, "restart_required": true, "disables": []}
        PUT back to the running value
            - restart_required false
        PUT {"enabled": true} with a wired radio on a jumper pin
            - 200, "disables": ["uart-N"]; the radio still running
        Bad body
            - 400 invalid_request; 413 over 512 bytes
        After a restart with the jumper off
            - GET /device/pins shows 4, 5, 22 usable; a wired radio on 4/5 is added (201)
            - POST /device/radio/recover and GET /device/radio/log answer 412 no_jumper with the off detail
        After a restart with the jumper on and a wired radio on a jumper pin
            - the radio is mode off, uart.locked true, state fault with the jumper reason
            - PUT mode rcp-proxy is 409 pin_unavailable
            - PUT pins clear of the jumper pins unlocks it
```

### Task 10: `rcp_sync`: the jumper setting

**Files:**
- Modify: `p4/components/rcp_sync/include/rcp_sync.h`, `jumper.c`, `jumper.h`, `link_spi.c`
- Create: a pure file for `rcp_sync_jumper_setting_decode` (builder's name, listed in the pure source set of
  `p4/components/rcp_sync/CMakeLists.txt`)
- Test: `p4/components/rcp_sync/test_host/main/` (a new test file or the existing one)

**Interfaces:**
- Produces:
  - `bool rcp_sync_jumper_setting_decode(bool found, uint8_t raw);` (pure)
  - `bool rcp_sync_jumper_enabled(void);` the running state, read once at boot; any task
  - `bool rcp_sync_jumper_stored(void);`
  - `esp_err_t rcp_sync_jumper_set_enabled(bool enabled);`

- [ ] **Step 1: Write the failing host tests** for the decode scenarios in the skeleton.
- [ ] **Step 2: Run** `make test-host 2>&1 | tee <scratch>/host-jumper-setting.log`; expected: the rcp_sync project fails to build.
- [ ] **Step 3: Implement** the decode, the stored/enabled accessors (NVS namespace one `rcp_sync` already uses or its own; key name the builder's, at most 15 characters), and the gate: with the jumper off at boot, `jumper_start` installs nothing and touches no pin; `link_spi.c` logs nothing per updater entry for it; one info line at boot.
- [ ] **Step 4: Run** `make test-host` and `make build 2>&1 | tee <scratch>/build-jumper-setting.log`; expected: pass, build OK.
- [ ] **Step 5: Commit** (`feat(rcp_sync): maintenance jumper setting, on by default`).

### Task 11: `radio_mux`: jumper pins follow the setting, the lock

**Files:**
- Modify: `p4/components/radio_mux/include/radio_mux_core.h`, `core.c`, `include/radio_mux.h`, `mux.c`
- Modify: `p4/components/board_header/test_host/main/test_board_header.c` (the invariant)
- Test: `p4/components/radio_mux/test_host/main/` (and `test_host_c5/` where it shares the core sources)

**Interfaces:**
- Consumes: `board_header_t`, `BOARD_HEADER_JUMPER`.
- Produces:
  - `radio_mux_uart_pins_check(const board_header_t *hdr, const radio_mux_uart_pins_t *want, const radio_mux_uart_pins_t *other, bool jumper_on, radio_mux_uart_role_t *bad_role)` (gains `jumper_on`)
  - `int radio_mux_uart_jumper_hit(const board_header_t *hdr, const radio_mux_uart_pins_t *pins);` role or -1
  - `void radio_mux_set_jumper(bool now, bool after_restart);` any task; before `radio_mux_start` it sets the state the boot lock uses
  - `bool locked` in the snapshot channel's `uart` struct

- [ ] **Step 1: Write the failing host tests** for the core scenarios (pins check with and without the jumper, the reason text, `radio_mux_uart_jumper_hit`) and the changed board_header invariant.
- [ ] **Step 2: Run** `make test-host 2>&1 | tee <scratch>/host-mux-jumper.log`; expected: build fails on the new signatures.
- [ ] **Step 3: Implement** the core changes; in `mux.c` the two checks (new pins: `now || after_restart`; stored pins: `now`), the boot lock in the wired radio's boot path (mode stored off before any instance binds; fault with the jumper reason; UART not opened), the lock refusal and the unlock by a clear rewire in the set path, `locked` in the snapshot. Update every caller of `radio_mux_uart_pins_check`.
- [ ] **Step 4: Run** `make test-host` and `make build 2>&1 | tee <scratch>/build-mux-jumper.log`; expected: pass, build OK.
- [ ] **Step 5: Commit** (`feat(radio_mux): jumper pins follow the maintenance jumper setting; lock on boot`).

### Task 12: `device_api` and `app_main`: `PUT /device/radio/jumper`, status, pins, target tests

**Files:**
- Modify: `p4/components/device_api/device_api.c`, `device_api_priv.h`, `status_json.c`, `channels_json.c`, `pins_json.c`, `pins_json.h`, `include/device_api.h`, `json_err.c` (the 412 detail)
- Modify: `p4/main/app_main.c` (`radio_mux_set_jumper(rcp_sync_jumper_enabled(), rcp_sync_jumper_stored())` before `radio_mux_start`)
- Modify: `p4/components/esp_ot_br_server/src/esp_br_web.c` (`EXTRA_HANDLER_SLOTS` 48), `PATCHES.md` item 56 (54 before the rebase)
- Test: `p4/components/device_api/test_host/main/` (parse, disables, pins, channels, status), `p4/pytest/test_wired_radios.py` (marker `jumper_setting`, registered in the pytest config)

**Interfaces:**
- Consumes: Task 10's accessors, Task 11's `radio_mux_set_jumper`, `radio_mux_uart_jumper_hit`, `uart.locked`.
- Produces:
  - `device_api_jumper_put_parse(const char *body, size_t len, bool *enabled)` → ok or invalid_request (builder's return type, as the console PUT parse)
  - `size_t device_api_jumper_disables(const radio_mux_snapshot_t *s, const board_header_t *hdr, char ids[][RADIO_MUX_ID_MAX], size_t cap);`
  - `device_api_pins_json(char *buf, size_t cap, const board_header_t *hdr, const radio_mux_snapshot_t *s, bool jumper_reserved)`

- [ ] **Step 1: Write the failing host tests** for the device_api scenarios in the skeleton.
- [ ] **Step 2: Write the target tests** (marker `jumper_setting`) for the HTTP scenarios, restoring the setting to on and removing any wired radio they add, whatever fails; the names in Review Focus (addendum) included.
- [ ] **Step 3: Run** `make test-host 2>&1 | tee <scratch>/host-api-jumper.log`; expected: fails on the missing functions.
- [ ] **Step 4: Implement**: the handler (store via Task 10, then `radio_mux_set_jumper(running, new)`, reply with `disables`), status fields, `uart.locked`, the pins JSON's jumper state (`running || stored`), the 412 detail on recover and log when off, `app_main` wiring, the URI slot.
- [ ] **Step 5: Run** `make test-host`, `make build`, `make test-tools 2>&1 | tee <scratch>/verify-api-jumper.log`; expected: pass. Target tests run in Task 9.
- [ ] **Step 6: Commit** (`feat(device_api): PUT /device/radio/jumper; jumper state in status, pins and channels`).

### Task 13: Docs

**Files:**
- Modify: `docs/wired-radios.md` (pin tables' jumper rows; the setting and the lock), `docs/maintenance-jumper.md` (the setting, what off means, remove the wires before turning it off, default on), `docs/api.md` (endpoint, status fields, `uart.locked`, the 412 detail), `docs/first-install.md` (way B needs the setting on; it is on by default), `docs/radios.md` (a locked wired radio), `CHANGELOG.md`
- Modify: `tools/tests/test_wired_radio_docs.py` (the jumper rows' wording)

- [ ] **Step 1: Update the docs test** for the new jumper row wording; run `make test-tools 2>&1 | tee <scratch>/tools-jumper-docs.log`; expected: fails on the old wording.
- [ ] **Step 2: Write the docs.**
- [ ] **Step 3: Run** `make test-tools` and `make docs 2>&1 | tee <scratch>/docs-jumper.log`; expected: pass.
- [ ] **Step 4: Commit** (`docs: maintenance jumper setting and wired radios on its pins`).
