# More P4 boards Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run the firmware on the Waveshare ESP32-P4-WIFI6-DEV-KIT, ESP32-P4-Module-DEV-KIT, ESP32-P4-NANO (all with a
C6) and ESP32-P4-NANO-WIFI6-DB (the "NANO-DB", with an ESP32-C5 as its built-in radio).

**Architecture:** The issue-53 target registry gains board facts (`flash_mb`, `radio_chip`, `usb_full_speed`). The C6
boards are new rows, a 16 MB partition table and a USB port speed setting (part A). The NANO-DB adds a second radio
chip family: radio project directories become `radio_*`, build once per radio chip, and every C6-specific constant
moves into a per-chip radio facts header (part B). A board descriptor in every P4 app image lets updates refuse
another board's image.

**Tech Stack:** ESP-IDF v6.1 (C, CMake), espressif/usb 1.6.0, esp-serial-flasher 1.11, Unity host tests on the
`linux` target, pytest + ruff for tools, plain JS with node harnesses for the web UI and the flasher, esptool-js.

**Spec:** `docs/superpowers/specs/2026-11-15-more-p4-boards-design.md`, revision 2 (approved 2026-11-15, revised after
the plan review). Its section 4 is the BDD skeleton; each test below names the branch it comes from.

**Revision 2 of this plan** applies a four-reviewer pass (spec coverage, codebase grounding, hardware and field
risks, executability). Main changes: a USB Full-Speed PoC and setting; the board check on non-app bytes and its
forward compatibility; the `-u` link option; per-chip host test variants; chip-named app projects; PoC results
committed to the feature branch; the soak test with thresholds; review and on-board tasks split.

## Global Constraints

- Styleguide: `STYLEGUIDE.md`. `make lint` passes after every task. Vendored code (`esp_br_http_ota`,
  `esp_ot_br_server`, `usb_host_cdc_acm`) keeps upstream formatting; every change to it gets an entry in
  `p4/components/PATCHES.md` (next free number, files, reason, spec section).
- New component prefixes go into `STYLEGUIDE.md`'s list in the task that adds them: `board_desc_`, `usb_port_`
  (Tasks 4, 5); `radio_hosted_` replaces `c6_hosted_` (Task 12).
- Host test cases: `TEST_CASE("<scenario>: <effect>", "[<component>]")`. Python tests: `test_<scenario>_<effect>`.
- Fixed hardware facts are header constants; board facts come from `p4/targets/targets.json` through
  `tools/targets.py` and `tools/target.cmake`, never Kconfig.
- Ids, exactly: boards `ESP32-P4-WIFI6-DEV-KIT`, `ESP32-P4-Module-DEV-KIT`, `ESP32-P4-NANO`, `ESP32-P4-NANO-WIFI6-DB`;
  radio chips `esp32c6` (short `c6`, name `ESP32-C6`), `esp32c5` (short `c5`, name `ESP32-C5`).
- Targets: the kits and the NANO with `ESP32-P4-rev1.3` and `ESP32-P4-rev3.0`; the NANO-DB with `ESP32-P4-rev3.0` only.
  The default target stays `ESP32-P4-WIFI6-POE-ETH` / `ESP32-P4-rev1.3`.
- Names that never change: release files `c6_rcp.bin`, `c6_installer.bin`, `c6-updater-flash.zip`; app project names
  `c6_rcp`, `c6_updater`, `c6_installer`; channel id `builtin-c6`; error code `c6_busy`; NVS key `c6`; bundle names
  `<board_id>_<chip_id>.ota`; bundle format `OTBB` version 1; the `c6_rcp:` and `c6 base:` lines of `versions.txt`.
- New API error codes: `wrong_board` (409), `wrong_radio_chip` (400). New endpoint: `GET/PUT /device/usb`.
- No flashing inside a task except the on-board tasks (1, 10, 11, 23, 24). On-board work: lease the board in clerk
  first (`leclerk:clerk` skill), re-read `app.version` before every on-board action, return the lease at the end.
- Every command is captured: `<cmd> 2>&1 | tee $SCRATCH/<name>.log` (`$SCRATCH` is the session scratchpad); add
  `set -o pipefail;` when the exit code matters. Commands below show only `<cmd>`; the `tee` is always added.
- Host tests of one project: `idf.py -C <dir> build && <dir>/build/*.elf` (`<dir>` is a `test_host` or
  `test_host_c5` directory). All of them: `make test-host`. Tools and page tests: `make test-tools`. Builds:
  `make build`, `make build-release`. Docs: `make docs`.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Work on this feature branch, never
  `master`.

## Review Focus

1. **A bundle streamed in tiny chunks:** the app head must be buffered until the descriptor is complete. Test in Task
   4 (1-byte chunks).
2. **Bytes that are not an app image** in the app part of a bundle: `invalid_bundle`, never `wrong_board` and never
   "legacy, accept". Test in Task 4.
3. **A radio behind a hub at High-Speed:** silently missing devices are the worst outcome; the Radios page must say
   why. Tests in Task 6; on-board in Task 10.
4. **The wrong board picked in the flasher** (C6 image on the NANO-DB or the reverse): the board must say so and point
   to the Flash page. Tests in Tasks 18 and 20.
5. **Boards in the field after the rename:** old P4 firmware must still accept the new release's installer, and an
   old-release board must update cleanly with and without the jumper. Covered by the kept project names (Task 12)
   and the on-board upgrade checks (Tasks 10, 23).

---

## Part A: the C6 boards (the two DEV-KITs and the NANO)

### Task 1: PoC: Full-Speed USB behind the kits' hub (on board)

Spike branch `spike/usb-fs-hub`, not merged. Board: one DEV-KIT, jumper H3 on the hub. Minimal process.

- [ ] **H1:** with `CONFIG_USB_HOST_HUBS_SUPPORTED=y` and today's High-Speed port, a Full-Speed dongle (OllyZig or a
  CP210x) behind the CH334F is dropped with "transaction translator (TT) is not supported". Note what the radio mux
  sees (any `NEW_DEV` for the hub? for the dongle?), to decide how Task 6 detects a hub.
- [ ] **H2:** install the USB host with `root_port_unpowered = true`, call `usb_dwc_ll_hcfg_set_fsls_supp_only` on the
  HS controller's registers, then `usb_host_lib_set_root_port_power(true)`: the hub enumerates at Full-Speed, the
  dongle behind it opens, and the RCP answers (`otbr` mode forms a network).
- [ ] **H3:** same with the jumper on the direct port: the dongle works at Full-Speed; USB/IP of a High-Speed flash
  drive works, slower (note the throughput).
- [ ] **H4:** two dongles behind the hub keep their channels across a reboot (matched by serial).
- [ ] **H5:** with Full-Speed set, unplug and replug the hub, and end a USB/IP session: the port comes back at
  Full-Speed. Root-port recovery soft-resets the DWC core (`hcd_dwc.c`) and IDF does not set HCFG.FSLSSupp again; if
  the port comes back at High-Speed, `usb_port` must set the bit again after recovery (a fix to Task 5's code).
- [ ] Record results in `docs/development.md` and, if anything contradicts spec 3.3, in the spec; commit both to the
  feature branch (`docs: USB Full-Speed PoC results`). If H2 fails, stop and revise spec 3.3 with the user.

### Task 2: Registry facts and the three C6 boards

**Files:**
- Modify: `p4/targets/targets.json`, `tools/targets.py`, `tools/target.cmake`, `tools/build_all.sh`, `Makefile`
  (the `BOARD_ID`/`CHIP_ID` build path passes the new ids too), `p4/sdkconfig.defaults`,
  `tools/tests/test_targets.py`, `tools/tests/test_target_cmake.py`, `tools/tests/test_build_all.py`
- Create: `p4/targets/boards/ESP32-P4-WIFI6-DEV-KIT.defaults`, `p4/targets/boards/ESP32-P4-Module-DEV-KIT.defaults`,
  `p4/targets/boards/ESP32-P4-NANO.defaults`, `p4/partitions_16mb.csv` (spec 3.2 exactly: ota_0 at 0x100000 6M, ota_1
  6M, web_0 1M, web_1 1M, 1 MB free at 0xF00000; header comment in the style of `partitions.csv`)

**Interfaces:**
- Produces: board entries `{"name", "flash_mb", "radio_chip", "usb_full_speed"}` (kits: 16, `esp32c6`, true; NANO: 16,
  `esp32c6`, false; POE-ETH: 32, `esp32c6`, false); top-level `"radios": {"esp32c6": {"short": "c6", "name":
  "ESP32-C6"}}`. Overlays are found at `<registry dir>/boards/<board_id>.defaults`. `targets.py resolve` prints, besides
  today's keys, `radio_chip=`, `flash_mb=`, `usb_full_speed=0|1`. `build_all.sh` and the Makefile pass
  `-DOTBR_RADIO_CHIP` and `-DOTBR_USB_FULL_SPEED`; `target.cmake` defines for all components `OTBR_RADIO_CHIP`
  (string), `OTBR_RADIO_CHIP_ESP32C6=1` or `OTBR_RADIO_CHIP_ESP32C5=1`, and `OTBR_USB_FULL_SPEED` (0/1), and fails the
  configure step when either is missing.

- [ ] **Step 1: Write the failing tests** (spec branches `tools/targets.py`, `tools/target.cmake`):
  `test_real_registry_lists_the_c6_boards_with_both_chips`, `test_every_board_has_flash_mb_radio_chip_and_usb_speed`,
  `test_board_without_flash_mb_exits_2_naming_it`, `test_radio_chip_not_in_radios_exits_2_naming_board_and_value`,
  `test_overlay_without_flash_size_exits_2_naming_it`, `test_overlay_flash_size_disagreeing_with_flash_mb_exits_2`
  (message names board, overlay value, `flash_mb`), `test_resolve_prints_the_board_facts` (DEV-KIT/rev3.0: build dir
  `p4/build_ESP32-P4-WIFI6-DEV-KIT_ESP32-P4-rev3.0`, defaults common → board → chip, `radio_chip=esp32c6`,
  `flash_mb=16`, `usb_full_speed=1`); in `test_target_cmake.py`: `esp32c6` → both radio macros and
  `OTBR_USB_FULL_SPEED`, no radio chip → configure fails; in `test_build_all.py`: the P4 configure gets
  `-DOTBR_RADIO_CHIP` and `-DOTBR_USB_FULL_SPEED` from `resolve`. Update the `REGISTRY` fixture in `test_targets.py`
  to the new fields and to write overlays under `<tmp>/boards/`.
- [ ] **Step 2: Run** `make test-tools` → the new tests fail.
- [ ] **Step 3: Implement** the registry, `targets.py` validation (reads `CONFIG_ESPTOOLPY_FLASHSIZE_<n>MB=y` from each
  overlay), `target.cmake`, the pass-through. Each new overlay: `CONFIG_ESPTOOLPY_FLASHSIZE_16MB=y`,
  `CONFIG_PARTITION_TABLE_CUSTOM_FILENAME="partitions_16mb.csv"`, `CONFIG_PARTITION_TABLE_FILENAME="partitions_16mb.csv"`.
  `p4/sdkconfig.defaults`: `CONFIG_USB_HOST_HUBS_SUPPORTED=y`.
- [ ] **Step 4: Run** `make test-tools` → pass; `make build-release` → every target builds; each 16 MB target's
  `check_sizes.py` line says the smallest app partition is `0x600000`.
- [ ] **Step 5: Commit** `feat(targets): board facts; add the DEV-KITs and the NANO`.

### Task 3: Partition and image size checks, vendor name

**Files:**
- Create: `tools/tests/test_partition_tables.py`, `tools/tests/test_target_images.py`
- Modify: `tools/image_sizes.py`, `tools/tests/test_image_sizes.py`, `p4/main/esp_ot_custom_config.h`,
  `p4/main/board.h` (comment only)

- [ ] **Step 1: Write the failing tests.**
  - `test_partition_tables.py` (parses with `$IDF_PATH/components/partition_table/gen_esp32part.py` as a module):
    `test_16mb_table_ends_within_16_mb`, `test_16mb_table_has_the_same_partitions_as_the_32mb_table` (names, types,
    subtypes of nvs, otadata, coredump, ota_0, ota_1, web_0, web_1), `test_ota_and_web_slots_pair_up` (6M, 1M),
    `test_every_board_selects_a_table_that_fits_its_flash` (real registry).
  - `test_image_sizes.py`: `test_collects_every_target_build` (fake `p4/build_<board>_<chip>` dirs listed through a
    fake registry are all reported), `test_16mb_target_reports_ota_0_as_the_app_limit` (6 MB).
  - `test_target_images.py`, skipped per target when its build dir has no `p4.bin` (so CI's no-build job skips it):
    `test_vendor_name_is_the_board_id` (the target's `p4.bin` contains its board id as a NUL-terminated string).
    Task 4 adds the descriptor test to this file.
- [ ] **Step 2: Run** `make test-tools` → fail.
- [ ] **Step 3: Implement.** `image_sizes.py` collects every target's build dir from `tools/targets.py`.
  `OPENTHREAD_CONFIG_NET_DIAG_VENDOR_NAME` = `OTBR_BOARD_ID`. `board.h`'s first comment names the five boards and says
  their P4 pins were checked equal from the schematics.
- [ ] **Step 4: Run** `make build-release`, then `make test-tools` → pass (the image test runs on every target).
- [ ] **Step 5: Commit** `feat(p4): 16 MB checks; vendor name from the board id`.

### Task 4: Board descriptor and the update check

**Files:**
- Create: `p4/components/board_desc/` (`CMakeLists.txt`, `include/board_desc.h`, `board_desc.c`,
  `test_host/CMakeLists.txt`, `test_host/main/CMakeLists.txt`, `test_host/main/test_board_desc.c`),
  `p4/main/board_desc_app.c`
- Modify: `p4/main/CMakeLists.txt` (`target_link_libraries(${COMPONENT_LIB} INTERFACE "-u board_desc_app")`),
  `p4/components/esp_br_http_ota/include/ota_stream.h`, `src/ota_stream.c`, `src/esp_br_ota.c`,
  `include/ota_bundle.h`, `CMakeLists.txt`, `test_host/main/test_ota_stream.c`; `p4/components/PATCHES.md`;
  `p4/components/device_api/json_err.c` and `device_api/test_host/main/` (the json_err test file);
  `tools/make_bundle.py`, `tools/tests/test_make_bundle.py`, `tools/tests/test_target_images.py`; `docs/api.md`;
  `STYLEGUIDE.md` (prefix)

**Interfaces:**
- `board_desc.h`: `board_desc_t` = `uint32_t magic` (`BOARD_DESC_MAGIC` 0x4442544F, "OTBD"), `uint16_t format`
  (`BOARD_DESC_FORMAT` 1), `uint16_t reserved`, `char board_id[32]`, `char radio_chip[16]` (NUL-padded,
  little-endian, 56 bytes, `_Static_assert` on the size). `BOARD_DESC_OFFSET` 0x120, `BOARD_DESC_END`
  (`BOARD_DESC_OFFSET + sizeof(board_desc_t)`), `BOARD_DESC_LEGACY_BOARD` `"ESP32-P4-WIFI6-POE-ETH"`.
  `esp_err_t board_desc_check(const uint8_t *image_head, size_t len, const char *board_id)`: `ESP_OK`,
  `ESP_ERR_INVALID_ARG` (another board), `ESP_ERR_INVALID_VERSION` (not an app image: byte 0 is not 0xE9 or the app
  description magic `ESP_APP_DESC_MAGIC_WORD` is not at offset 0x20), `ESP_ERR_INVALID_SIZE` (`len < BOARD_DESC_END`).
- `board_desc_app.c`: `const board_desc_t board_desc_app` (external linkage) in section `.rodata_custom_desc`, from
  `OTBR_BOARD_ID` and `OTBR_RADIO_CHIP`.
- `ota_stream.h`: op `esp_err_t (*app_check)(void *ctx, const uint8_t *head, size_t len)` (NULL: no check);
  `OTA_STREAM_APP_HEAD_LEN` 0x158 as a plain number (the vendored header does not include ours);
  `esp_br_ota.c` has `_Static_assert(OTA_STREAM_APP_HEAD_LEN == BOARD_DESC_END)`. `ota_bundle.h`:
  `ESP_BR_OTA_ERR_WRONG_BOARD` 0x7b02.

- [ ] **Step 1: Write the failing tests** (spec branches `board_desc_check`, `ota_stream app_check`, `update errors`,
  `the P4 app image`, `tools/make_bundle.py`):
  - `test_board_desc.c`, one case per effect: this board → `ESP_OK`; another board → `ESP_ERR_INVALID_ARG` and a log
    line containing both ids (capture through a log hook, as other host tests do); no descriptor on the legacy board →
    `ESP_OK`; no descriptor elsewhere → `ESP_ERR_INVALID_ARG`; byte 0 not 0xE9 → `ESP_ERR_INVALID_VERSION`; app
    description magic missing → `ESP_ERR_INVALID_VERSION`; `len` = `BOARD_DESC_END - 1` → `ESP_ERR_INVALID_SIZE`;
    format 2 with the format-1 prefix naming this board → `ESP_OK`, naming another → `ESP_ERR_INVALID_ARG`; a 32-byte
    `board_id` without NUL → compared over 32 bytes only.
  - `test_ota_stream.c`: another board's head → `ota_stream_write` returns `ESP_BR_OTA_ERR_WRONG_BOARD`, `app_begin`
    and `commit` never called; matching head in 1-byte chunks → `app_check` called once with 0x158 bytes, then all
    bytes reach `app_write` in order; app shorter than the head → `ota_stream_finish` gives `ESP_ERR_INVALID_SIZE`, no
    commit; `app_check` NULL → existing tests unchanged.
  - json_err test: `ESP_BR_OTA_ERR_WRONG_BOARD` → 409 `wrong_board`; `ESP_ERR_INVALID_VERSION` → 400
    `invalid_bundle`; `ESP_ERR_INVALID_SIZE` → 400 `invalid_bundle`. The GitHub job (`device_api.c` bundle step) uses the
    same mapper: assert it in the job's error path test if one exists, else add a pure helper the job calls and test
    that.
  - `test_make_bundle.py`: `test_inspect_prints_board_id_and_radio_chip`,
    `test_inspect_of_a_pre_descriptor_bundle_prints_unknown`.
  - `test_target_images.py`: `test_app_image_carries_the_descriptor_at_0x120` (magic, format 1, the target's board id
    and radio chip), per target, skipped without a build.
- [ ] **Step 2: Run** `idf.py -C p4/components/board_desc/test_host build`,
  `idf.py -C p4/components/esp_br_http_ota/test_host build`, `idf.py -C p4/components/device_api/test_host build`,
  each followed by its `build/*.elf`, and `make test-tools` → the new tests fail.
- [ ] **Step 3: Implement.**
  - `ota_stream.c`: in the app state, buffer bytes until `OTA_STREAM_APP_HEAD_LEN`, call `app_check` once, then
    `app_begin` and write the head followed by the rest. A web step `ESP_ERR_INVALID_SIZE` keeps its code.
  - `esp_br_ota.c`: `app_check` calls `board_desc_check(head, len, OTBR_BOARD_ID)`; `ESP_ERR_INVALID_ARG` →
    `ESP_BR_OTA_ERR_WRONG_BOARD`, other errors pass through. `CMakeLists.txt`: `PRIV_REQUIRES board_desc`.
  - `PATCHES.md` entry (spec 3.4).
  - `json_err.c`: 409 `wrong_board`, detail `"the bundle is for another board"`; a web-step `ESP_ERR_INVALID_SIZE`
    keeps `invalid_bundle` with detail `"the web image does not fit; is the bundle for another board?"` (the stream
    tells the mapper which step failed; pick the smallest change: a distinct error code from `web_begin`,
    `ESP_BR_OTA_ERR_WEB_TOO_LARGE` 0x7b03, listed in `PATCHES.md`). `docs/api.md`: both details and `wrong_board`.
  - `make_bundle.py --inspect`: read the descriptor at `BOARD_DESC_OFFSET` of the app part.
- [ ] **Step 4: Run** the three host test projects, `make build-release`, `make test-tools` → pass, including the
  descriptor check on every target.
- [ ] **Step 5: Commit** `feat(update): refuse an app image built for another board`.

### Task 5: USB port component and the speed setting

**Files:**
- Create: `p4/components/usb_port/` (`CMakeLists.txt`, `include/usb_port.h`, `usb_port.c` (device side),
  `usb_port_core.c` (pure), `test_host/` with `main/test_usb_port.c`)
- Modify: `p4/components/radio_mux/usb_transport.c` (install through `usb_port_install`),
  `p4/components/usbip/usb_side.c` (same), their `CMakeLists.txt`; `STYLEGUIDE.md` (prefix)

**Interfaces:**
- `typedef enum { USB_PORT_SPEED_HIGH, USB_PORT_SPEED_FULL } usb_port_speed_t;`
- `usb_port_speed_t usb_port_speed_resolve(const char *stored, bool board_full_speed)` (pure; `stored` is the NVS
  string or NULL).
- `esp_err_t usb_port_speed_get(usb_port_speed_t *stored_or_default, usb_port_speed_t *active)`,
  `esp_err_t usb_port_speed_set(usb_port_speed_t speed)` (NVS namespace `usb_port`, key `speed`, values `"high"`,
  `"full"`).
- `esp_err_t usb_port_install(const usb_host_config_t *base)`: copies `base`, sets `root_port_unpowered`, calls
  `usb_host_install`, and for `full` calls `usb_dwc_ll_hcfg_set_fsls_supp_only` on the HS controller, then powers the
  root port; records the active speed. The board default is `OTBR_USB_FULL_SPEED`.

- [ ] **Step 1: Write the failing tests** (spec branch `usb_port`): nothing stored → the board default (both values);
  `"full"` / `"high"` stored → that value; `"fast"` stored → the board default and a log line.
- [ ] **Step 2: Run** `idf.py -C p4/components/usb_port/test_host build` and its elf → fail.
- [ ] **Step 3: Implement** as in the Interfaces; both owners call `usb_port_install` instead of `usb_host_install`;
  usbip's later `usb_host_lib_set_root_port_power` calls stay as they are.
- [ ] **Step 4: Run** the host test, `make test-host`, `make build-release` → pass.
- [ ] **Step 5: Commit** `feat(usb): port speed setting; Full-Speed only through the DWC core`.

### Task 6: USB speed in the API and UI; hubs as devices

**Files:**
- Modify: `p4/components/device_api/device_api.c` (routes), create `p4/components/device_api/usb_json.c` (pure body
  and PUT parser, like `usbip_json.c`) and its host test; `p4/components/radio_mux/core.c` (hub filter) and
  `radio_mux/test_host/main/test_core.c`; `p4/components/esp_ot_br_server/frontend/static/radios.js`, the Radios page
  HTML, `tools/tests/test_radios_page.py`, `tools/tests/device_pages_harness.js`; `docs/api.md`

**Interfaces:**
- `GET /device/usb` → `{"speed": "full"|"high", "default": "full"|"high", "active": "full"|"high", "hub": bool}`;
  `PUT /device/usb` `{"speed": ...}` → `{"restart_required": bool}`; bad value → 400 `invalid_request`.
- `hub` comes from the USB device list: any attached device with `bDeviceClass` 0x09 (exact source per Task 1 H1).

- [ ] **Step 1: Write the failing tests** (spec branch `usb_port` API and Review Focus 3): usb_json: GET body has the
  four fields; PUT `full` while `active` is `high` → stored, `restart_required` true; PUT the active value →
  `restart_required` false; PUT `"fast"` → 400 `invalid_request`, nothing stored. radio_mux `test_core.c`: a device
  with class 0x09 is not listed as a channel and gets no driver. Radios page: the speed control shows the stored value
  and the cost line; after a PUT answering `restart_required` it offers a restart; with `hub` true and `active`
  `high` it shows "Radios behind a hub need USB port speed Full-Speed".
- [ ] **Step 2: Run** the device_api and radio_mux host tests and `make test-tools` → fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → pass. **Step 5: Commit** `feat(web): USB port speed; hubs are not radios`.

### Task 7: Flasher by flash size

**Files:**
- Modify: `tools/flash_manifest.py`, `tools/tests/test_flash_manifest.py`, `docs/assets/flasher.js`,
  `docs/overrides/flash.html`, `tools/tests/flash_page_harness.js`, `tools/tests/test_flash_page.py`

**Interfaces:**
- Produces: each manifest target carries `flash_mb` and `radio_chip`; `flasher.js` view state `boardChoices[].radio`
  (from `radios[..].name`).

- [ ] **Step 1: Write the failing tests** (spec branches `tools/flash_manifest.py`, `docs/assets/flasher.js` detect):
  `test_manifest_carries_flash_mb_and_radio_chip`; v3 + 16 MB → the two kits and the NANO, board asked, each choice
  names its radio; v1 + 16 MB → the same three; v3 + 32 MB → POE-ETH only, Install shown; 8 MB → "no firmware for this
  flash size", no Install, board reset, port released; flash ID read fails → the same three effects with its own
  message.
- [ ] **Step 2: Run** `make test-tools` → fail.
- [ ] **Step 3: Implement:** read the flash size after chip detection and filter by `flash_mb` before the board choice;
  the texts in `flash.html`.
- [ ] **Step 4: Run** → pass. **Step 5: Commit** `feat(flasher): pick boards by flash size`.

### Task 8: Docs for the C6 boards

**Files:** `README.md`, `docs/first-install.md`, `docs/radios.md`, `docs/maintenance-jumper.md`, `docs/flash.md`,
`docs/updates.md`, `docs/api.md` (checked), `docs/reference/internals.md`, `docs/development.md`; images in
`docs/images/` if the Flash page changed

- [ ] **Step 1: Write** spec 3.10's part A items: "Supported boards" (five boards; PoE built in only on the POE-ETH;
  the DEV-KIT's chip revision depends on its board revision, Rev1.1 v1.3 / Rev1.2 v3.1; check the board name printed
  on the PCB before picking in the flasher); the USB port speed (cost, hubs, kits default Full-Speed, jumper H3 picks
  hub or direct port); jumper wiring per board by header pin (NANO: three dupont wires, P1-12 (P4 GPIO4, RX) to P2-22 (C6 TX), P1-11 (GPIO5, TX) to P2-20 (C6 RX)
  , P1-16 (GPIO22) to P2-24 (C6 IO9); kits: the P2 header and the 40-pin header pins), the warning about the header pins
  carrying P4 GPIO 6 and 54; `wrong_board` in `docs/updates.md`. Reference (`docs/reference/internals.md`): the 16 MB
  layout, the board descriptor, the USB speed mechanism. `docs/development.md`: the Task 10 checklist. Guides follow
  the styleguide's guide rules.
- [ ] **Step 2: Run** `make lint`, `make docs` → clean. **Step 3: Commit** `docs: the DEV-KITs and the NANO`.

### Task 9: Part A review

- [ ] **Step 1:** whole-branch review of Tasks 2–8 against spec 3.1–3.6 and 3.10 (`superpowers:requesting-code-review`).
- [ ] **Step 2:** for each finding: a failing test, the fix, the test passing, a commit
  (`fix(<area>): <finding>`). A finding that needs a spec change goes to the user first.
- [ ] **Step 3:** `make lint`, `make test`, `make build-release` → clean.

## Part A2: several USB radios (spec 3.11; run after Task 9's fix wave, before Task 10)

### Task 25: Pure decisions for several USB radios

**Files:** `p4/components/radio_mux/include/radio_mux.h` (`RADIO_MUX_USB_OPEN_MAX` 1), `include/radio_mux_core.h`,
`core.c`, `orch_core.c`, `mux_nvs.c` (load-time rule); tests `radio_mux/test_host/main/test_attach.c`, `test_orch.c`,
`test_registry.c`, a new `test_usb_slots.c` (listed in the test project's CMake)

**Interfaces:**
- `typedef struct { bool present, supported, is_open, by_mux; radio_mux_mode_t mode; } radio_mux_usb_cand_t;`
- `size_t radio_mux_usb_open_set(const radio_mux_usb_cand_t *c, size_t n, size_t open_max, bool *open_out)`: rules in
  spec 3.11 (keep open non-off; fill with present non-off, lowest slot first; fill with present off; never a USB/IP-owned
  or unsupported one).
- `typedef enum { RADIO_MUX_USB_OPEN_FREE, RADIO_MUX_USB_EVICT, RADIO_MUX_USB_ALREADY_OPEN, RADIO_MUX_USB_STORE_ONLY }
  radio_mux_usb_switch_t;` and `radio_mux_usb_switch_t radio_mux_usb_admit(const radio_mux_usb_cand_t *c, size_t n,
  size_t open_max, size_t target, radio_mux_mode_t want, size_t *evict)` (evict prefers an open channel stored off).
- `RADIO_MUX_AEV_RELEASE` in the attach machine (as UNPLUG, but ATTACHED → `ACT_DETACH_CLOSE`).
- `RADIO_MUX_CS_STANDBY`, name `"standby"`; `radio_mux_chan_view_t` gains `bool open`; verdict `RADIO_MUX_APPLY_SWITCH`.

- [ ] **Step 1: Write the failing tests:** every scenario of the spec's `radio_mux_usb_open_set`, `radio_mux_usb_admit`,
  `radio_mux_attach_next (RELEASE)`, `check_bind / modes_after (standby)`, `mux_load_chans (old NVS)` and
  `radio_mux_chan_state_name` branches, one case per effect.
- [ ] **Step 2: Run** `idf.py -C p4/components/radio_mux/test_host build` and its elf → fail.
- [ ] **Step 3: Implement** the pure functions and the load-time rule; no owner (`mux.c`) change yet.
- [ ] **Step 4: Run** → pass; `make test-host` → pass. **Step 5: Commit** `feat(radio_mux): decisions for several USB radios`.

### Task 26: The mux owner and transport per slot; the API

**Files:** `p4/components/radio_mux/radio_mux_priv.h`, `mux.c`, `mux_api.c`, `mux_nvs.c`, `usb_transport.c`,
`usb_transport.h` (or wherever its API is declared), `p4/components/usbip/usbip.c` (owner per channel);
`p4/components/device_api/channels_json.c` and `device_api/test_host/main/test_channels_json.c`; `docs/api.md`

- [ ] **Step 1: Write the failing tests** (spec branch `GET /device/channels`): a standby channel's fields (mode off,
  stored_mode, channel_state standby, channel_reason "<open id> is open", open false); `usb_open_max` 1 at the top
  level; `usb_owner` per USB channel (`mux`, or `usbip` when USB/IP owns the host).
- [ ] **Step 2: Run** the device_api host test → fail.
- [ ] **Step 3: Implement:** `g_mux.usb[RADIO_MUX_USB_OPEN_MAX]`; `open_slot` and `want_open` on the channel; the
  transport's handle, driver, baud and close state in a per-slot struct, every call taking the slot; `on_new_dev`:
  the hub check first, `drop_unopened` deleted, `list_present` then `reconcile` (which runs `radio_mux_usb_open_set` and
  feeds RELEASE or PLUG per slot); `check_presence` over every channel not open; `heal_lost_unplug` per slot;
  `close_device(p, still_attached)`; a mode change through `radio_mux_usb_admit` (EVICT stores the closed channel off in
  the same commit; otbr/ziggurat answer with a reboot as `APPLY_REBOOT` does today); USB/IP's whole-host claim shown as
  owner `usbip` on every USB channel. The C6 slot is unchanged.
- [ ] **Step 4: Run** `make test-host`, `make test-tools`, `make build-release` → pass. `docs/api.md`: the new fields and
  the `standby` state. **Step 5: Commit** `feat(radio_mux): several USB radios listed, one open`.

### Task 27: Radios page and docs for several USB radios

**Files:** `p4/components/esp_ot_br_server/frontend/static/radios.js`, `radios.html` (vendored: `PATCHES.md`),
`tools/tests/test_radios_page.py`; `docs/radios.md`, `docs/reference/internals.md` (the "one dongle at a time" line),
`docs/development.md` (Task 10 checks)

- [ ] **Step 1: Write the failing tests** (spec branch Radios page): standby row; the "Saving closes <label>" note for
  rcp-proxy; the reboot note for otbr/ziggurat; no note when `usb_open_max` > 1 with a free slot.
- [ ] **Step 2: Run** `make test-tools` → fail. **Step 3: Implement**; docs per spec 3.11 (what the user sees, the rule,
  the deferred list in the reference only).
- [ ] **Step 4: Run** `make test-tools`, `make docs` → pass. **Step 5: Commit** `feat(web): standby radios and switching`.

Task 10 gains: two dongles behind a kit's hub → one open, one standby; switching with rcp-proxy (no reboot) and with
otbr (reboot); unplug the open one → the standby one opens; a hub plugged while a dongle is listed drops nothing.

### Task 10: Part A on-board pass

Boards: both kits, the NANO, the POE-ETH. Lease, re-read `app.version` before each action.

- [ ] First install from the Flash page on each kit and the NANO **without erase**, over the Waveshare factory
  firmware (rev3 and, where a board has it, rev1.3); then a second board with erase.
- [ ] Ethernet up; form a Thread network; Home Assistant sees it; the network diagnostics vendor name is the board id.
- [ ] C6: factory ESP-Hosted detected; installer, then RCP; `radio-fw status`.
- [ ] Kits at the default Full-Speed: a dongle behind the hub and on the direct port, in `otbr`, `ziggurat`,
  `rcp-proxy`; two dongles behind the hub keep their channels across a reboot; USB/IP of a flash drive (note the rate).
- [ ] Several USB radios (spec 3.11): two dongles behind a kit's hub → one open, one standby; switch with rcp-proxy (no
  reboot) and with otbr (reboot); unplug the open one → the standby one opens; a hub plugged in while a dongle is listed
  drops nothing.
  Set `high`, restart: the dongle behind the hub is missing and the Radios page says why.
- [ ] NANO: a dongle on its port in each mode; USB/IP.
- [ ] Self-update from GitHub to the board's own bundle; uploading a POE-ETH bundle is refused (409 `wrong_board`, or
  400 `invalid_bundle` with the "another board" detail when its web image is too large); the running slot is unchanged.
- [ ] Maintenance jumper on a kit and on the NANO (three wires): repair at boot, the radio log; the NANO without wires
  shows the recovery card's "fit the jumper" text.
- [ ] POE-ETH regression: self-update and an upload still work; a dongle on the root port and behind a High-Speed hub
  (dropped, explained) and, after setting `full`, behind it (works); USB/IP on both speeds.
- [ ] POE-ETH Flash page on both chip revisions (v1.3 board `p4-otbr-a`, v3.2 board `p4-otbr-b`): the flash size is
  read and the POE-ETH is offered; Install works.
- [ ] POE-ETH field upgrade: the last release → this build → the last release, once by self-update and once by upload,
  with the maintenance jumper (the C6 base is rewritten once at boot after the upgrade, then stable across a reboot) and
  without it (Status shows the expected base; a `c6_rcp.bin` from this build installs through the old updater).
- [ ] Kits at Full-Speed: unplug and replug the hub's dongle, and end a USB/IP session; the port stays Full-Speed
  (PoC H5; if not, `usb_port` sets the bit again after recovery before this pass closes).
- [ ] Results in `docs/development.md`; commit `docs: part A on-board results`.

## Part B: the NANO-DB with its C5

### Task 11: PoC on the NANO-DB (on board)

Spike branch `spike/nano-db-c5` from the feature branch before the rename; spike code is not merged. Minimal process.

- [ ] **H0:** read and record `espefuse summary` (chip revision, flash encryption, secure boot) and the factory
  ESP-Hosted version (its boot log on P2-22). Flash encryption or secure boot on → stop and revise with the user.
- [ ] **H1:** `c6_rcp` built with `IDF_TARGET=esp32c5` and the C5 pins (SCLK 9, MOSI 10, MISO 8, CS 7, INT 14),
  written with esptool over the header UART, runs spinel over SPI to the P4 at 10 MHz; OpenThread forms a network; the
  transport's reset count does not move across ten C5 resets (INT on USB D+).
- [ ] **H2:** read the factory table (`esptool --chip esp32c5 read-flash 0x8000 0xc00`, decode with
  `gen_esp32part.py`); the ESP-Hosted client with chip id 0x17 sees the factory firmware and OTA-installs a C5 build of
  `c6_installer` (stock slots from that table), which then takes an RCP. This is the planned first install.
- [ ] **H3:** the P4 ROM-flashes the C5 through the jumper wires (P1-12 (P4 GPIO4, RX) to P2-22 (C5 TX), P1-11 (GPIO5, TX) to P2-20 (C5 RX), P1-16 (GPIO22) to P2-24 (C5 IO28)) at 115200 with `ESP32C5_CHIP`, bootloader at 0x2000. Log `PCR_SYSCLK_CONF` (0x60096110) bits 24–30.
- [ ] **H4:** a C5 build of `c6_updater` boots with IO2 held low at reset and takes an RCP; with IO2 released a normal
  boot is unaffected.
- [ ] **Record on the feature branch** (not the spike): H0–H4 pass/fail, the factory version, the C5 factory
  ESP-Hosted slots as H2's partition table shows them, the C5 bootloader size, in `docs/development.md` and the spec's
  section 6. The `RADIO_STOCK_*` constants no longer exist (removed in f9333476: the installer reads the slots from the
  partition table at run time), so instead check the board's slots against the provisional C5 values (0x10000 /
  0x1D0000, 0x1C0000) and, where they differ, update the C5 `STOCK_*` fixture in
  `radio_installer/test_host/main/test_installer_core.c` and the spec 3.7 paragraph on the factory slots. Commit
  `docs: NANO-DB PoC results`. If H2 fails, stop and revise the
  spec (first install over the jumper) with the user before Task 12.

### Task 12: Rename the C6 radio code to `radio_` (no behaviour change)

**Files** (`git mv`, then every reference in CMake, scripts, CI, docs, tests):
`c6_rcp/` → `radio_rcp/`, `c6_updater/` → `radio_updater/`, `c6_installer/` → `radio_installer/` (directories only:
each `project()` stays `c6_rcp`, `c6_updater`, `c6_installer`); `common/c6_board/` → `common/radio_board/`
(`c6_board.h` → `radio_board.h`, `partitions_c6.csv` → `partitions_radio.csv`); `tools/c6_updater_images.cmake` →
`tools/radio_updater_images.cmake`; `p4/main/c6_base_image.h` → `radio_base_image.h`; `c6_base_version.txt` →
`radio_base_version.txt`; `p4/components/c6_hosted` → `radio_hosted` (every `c6_hosted_` symbol → `radio_hosted_`,
`STYLEGUIDE.md` list); `radio_mux/c6_transport.c` → `radio_transport.c` (`c6_transport_*` → `radio_transport_*`);
`builtin_rcp/c6.c` → `radio.c`; `tools/tests/test_c6_layout.py` → `test_radio_layout.py`; Makefile `c6-flash-base` →
`radio-flash-base` (and its `## ` comment). Constants `C6_*` stay until Task 13.

- [ ] **Step 1:** rename and update references; `make lint`, `make test`, `make build-release` → clean, no test changed
  except paths and names.
- [ ] **Step 2: Verify** `git grep -nE 'c6[_-](rcp|updater|installer|board|hosted|transport|base_image|base_version|layout|flash-base)'`
  lists only: release file names (`c6_rcp.bin`, `c6_installer.bin`, `c6-updater-flash.zip`), the `project()` names, the
  `versions.txt` line keys, `docs/superpowers/` history, `CHANGELOG.md`. `tools/package_release.sh` into
  `$SCRATCH/rel` → the C6 release files keep their names.
- [ ] **Step 3: Commit** `refactor: rename the C6 radio code to radio_`.

### Task 13: Radio facts header and per-chip host tests

**Files:**
- Create: `common/radio_board/radio_esp32c6.h`, `common/radio_board/radio_esp32c5.h`; a `test_host_c5/` directory
  next to each `test_host/` that tests chip-dependent code: `p4/components/rcp_sync`, `p4/components/radio_hosted`,
  `p4/components/radio_mux`, `p4/components/builtin_rcp`, `p4/components/device_api`, `p4/components/br_core`,
  `radio_installer`, `radio_updater` (each a project whose `main` reuses the `test_host/main` sources by path and
  defines `OTBR_RADIO_CHIP_ESP32C5=1`)
- Modify: `common/radio_board/radio_board.h`, every user of its constants (`C6_` → `RADIO_`), every existing
  `test_host` project above (define `OTBR_RADIO_CHIP_ESP32C6=1`), `tools/run_host_tests.sh` (find `test_host` and
  `test_host_c5`), `tools/tests/` (a fixture project test)

**Interfaces:** per chip file, exactly: `RADIO_SHORT`, `RADIO_BUILTIN_ID`, `RADIO_LABEL`, `RADIO_CHIP_NAME`,
`RADIO_PIN_SCLK/MOSI/MISO/CS/INT/UPDATE`, `RADIO_LOADER_TARGET` (P4 side only), `RADIO_IMAGE_CHIP_ID` (0x000D /
0x0017), `RADIO_HOSTED_CHIP_ID` (0x0D / 0x17), `RADIO_OTHER_HOSTED_CHIP_ID` and `RADIO_OTHER_LOADER_TARGET` (the other
family, for Task 18), `RADIO_FLASH_BOOTLOADER_OFFSET` (0x0 / 0x2000), `RADIO_STOCK_OTA0_OFFSET`,
`RADIO_STOCK_OTA1_OFFSET`, `RADIO_STOCK_SLOT_SIZE` (C6: 0x10000, 0x190000, 0x180000; C5: the Task 11 values),
`RADIO_ROM_BAUD_CHANGE` (1 / 0). Shared layout constants (`RADIO_FLASH_PTABLE_OFFSET`, `RADIO_OTA_SLOT_SIZE`, the rest
of today's `C6_FLASH_*`) stay in `radio_board.h`. Selection: on an ESP target that is a radio (`CONFIG_IDF_TARGET_ESP32C6`
/ `C5`) by the target; on the P4 and on `linux` by `OTBR_RADIO_CHIP_ESP32C6` / `C5`; neither or both → `#error`.

- [ ] **Step 1: Write the failing tests** (spec branch `radio_board.h`): a `test_host_c5` case in `rcp_sync` asserting
  the C5 values of spec 3.7's table; the C6 `test_host` asserting the C6 values; a tools test building a two-line
  fixture project on the `linux` target that includes `radio_board.h` with neither macro, then with both → both
  builds fail with the `#error` text (skipped when `idf.py` is not on PATH).
- [ ] **Step 2: Run** `make test-host`, `make test-tools` → fail.
- [ ] **Step 3: Implement.** C5 stock-slot values come from Task 11's record; if absent, stop.
- [ ] **Step 4: Run** `make test-host` (every `test_host` and `test_host_c5`), `make test-tools`, `make build-release`
  → pass. Record that the C6 base version changed once (spec 3.7) in the commit message.
- [ ] **Step 5: Commit** `refactor(radio_board): per-chip radio facts and C5 host tests`.

### Task 14: The NANO-DB in the registry; radio builds per chip

**Files:**
- Modify: `p4/targets/targets.json` (NANO-DB: rev3.0, `flash_mb` 16, `esp32c5`, `usb_full_speed` false; `radios`
  gains `esp32c5`), `tools/targets.py`, `tools/build_all.sh`, `tools/radio_updater_images.cmake`,
  `tools/base_version.cmake`, `p4/CMakeLists.txt`, `radio_installer/CMakeLists.txt`, `radio_rcp/CMakeLists.txt`,
  `radio_updater/CMakeLists.txt`, the three radio projects' `sdkconfig.defaults` (drop `CONFIG_IDF_TARGET`);
  tests `test_targets.py`, `test_build_all.py`, `test_base_version.py`, `test_radio_layout.py`
- Create: `p4/targets/boards/ESP32-P4-NANO-WIFI6-DB.defaults` (as the other 16 MB overlays);
  `radio_updater/sdkconfig.defaults.esp32c5` with exactly `CONFIG_BOOTLOADER_LOG_LEVEL_ERROR=y` (and
  `CONFIG_BOOTLOADER_LOG_LEVEL=1`); no other `.esp32c5`/`.esp32c6` files unless Task 11's record names an option

**Interfaces:** `targets.py radio-build <project> <radio_chip>` → `build_dir=` and `sdkconfig=` (esp32c6:
`<project>/build`, `<project>/sdkconfig`; others: `<project>/build_<radio_chip>`, `<project>/sdkconfig_<radio_chip>`;
a `--test` build appends `.test` to the sdkconfig name); `targets.py radio-chips` → each radio chip of a listed
target, once per line. Each radio project's `project()` name is `<short>_rcp` / `<short>_updater` /
`<short>_installer` from `IDF_TARGET`.

- [ ] **Step 1: Write the failing tests** (spec branches `tools/targets.py`, `tools/build_all.sh`,
  `tools/base_version.cmake`, radio layout): NANO-DB listed with rev3.0 only and `esp32c5`; NANO-DB/rev1.3 → exit 2;
  `radio-build` paths for both chips and for `--test`; `radio-chips` → `esp32c6`, `esp32c5`; `--all-targets` builds each
  radio project once per radio chip with `-DIDF_TARGET`, before the P4 targets; `--target
  ESP32-P4-NANO-WIFI6-DB/ESP32-P4-rev3.0` builds the esp32c5 radio projects and that target only; the stale-sdkconfig
  check also looks at `sdkconfig.defaults.<target>`; base version differs by radio chip and is stable for the same
  inputs; radio layout: for each radio chip the bootloader offset (from the radio facts header, read as text) is below
  the partition table offset with room ≥ 0x6000, and the release's `flash_args` puts the bootloader there (no build
  needed).
- [ ] **Step 2: Run** `make test-tools` → fail.
- [ ] **Step 3: Implement.** `radio_updater_images.cmake` stages the updater build of `OTBR_RADIO_CHIP`;
  `base_version.cmake` hashes the radio chip and its `sdkconfig.defaults.<target>`.
- [ ] **Step 4: Run** `make test-tools`, `make build-release` → every target and both radio chips build; ESP-IDF's
  bootloader size check passes for the C5; the NANO-DB's `radio_base_version.txt` differs from the kits'.
- [ ] **Step 5: Commit** `feat(build): the NANO-WIFI6-DB; radio projects per radio chip`.

### Task 15: P4 radio paths for the C5

**Files:** `p4/components/rcp_sync/` (`rom_plan.h`, `rom_plan.c`, `rom_flash.c`, `sync.c`, `include/rcp_sync.h`),
`p4/components/radio_hosted/` (`hosted_frame.h`, `hosted_session.c`), `radio_installer/main/installer_core.h`,
`installer_core.c`, `p4/components/device_api/json_err.c`; tests in `rcp_sync/test_host{,_c5}/main/test_rom_plan.c`,
`test_rcp_sync.c`, `radio_hosted/test_host{,_c5}/main/test_session.c`, `radio_installer/test_host{,_c5}/main/`,
`device_api/test_host/main/` (json_err)

**Interfaces:** `esp_err_t rcp_sync_rom_target_check(int found, int expected)` in `rom_plan.h` (pure; `ESP_OK` or
`ESP_ERR_NOT_SUPPORTED`, logging both chips); `rom_flash.c` calls it with `RADIO_LOADER_TARGET`.
`RCP_SYNC_ERR_WRONG_CHIP` in `rcp_sync.h` (next free code in its range) → 400 `wrong_radio_chip`, detail
`"the image is for another radio chip"`.

- [ ] **Step 1: Write the failing tests** (spec branches `rom_plan`, `rcp_sync_rom_target_check`, `rcp_sync image
  check`, `radio_hosted session`, `radio_installer core`, `device_api`): C5 plan writes the bootloader at 0x2000 and the
  table at 0x8000, nothing at ota_0 or after; C6 plan unchanged; target check: same → `ESP_OK`, other →
  `ESP_ERR_NOT_SUPPORTED` with both chip names logged; RCP image with the radio's header chip id (bytes 12–13) →
  accepted; with the other's → `RCP_SYNC_ERR_WRONG_CHIP` before the first frame; installer image of the other chip →
  the same; C5 session: 0x17 → present, 0x0D → not present; C6 session: 0x17 → not present; C5 installer: C5 stock
  slots, bootloader at 0x2000; json_err: `RCP_SYNC_ERR_WRONG_CHIP` → 400 `wrong_radio_chip`.
- [ ] **Step 2: Run** the listed host test projects → fail.
- [ ] **Step 3: Implement** from the radio facts; ROM recovery changes baud only when `RADIO_ROM_BAUD_CHANGE` is 1.
- [ ] **Step 4: Run** → pass. **Step 5: Commit** `feat(radio): ROM recovery, image checks and ESP-Hosted for the C5`.

### Task 16: Ids, labels, API and versions.txt

**Files:** `radio_mux/include/radio_mux_core.h`, `br_core/mode_fsm.h`, `radio_mux/orch.c`, `builtin_rcp/radio.c`,
`radio_mux/mux_nvs.c`, `device_api/update_json.c` (and a pure asset-name helper there), `device_api/device_api.c`,
`device_api/json_err.c` (`c6_busy` and the "upload c6_rcp.bin" details), `self_update/self_update_core.c`; tests in
`radio_mux/test_host{,_c5}/main/test_registry.c`, `br_core/test_host{,_c5}`, `device_api/test_host{,_c5}`,
`self_update/test_host`; `docs/api.md`

**Interfaces:** `const char *device_api_radio_asset(const char *role)` in `update_json.c` → `RADIO_SHORT "_" role
".bin"` (`role` is `"rcp"` or `"installer"`); `device_api.c` and `INSTALLER_FILE` use it. `versions.txt` parser:
`self_update_parse_versions` takes the radio short name and reads `<short>_rcp:` and `<short> base:` lines.

- [ ] **Step 1: Write the failing tests** (spec branches ids, `device_api`, `self_update versions.txt`): C5 build: built-in
  channel `builtin-c5`, chip `esp32c5`, label `ESP32-C5 (built-in)`, NVS key `c6`; `mode_fsm` treats `builtin-c5` as
  built-in; C6 build unchanged; `GET /device/update` JSON has `radio_chip`; asset helper → `c5_rcp.bin` /
  `c5_installer.bin` on C5, `c6_rcp.bin` / `c6_installer.bin` on C6; `c6_busy` detail says "the built-in radio";
  versions.txt with c6 and c5 lines → each chip takes its own; with c6 lines only → C6 as today, C5 reports the RCP
  version unknown, not different; a release-shaped versions.txt with both chips ≤ 1024 bytes.
- [ ] **Step 2: Run** → fail. **Step 3: Implement.** **Step 4: Run** → pass.
- [ ] **Step 5: Commit** `feat(api): radio chip ids, files and versions`.

### Task 17: Release files

**Files:** `tools/package_release.sh`, `tools/flash_manifest.py`, `tools/image_sizes.py` (`package_release.sh` also writes `versions.txt`), `Makefile` (`radio-flash-base` takes `RADIO_CHIP`, default `esp32c6`, for
`--chip` and the bootloader offset; `radio` and `clean` use `targets.py radio-build`; `docs-firmware` downloads `c5_*`
too; every changed target keeps its `## ` comment), `.github/workflows/build.yml`; tests
`test_package_release.py`, `test_flash_manifest.py`, `test_image_sizes.py`

- [ ] **Step 1: Write the failing tests** (spec branches `tools/package_release.sh`, `tools/flash_manifest.py`): the
  release has the three C6 files with today's names and `c5_rcp.bin`, `c5_installer.bin`, `c5-updater-flash.zip`; the
  C5 zip's `flash_args` has the bootloader at 0x2000; `versions.txt` has the c5 lines after the c6 ones; the manifest
  writes `firmware/c6/`, `firmware/c5/` and a `radios` object keyed by radio chip; image sizes reports both radios'
  images.
- [ ] **Step 2: Run** `make test-tools` → fail. **Step 3: Implement**; CI builds every radio chip and lists the C5
  files in the release notes.
- [ ] **Step 4: Run** `make test-tools`, `make build-release`, `tools/package_release.sh` into `$SCRATCH/rel` → the six
  radio files present. **Step 5: Commit** `feat(release): C5 radio files`.

### Task 18: Wrong radio chip on the board

**Files:** `p4/components/builtin_rcp/builtin_rcp_core.c` (pure verdict), `builtin_rcp/radio.c`,
`radio_hosted/hosted_session.c` (report the chip id it saw), `rcp_sync/rom_flash.c` (report the loader target it saw),
`device_api` status JSON; tests `builtin_rcp/test_host{,_c5}/main/test_builtin_rcp.c`; `status.js` text and its page
test

**Interfaces:** `bool builtin_rcp_wrong_family(int hosted_chip_id, int loader_target)` (pure; -1 = not seen) → true
when either equals `RADIO_OTHER_HOSTED_CHIP_ID` / `RADIO_OTHER_LOADER_TARGET`. Status JSON field
`radio_wrong_chip: "esp32c5"` (the chip found) or absent.

- [ ] **Step 1: Write the failing tests** (spec branch `radio chip mismatch`, Review Focus 4): C6 build, hosted id 0x17
  → true; loader target C5 → true; own ids → false; nothing seen → false; C5 build mirrored. Status page with
  `radio_wrong_chip` shows "This firmware is for a board with an ESP32-C6; this board has an ESP32-C5. Install the
  right board's firmware from the Flash page." (chips swapped on the C5 build).
- [ ] **Step 2: Run** → fail. **Step 3: Implement.** **Step 4: Run** → pass.
- [ ] **Step 5: Commit** `feat(radio): say when the firmware is for the other radio chip`.

### Task 19: Web UI by radio chip

**Files:** `p4/components/esp_ot_br_server/frontend/static/status.js`, `firmware.js`, `device_common.js`,
`frontend/index.html`, `frontend/firmware.html`; tests `test_status_page.py`, `test_firmware_page.py`,
`test_radios_page.py`, `device_pages_harness.js`

- [ ] **Step 1: Write the failing tests** (spec branch web UI): with `radio_chip` `esp32c5` the Radios card names
  `ESP32-C5 (built-in)` (from `/device/channels`), the Firmware page and hints name `c5_rcp.bin` / `c5_installer.bin`;
  with `esp32c6` every existing test passes unchanged.
- [ ] **Step 2: Run** `make test-tools` → fail. **Step 3: Implement.** **Step 4: Run** → pass.
- [ ] **Step 5: Commit** `feat(web): radio label and files by chip`.

### Task 20: The flasher's radio

**Files:** `docs/assets/flasher.js`, `docs/overrides/flash.html`, `tools/tests/flash_page_harness.js`,
`tools/tests/test_flash_page.py`

- [ ] **Step 1: Write the failing tests** (spec branch flasher after install, Review Focus 4): v3 + 16 MB offers the
  NANO-DB too, naming its radio ESP32-C5; after install on the NANO-DB the radio step loads `firmware/c5/` from the
  `radios` index entry for `esp32c5`, on a C6 board `firmware/c6/`; a radio step that finds no radio shows "check the
  board name printed on the PCB" and points to installing that board's firmware.
- [ ] **Step 2: Run** `make test-tools` → fail. **Step 3: Implement.** **Step 4: Run** → pass.
- [ ] **Step 5: Commit** `feat(flasher): radio files by chip`.

### Task 21: Docs for the NANO-DB

**Files:** `README.md`, `docs/first-install.md`, `docs/radios.md`, `docs/updates.md`, `docs/flash.md`,
`docs/maintenance-jumper.md`, `docs/api.md`, `docs/reference/internals.md`, `docs/development.md`

- [ ] **Step 1: Write** spec 3.10's NANO-DB items: the board with its C5 in "Supported boards"; `docs/radios.md` (C6 or
  C5 by board); `c5_*` files and which board takes which (`updates.md`, `flash.md`); jumper wiring (
  P1-12 (P4 GPIO4, RX) to P2-22 (C5 TX), P1-11 (GPIO5, TX) to P2-20 (C5 RX), P1-16 (GPIO22) to P2-24 (C5 IO28)); `radio_chip`, `builtin-c5`, `wrong_radio_chip`, the wrong-chip status
  in `api.md`; the radio facts and the C5 base in the reference; the Task 23 and 24 checklists in `development.md`.
- [ ] **Step 2: Run** `make lint`, `make docs` → clean. **Step 3: Commit** `docs: the NANO-WIFI6-DB`.

### Task 22: Part B review

- [ ] **Step 1:** whole-branch review of Tasks 12–21 against spec 3.5 and 3.7–3.10.
- [ ] **Step 2:** each finding: failing test, fix, passing test, commit. Spec changes go to the user first.
- [ ] **Step 3:** `make lint`, `make test`, `make build-release` → clean.

### Task 23: Part B on-board pass

- [ ] NANO-DB: first install from the Flash page without erase over the factory firmware; the radio step loads the C5
  files; the Updates card hands the factory C5 over to `c5_installer.bin`, then `c5_rcp.bin`; Ethernet, a Thread
  network on `builtin-c5`, Home Assistant, a Thread device joins; Zigbee on the C5 with a dongle beside it in `otbr`,
  `rcp-proxy`, USB/IP; uploading `c6_rcp.bin` → 400 `wrong_radio_chip`; jumper repair at boot (bootloader at 0x2000)
  and the radio log; self-update to its own bundle; a kit bundle refused (`wrong_board` or the "another board" web
  detail).
- [ ] Wrong pick: flash a NANO image on the NANO-DB from the Flash page → the radio step and the Status page give the
  "other radio chip" advice; reflash the right image.
- [ ] Field upgrade on a POE-ETH: install the latest release before this branch, then update to this build — once with
  the jumper (C6 base rewritten once at boot, then stable across a reboot), once without (Status shows the expected
  base; `c6_rcp.bin` from this build installs through the old updater).
- [ ] A C6 kit on the same build: `builtin-c6`, ROM recovery, the factory handover as before.
- [ ] Results in `docs/development.md`; commit `docs: part B on-board results`.

### Task 24: Soak test

Thresholds are fixed before the start and recorded in `docs/development.md`; a miss is a bug for
`superpowers:systematic-debugging`, not a retry.

- [ ] **Setup:** all five boards on this build, each running a Thread network with at least one real device; where a
  board has a USB radio, Zigbee on it. Thread key rotation time set to 1 hour on every network. The NANO-DB and the
  C6 baseline board (a kit) run on different Thread channels, never 11, 15 or 25 (`rf-channel-rule`); the user picks
  the second channel at the start. Load: the REST poller and a `/metrics` scrape every 15 s on every board.
- [ ] **Run:** 72 hours; at 24 h one self-update and reboot on every board; at 48 h a hot-plug of the hub dongle on one
  kit. The NANO-DB and the baseline kit continue to 7 days.
- [ ] **Record per board:** RCP resets, spinel errors, SPI transport retries and CRC errors, radio channel faults,
  Thread partition changes, ping loss to a Thread device (one ping every 10 s), heap and PSRAM free over time (slope
  from hourly samples), C5/C6 temperature, reboots and core dumps.
- [ ] **Pass:** no reboot or core dump outside the planned one; no unrecovered radio fault; RCP resets 0; spinel
  errors ≤ 10 per day; ping loss ≤ 1 % outside the update window; free heap at 72 h within 2 % of 24 h (no downward
  trend); the NANO-DB within these limits and its ping loss no more than 0.5 percentage points above the baseline kit.
- [ ] Results in `docs/development.md`; commit `docs: soak results`.
