# More P4 boards: design

**Status:** approved 2026-11-15; revision 2 the same day after a four-reviewer pass on the plan (sections 3.3–3.5,
3.7–3.9, 4, 5 and 6 changed). Nothing implemented.

**Goal:** run this firmware on four more Waveshare ESP32-P4 boards:

- ESP32-P4-WIFI6-DEV-KIT (<https://docs.waveshare.com/ESP32-P4-WIFI6-DEV-KIT>)
- ESP32-P4-Module-DEV-KIT (<https://docs.waveshare.com/ESP32-P4-Module-DEV-KIT>)
- ESP32-P4-NANO (<https://docs.waveshare.com/ESP32-P4-NANO>), called **NANO** below
- ESP32-P4-NANO-WIFI6-DB (<https://docs.waveshare.com/ESP32-P4-NANO-WIFI6-DB>), called **NANO-DB** below

The DEV-KIT, the Module-DEV-KIT and the NANO carry a C6 and are "the C6 boards" with the POE-ETH; the NANO-DB carries
an ESP32-C5.

It builds on the firmware target model of issue 53 (`docs/superpowers/plans/2026-11-11-p4-rev3-builds.md`): a target is
a `board_id` and a `chip_id`, listed in `p4/targets/targets.json`. That plan left two things "until a second board
exists": per-board pin files and a `board_id` check on updates. This spec decides both.

**Styleguide:** `STYLEGUIDE.md` (astyle and ruff via `make lint`, `snake_case` with component prefixes, `esp_err_t` with
`ESP_RETURN_ON_ERROR`, fixed hardware facts as header constants rather than Kconfig, host tests in `<component>/test_host/`
named `"<scenario>: <effect>"`, tools tests in `tools/tests/`, every routine task through the `Makefile`, docs split
into guides and reference). Every step below follows it.

## 1. What the research found

Each board was researched from its schematic, docs, FAQ and vendor BSP. The working files are in the session scratchpad
and are not part of the repo. Tags: **S** = read from the schematic or BSP, **D** = docs text, **I** = inferred.

| | POE-ETH (today) | WIFI6-DEV-KIT | Module-DEV-KIT | NANO-WIFI6-DB |
|---|---|---|---|---|
| P4 | NRW32, v1.3 or v3.x | NRW32X; board Rev1.1 = v1.3, Rev1.2 = v3.1 (D) | NRW32(X), module; likely v3.x, older v1.x possible (I) | NRW32X; wired for v3.x only (VDD_HP_1, S) |
| P4 flash | 32 MB | **16 MB** GD25Q128 (S) | **16 MB** (D) | **16 MB** GD25Q128 (S) |
| PSRAM | 32 MB | 32 MB | 32 MB | 32 MB |
| Ethernet | IP101GRI, RMII, clock in on 50 | same pins, PHY addr 1, clock in on 50 (S) | same (S) | same (S) |
| PoE | on board | header for an add-on module (S) | header for an add-on module (S) | header; module only in KIT-B/C/D (D) |
| Radio | C6 | **C6FH8**, 8 MB (S) | **C6FH8** in the module (S) | **ESP32-C5-MINI-1U** (S) |
| P4 ↔ radio SDIO | 18/19/14/15/16/17 | same P4 and C6 pins (S) | same (S) | same P4 pins; **C5 pins differ** (S) |
| Radio reset / UPDATE | P4 54 → CHIP_PU, P4 6 → C6 IO2 | same (S) | same (S) | P4 54 → EN, P4 6 → C5 IO2 (S) |
| Radio UART0 + boot | header H7 | 4-pin P2: C6 TX, RX, GND, IO9 (S) | SH1.0 P2: same signals (S) | header P2-20/22/24: C5 RX, TX, **IO28** (S) |
| Jumper P4 side (4, 5, 22) | on header | on 40-pin header (S) | on 40-pin header (S) | on header P1 (S) |
| USB host | one USB-A, direct | HS OTG via jumper-set switch: **CH334F hub** (3 ports) or one direct port; VBUS always on (S) | same as DEV-KIT (S) | one USB-A, direct; VBUS always on (S) |
| Pin clashes | | none: SD 39–45, I2S 9–13, I2C 7/8, amp 53 (S) | none (S) | none (S) |

The C5 SDIO pins on the NANO-WIFI6-DB: CLK IO9, CMD IO10, D0 IO8, D1 IO7, D2 IO14, D3 IO13 (S). For our SPI link that is
SCLK 9, MOSI 10, MISO 8, CS 7, INT 14, UPDATE 2 (I).

### ESP32-C5 facts

From the C5 and MINI-1U datasheets, ESP-IDF v6.1 (`~/esp/esp-idf-v6.1`), esptool 5.6 and esp-hosted-mcu. Tags as above;
**C** = confirmed in a datasheet or source.

- **802.15.4 and the RCP:** `SOC_IEEE802154_SUPPORTED` is 1 for the C5, `examples/openthread/ot_rcp` lists the C5, and
  the SPI spinel transport (`OPENTHREAD_RCP_SPI`) builds for it (C). Espressif's CI runs the RCP only on the H2 and C6,
  so the C5 RCP is built but not run there (C). Sleep is not supported on the C5 yet (C); an RCP does not sleep.
- **Revisions:** v1.0 and v1.2 ship; IDF v6.1 defaults to minimum v1.0 (C). v0.x has no SDIO slave (C).
- **Strapping pins:** GPIO2, 3, 7, 25, 26, 27, 28. GPIO28 low (with GPIO27 high) is download mode; GPIO27 and 28
  have weak pull-ups (C). GPIO2 (our UPDATE line) only sets the ROM's crystal assumption in download boot 1, which
  needs GPIO27 low; the board pulls GPIO27 up, so the P4 driving GPIO2 at reset does not change the boot (C/I).
  GPIO7 (our CS, pulled up) is ignored unless an eFuse enables JTAG selection (C).
- **Our SPI pins** go through the GPIO matrix, not the IO_MUX (C). None is a flash, PSRAM or JTAG pin; GPIO14 (INT) is
  USB D+, driven by USB-Serial-JTAG until the app takes it (C), so INT may glitch before the RCP starts (I).
- **ROM loader:** chip id 23 (0x17), read through GET_SECURITY_INFO rather than a magic value; the same 0x17 is the
  image header's chip id (C). **The second-stage bootloader sits at 0x2000**, not 0x0 as on the C6 (C). ROM baud
  115200; on 48 MHz-crystal parts esptool scales a baud change by 40/48 (C).
- **MINI-1U variants:** N4 (4 MB flash, no PSRAM) and N8R2 (8 MB + 2 MB PSRAM) (C). Either fits our 4 MB radio layout.
- **ESP-Hosted:** the C5 is a supported slave since esp-hosted-mcu 2.8 (C); the slave accepts an OTA of any valid C5
  app that fits its OTA slot (C/I). The chip id it reports is 0x17 (the C6 reports 0x0D) (C). The factory image's
  version and partition layout are not published.

### ESP32-P4-NANO

Researched later the same day from its one schematic (dated 2024-10-25, no revision number), BSP, docs and FAQ.

- **Same as the POE-ETH (S):** Ethernet (IP101GRI, all pins, clock in on 50, PHY address 1), all six P4 ↔ C6 SDIO
  lines, P4 54 → C6 CHIP_PU and P4 6 → C6 IO2 (through 0R), one USB-A on the HS port with VBUS always on. No pin
  clashes (SD 39–45, I2S 9–13, I2C 7/8, amp 53).
- **Different:** 16 MB flash (GD25Q128, S); C6 is an ESP32-C6-MINI-1-N4, 4 MB flash (S); PoE through an add-on module
  on a header (S, module in KIT-B/C/D); P4 pin 54 is laid out for v1.x with an unfitted strap for v3 (S), and
  Waveshare keeps both v1.3 and v3 build profiles (D), so both chip families are possible.
- **Maintenance jumper:** not wired on the board. Three dupont wires do it: P4 GPIO 5 / 4 / 22 on P1-11 / P1-12 /
  P1-16 to C6 TX / RX / IO9 on P2-22 / P2-20 / P2-24 (S; the FAQ uses the same C6 pins to flash it). The firmware
  already detects the jumper by the C6 ROM banner, so an unwired board just has no recovery, as an unwired POE-ETH.
  P2-12 and P2-13 carry P4 GPIO 6 and 54 (the C6 control lines); nothing must be wired to them.
- **Factory C6 firmware:** not named; ESP-Hosted over SDIO like the others (I).

To this firmware the NANO is a C6 board with 16 MB flash and no hub: a part A board.

### Consequences

1. **All P4 pins are the same on all five boards.** `p4/main/board.h` stays one file. Per-board pin files are still not
   needed; the board overlay only carries what differs (flash size, partition table, USB hub support).
2. **16 MB flash** on all four new boards. Today's table needs about 21 MB (1 MB + 2 × 8 MB app + 2 × 2 MB web).
3. **The two DEV-KITs are the same board as far as this firmware is concerned**: same pins, same C6, same flash, same
   USB hub. They differ only in name, form factor and header pinout (which matters for the maintenance-jumper guide).
4. **The NANO-WIFI6-DB's built-in radio is an ESP32-C5**, and it is supported as a built-in radio like the C6:
   Thread RCP, Zigbee, the updater and installer, ROM recovery through the maintenance jumper, and the factory
   ESP-Hosted handover. That makes the **radio chip** a fact of the board, alongside the P4 revision (section 3.7).

## 2. Scope

One plan, in two parts:

- **Part A: the C6 boards (the two DEV-KITs and the NANO).** New board ids, a 16 MB partition table, USB hub support, a board check on updates,
  the flasher picking by flash size, docs.
- **Part B: the NANO-WIFI6-DB with its C5.** A PoC on the board first, then the `c6_*` → `radio_*` rename, then the
  radio chip as a board fact through the registry, the radio builds, the radio facts header, ROM recovery, the ESP-Hosted handover, the API ids, the
  release files, the web UI, the flasher and the docs. It reuses part A's 16 MB layout and board check.

Out of scope:

- Wi-Fi on the C5 (or the C6): the radio runs 802.15.4 only, as today.
- PoE add-on modules: nothing to do in firmware.

## 3. Design

### 3.1 Targets

New board ids (they contain no `_`):

| board_id | name | chips | radio_chip |
|---|---|---|---|
| `ESP32-P4-WIFI6-DEV-KIT` | Waveshare ESP32-P4-WIFI6-DEV-KIT | `ESP32-P4-rev1.3`, `ESP32-P4-rev3.0` | `esp32c6` |
| `ESP32-P4-Module-DEV-KIT` | Waveshare ESP32-P4-Module-DEV-KIT | `ESP32-P4-rev1.3`, `ESP32-P4-rev3.0` | `esp32c6` |
| `ESP32-P4-NANO` | Waveshare ESP32-P4-NANO | `ESP32-P4-rev1.3`, `ESP32-P4-rev3.0` | `esp32c6` |
| `ESP32-P4-NANO-WIFI6-DB` | Waveshare ESP32-P4-NANO-WIFI6-DB | `ESP32-P4-rev3.0` | `esp32c5` |

Both chip families are listed for both kits and the NANO: the DEV-KIT shipped v1.3 on board Rev1.1, Module-DEV-KIT
stock may still hold v1.x, and the NANO's schematic is a v1.x layout with a v3 option. The NANO-DB is wired for v3.x only. The default target stays `ESP32-P4-WIFI6-POE-ETH` /
`ESP32-P4-rev1.3`; the POE-ETH's `radio_chip` is `esp32c6`.

Each board entry in `targets.json` gains `flash_mb` (32 for the POE-ETH, 16 for the others) and `radio_chip` (an
ESP-IDF target name, listed in a new top-level `radios` table with its short name: `esp32c6` → `c6`,
`esp32c5` → `c5`). `tools/targets.py` checks that the board overlay's `CONFIG_ESPTOOLPY_FLASHSIZE_<n>MB` agrees with
`flash_mb`, the same way the chip overlay must agree with the revision range, and that `radio_chip` is in `radios`.

Boards with the same layout share one overlay content but keep their own file, `p4/targets/boards/<board_id>.defaults`,
as today: the registry resolves overlays by id.

### 3.2 Flash layout for 16 MB

New file `p4/partitions_16mb.csv`, selected by the four new boards' overlays through
`CONFIG_PARTITION_TABLE_CUSTOM_FILENAME`. `p4/partitions.csv` stays the 32 MB table and the POE-ETH default.

| Name | Type | Offset | Size |
|---|---|---|---|
| nvs | data/nvs | 0x9000 | 64K |
| otadata | data/ota | | 8K |
| coredump | data/coredump | | 128K |
| ota_0 | app | 0x100000 | 6M |
| ota_1 | app | | 6M |
| web_0 | data/spiffs | | 1M |
| web_1 | data/spiffs | | 1M |
| (free) | | 0xF00000 | 1M |

Sizes: today's app is 2.6 MB (`p4.bin` 0x298c30, built 2026-11-15), so a 6 MB slot leaves about 2.3× room. The packed web UI is about 0.2 MB
compressed, so 1 MB leaves about 5× room. The partition names stay the same, so the code that finds partitions by
name and subtype (`device_api`, `self_update`, `esp_br_http_ota`, the pytest SPIFFS helper) needs no change. The
1 MB at the end stays unallocated, as on the 32 MB layout.

`tools/image_sizes.py` reads a build's own partition table but today collects only `<project>/build`; it learns to
collect every target's build and every radio chip's build through `tools/targets.py`, so the 16 MB limits and the C5
images are reported.

### 3.3 USB hubs and the USB port speed

On both kits jumper H3 puts the P4's one HS port either behind a CH334F hub (3 USB-A ports) or on one direct USB-A
port, never both. `CONFIG_USB_HOST_HUBS_SUPPORTED` is on for every board (measured: +30 176 B of app image, +24 B of
internal RAM; no task; heap per attached hub only).

**The catch (found in review, 2026-11-15):** the USB host stack (espressif/usb 1.6.0, `src/hub.c:408`) has no
transaction translator, so behind a High-Speed hub every Full-Speed or Low-Speed device is dropped ("transaction
translator (TT) is not supported"). Every radio dongle is Full-Speed.

**The fix: a USB port speed setting** (decided 2026-11-15). With Full-Speed set, the P4's controller never negotiates
High-Speed (the DWC core's HCFG.FSLSSupp bit), a hub then runs at Full-Speed, and Full-Speed devices behind it work.
espressif/usb exposes this as `usb_host_config_t.fsls_only`, but only with an ESP-IDF HAL newer than v6.1; on v6.1 it
returns `ESP_ERR_NOT_SUPPORTED`. So the firmware does it itself: it installs the USB host with the root port unpowered
(`root_port_unpowered`), sets the bit through ESP-IDF's LL call `usb_dwc_ll_hcfg_set_fsls_supp_only`, then powers the
root port. A PoC on a kit proves it before the design is built on it (plan Task 1). When the project moves to an IDF
with the HAL support, the setting maps to `fsls_only` instead.

- **Values:** `high` (High-Speed allowed, today's behaviour) and `full` (Full-Speed only). Stored in NVS; unset means
  the board default, a new board fact `usb_full_speed` in `targets.json` (true for the two kits, false elsewhere).
- **Applies** at the next USB host start, which is the next restart (the port's owner, the radio mux or USB/IP,
  installs the USB host once at boot). Both owners install through one shared helper, so both honour it.
- **Cost of `full`:** everything on the port runs at 12 Mbit/s; USB/IP of High-Speed devices (flash drives) is slower.
  Radios are Full-Speed anyway.
- **API:** `GET /device/usb` gives `{"speed": "full"|"high", "default": ..., "active": ..., "hub": bool}` (`active` is
  what the running USB host uses; `hub` is whether a hub is attached). `PUT /device/usb` with `{"speed": ...}` stores
  it and answers `{"restart_required": true}` when it differs from `active`. An unknown value is 400
  `invalid_request`.
- **UI:** a "USB port speed" control on the Radios page with the cost in one line and a restart button when needed.
  When `hub` is true and `active` is `high`, the page says that radios behind a hub need Full-Speed.
- **USB/IP and hubs:** a USB/IP session ends by power-cycling the root port, which also drops every device behind a
  hub, including the radio mux's dongle. USB/IP already refuses to export a hub (`usbip/core.c`). The USB host users
  are audited for this and the other hub cases (plan Tasks 1 and 6).

**PoC results (plan Task 1, 2026-12-02, details in `docs/development.md`):** Full-Speed works behind the CH334F (H2):
a dongle behind the hub runs `otbr`. These points contradict or extend the design above:

- On the bench Module-DEV-KIT, H3's cap on DEVICE selects the hub and HOST (or no cap) the direct port. The docs and
  the Radios page name the ports, not the silkscreen words.
- A hub never reaches the USB host's clients as `NEW_DEV` (espressif/usb `usb_host.c:380` keeps it for the hub driver),
  so `hub` cannot come from `NEW_DEV`; it stays `false` today. The hub is in `usb_host_device_addr_list_fill`'s list.
- After a USB/IP session ends, the root port comes back at High-Speed: `usb_port` must set FSLSSupp again after every
  root port recovery, not only at install.
- A hub whose interrupt endpoint fails without a root port disconnect stays in `wait device removal` until a
  restart; a root port power cycle clears it.
- A USB radio replugged while it ran `otbr` leaves Thread in `RADIO_FAULT` until the mode is applied again.
- The vendored CDC driver aborts when a device vanishes during an open (`cdc_acm_host.c:265`).

### 3.4 Board check on updates

Today a wrong-chip bundle is refused through the image's revision range; a bundle for another board with the same
chip would be accepted. With five boards on one P4 chip, and two radio chips among them, the board must be checked.

**Mechanism:** each P4 app image carries a custom app descriptor in ESP-IDF's `.rodata_custom_desc` section, which
lands right after `esp_app_desc_t`, at offset 0x120 of the image (24-byte image header, 8-byte segment header, 256-byte
`esp_app_desc_t`). The section is not `KEEP` in the linker script, so the symbol is kept with a `-u <symbol>` link
option, as ESP-IDF's app image format docs require. The descriptor holds a magic, a format version, the `board_id`
(`OTBR_BOARD_ID`) and the `radio_chip`. The bundle format does not change, so older firmware still installs new
bundles from GitHub (it downloads only `<board_id>_<chip_id>.ota`).

**Where:** a new component `board_desc` (prefix `board_desc_`) holds the descriptor type and
`board_desc_check(image_head, len, board_id)`. The spec first put it in `self_update`; both install paths (the GitHub
self-update and the upload, `POST /device/ota`) run through the vendored `esp_br_http_ota` stream, which must not
depend on `self_update`. The stream gains one hook, `app_check`, called once the app's first bytes up to the
descriptor's end have arrived and before the app slot is opened (listed in `PATCHES.md`).

**Rules:**

- The image head must be an app image (magic 0xE9) with an app description (`ESP_APP_DESC_MAGIC_WORD`); otherwise
  the bundle is invalid (`invalid_bundle`), whatever the board.
- An image without the descriptor magic is a release from before this change. All of those are POE-ETH builds, so
  it is accepted only on the POE-ETH.
- **Forward compatibility:** any format ≥ 1 is read through the format-1 prefix (magic, format, `board_id` at the
  same offsets); later formats may only append. A format that cannot keep the prefix needs a bridge release first.
- An app shorter than the descriptor's end is invalid (`invalid_bundle`).
- A mismatch is 409 `wrong_board`, on both paths; the refusal is logged with both board ids.

**What the check cannot stop:** the bundle streams the web image before the app. A bundle for another board whose
web image is larger than this board's web slot (a 32 MB board's bundle on a 16 MB board) fails at the web step; that
error says the web image does not fit and asks whether the bundle is for another board. A same-size bundle for another
board rewrites the inactive web slot before the app check refuses it; the running slot pair is untouched.

`tools/make_bundle.py --inspect` prints the descriptor's `board_id` and `radio_chip`.

### 3.5 Flasher

`docs/assets/flasher.js` already narrows targets by the chip revision it reads and asks for the board when several
remain. It now also reads the flash size (esptool-js reads the flash ID) and drops boards whose `flash_mb` differs;
an unreadable flash ID is reported like an unknown revision (no Install, board reset, port released). The manifest
that `tools/flash_manifest.py` writes carries `flash_mb` and `radio_chip` per board. For a v3 chip with 16 MB flash
four boards remain (three with a v1 chip), and the page asks which one; each choice names its radio ("ESP32-C6" or
"ESP32-C5"). The page's texts live in `docs/overrides/flash.html` as well as `flasher.js`.

**A wrong pick.** Picking the wrong C6 board with 16 MB is harmless (the images behave the same). Picking a C6 image
on the NANO-DB, or the reverse, gives a board whose built-in radio never answers, and the board check does not help:
the running image names the wrongly picked board, so self-update keeps fetching that board's bundle. So the firmware
detects it: when the built-in radio turns out to be the other chip family (ESP-Hosted reports the other chip id, or
the ROM loader reports the other target), the radio's status says "this firmware is for a board with an ESP32-C6; this
board has an ESP32-C5: install the right board's firmware from the Flash page" (and the reverse). The flasher's radio
step shows the same advice when it finds no radio, together with "check the board name printed on the PCB".

After the install, the radio step loads the radio files of the board's `radio_chip`.

### 3.6 Board name in the firmware

`OPENTHREAD_CONFIG_NET_DIAG_VENDOR_NAME` in `p4/main/esp_ot_custom_config.h` is hard-coded to the POE-ETH. It becomes
`OTBR_BOARD_ID` (all ids fit the 32-character limit). The `board.h` header comment says which boards it covers and
that their P4 pins were checked equal from the schematics.

### 3.7 The radio chip as a board fact

`tools/target.cmake` passes, besides the ids, `OTBR_RADIO_CHIP` (the string, e.g. `"esp32c5"`) and one of
`OTBR_RADIO_CHIP_ESP32C6` / `OTBR_RADIO_CHIP_ESP32C5` (= 1) for `#if`. The configure step fails without a radio chip.
It comes from the registry with the board id, not from Kconfig, like the other board facts.

**Rename.** Everything C6-named that now serves both chips is renamed to `radio_` (decided 2026-11-15), as its own
step before any behaviour change:

| Today | After |
|---|---|
| `c6_rcp/`, `c6_updater/`, `c6_installer/` (project directories) | `radio_rcp/`, `radio_updater/`, `radio_installer/` |
| `common/c6_board/`, `partitions_c6.csv` | `common/radio_board/`, `partitions_radio.csv` |
| `tools/c6_updater_images.cmake`, `p4/main/c6_base_image.h`, `c6_base_version.txt` | `tools/radio_updater_images.cmake`, `p4/main/radio_base_image.h`, `radio_base_version.txt` |
| `p4/components/c6_hosted` (prefix `c6_hosted_`) | `p4/components/radio_hosted` (prefix `radio_hosted_`, in `STYLEGUIDE.md`) |
| `radio_mux/c6_transport.c`, `builtin_rcp/c6.c` | `radio_mux/radio_transport.c`, `builtin_rcp/radio.c` |
| `tools/tests/test_c6_layout.py`, Makefile targets `c6-*` | `test_radio_layout.py`, `radio-*` |

What keeps its name, because boards in the field or API clients depend on it: the C6 release files (`c6_rcp.bin`,
`c6_installer.bin`, `c6-updater-flash.zip`), the channel id `builtin-c6`, the error code `c6_busy`, the NVS key `c6`,
and **the app project names**: the directories are `radio_*`, but each build's `project()` name is the radio's short
name plus the role (`c6_rcp`, `c6_updater`, `c6_installer`; `c5_rcp`, `c5_updater`, `c5_installer`). P4 firmware in
the field recognises an installer only by the project name `c6_installer` (`rcp_sync.h`), so renaming the app would
make older firmware refuse a new release's installer; keeping the names keeps every check as it is.

**Base version.** The C6 base version is a hash of the updater's sources and paths (`tools/base_version.cmake`), so
the rename and the `C6_` → `RADIO_` constants change it once. That is the designed path for a base change: a board
with the maintenance jumper rewrites its C6 base at the next boot (recovery runs once), and a board without it shows
"expected …" on the Status page while RCP installs keep working through its frozen updater, whose protocol does not
change. Both cases are checked on board (plan Task 23).

**Radio facts header.** `common/radio_board/`: `radio_board.h` includes exactly one of
`radio_esp32c6.h` and `radio_esp32c5.h`. On the radio side the choice is `CONFIG_IDF_TARGET_ESP32C6/C5`; on the P4
side it is `OTBR_RADIO_CHIP_ESP32C6/C5`; anything else is a compile error. The `C6_` prefix of its constants becomes
`RADIO_`. Each file holds, for its chip:

| Fact | esp32c6 | esp32c5 |
|---|---|---|
| short name, built-in channel id | `c6`, `builtin-c6` | `c5`, `builtin-c5` |
| label | ESP32-C6 (built-in) | ESP32-C5 (built-in) |
| SPI pins SCLK, MOSI, MISO, CS, INT; UPDATE | 19, 18, 20, 21, 22; 2 | 9, 10, 8, 7, 14; 2 |
| ROM loader target (`esp_loader`) | `ESP32C6_CHIP` | `ESP32C5_CHIP` |
| image header chip id | 0x000D | 0x0017 |
| ESP-Hosted chip id | 0x0D | 0x17 |
| second-stage bootloader offset | 0x0 | 0x2000 |
| ROM recovery baud change after connect | yes | no: stays at 115200 |

The factory ESP-Hosted app slots are not a header fact: the installer reads them from the partition table on the
radio's flash at run time (C6, from the PoC: 0x10000 / 0x190000, 0x180000; C5, from the NANO-DB's factory image in the
Task 11 PoC: 0x20000 / 0x200000, 0x1E0000). Only the installer's host tests spell them, as fixtures. The factory
partition table's offset is a chip fact, `RADIO_STOCK_PTABLE_OFFSET` (C6 0x8000, C5 **0xC000**): the installer runs
under the factory bootloader, so its own build uses that offset (`radio_installer/sdkconfig.defaults.esp32c5`), and a
compile-time check in the installer fails the build when the two differ. Our own radio layout keeps its table at 0x8000.

The radio flash layout (`partitions_radio.csv`, today `partitions_c6.csv`: 4 MB with the partition table at 0x8000)
is shared. A C5 bootloader at 0x2000 has 24 KB before the table; the C5 updater's bootloader logs errors only
(`CONFIG_BOOTLOADER_LOG_LEVEL_ERROR`) to stay small, and ESP-IDF's own size check fails the build if it does not fit.

**Radio builds.** `CONFIG_IDF_TARGET` leaves their `sdkconfig.defaults`; `tools/build_all.sh` passes `-DIDF_TARGET` and
ESP-IDF adds `sdkconfig.defaults.<target>` by itself, which holds what differs per chip (e.g. the C5's minimum
revision). Each radio chip used by a target in the registry builds once: `esp32c6` into `<project>/build` and
`<project>/sdkconfig` as today, any other into `<project>/build_<radio_chip>` and `<project>/sdkconfig_<radio_chip>`.
`tools/targets.py` resolves those paths; nothing else spells them.

**Base image.** `tools/radio_updater_images.cmake` stages the updater build of the target's radio chip, so a P4 build
embeds the base image (bootloader, partition table, updater) of its board's radio. `tools/base_version.cmake` takes
the radio chip as an input (its `sdkconfig.defaults.<target>` and its facts header `radio_<target>.h` join the hashed
files; the other chips' facts headers are not inputs), so the C5 base has its own version and an edit of one chip's
facts never changes the other chip's base. `radio_installer` embeds the base image of its own target.

### 3.8 What the radio chip changes on the P4

- **`rcp_sync` ROM recovery:** expects the radio's loader target instead of `ESP32C6_CHIP`, and writes the bootloader
  at the radio's offset (the plan's regions come from the radio facts). Still ROM-loader only, no stub. On the C5 it
  stays at 115200: esp-serial-flasher's baud change does not correct for the C5's crystal the way esptool does, and a
  wrong rate would leave the radio unrecoverable. Recovery is rare; about 0.6 MB at 115200 takes under a minute.
- **`rcp_sync` image checks:** a radio image (RCP, installer) whose header chip id is not the radio's is refused up
  front with the new error code `wrong_radio_chip`, on both radio chips. Today the C6 only refuses it at the end of
  the transfer.
- **`radio_hosted`:** expects the radio's ESP-Hosted chip id. **`radio_installer`:** its stock-slot layout and
  bootloader offset come from the radio facts.
- **First install on a factory C5:** through ESP-Hosted, like the C6 (decided 2026-11-15): the Updates card hands the
  factory firmware over to `c5_installer.bin` with ESP-Hosted's OTA, then `c5_rcp.bin` installs. The maintenance
  jumper (ROM flash) is the fallback, not the plan.
- **Ids and labels:** `RADIO_MUX_BUILTIN_ID` and `MODE_FSM_BUILTIN_ID` come from the radio facts, so the NANO-DB's
  built-in channel is `builtin-c5`. The NVS key stays `c6` on every board: it is an internal storage name, and a board
  never changes its radio chip. The API error code `c6_busy` stays as it is (a stable code); its text says "the
  built-in radio". The `builtin_rcp` descriptor (`chip`, `label`) comes from the radio facts.
- **`GET /device/update`** gains `radio_chip`, next to the `board_id` and `chip_id` it already carries (there is no
  `GET /device` route). The web UI reads the built-in channel's label from `/device/channels` and the
  radio file names from `radio_chip`, instead of hard-coded "ESP32-C6" and `c6_rcp.bin`.
- **Wrong radio chip:** see section 3.5.
- **Maintenance jumper:** the same P4 pins (4, 5, 22). On the NANO-DB they go to header P2-20/22/24 (C5 RX, TX, IO28).
  IO28 has only its internal pull-up, which the P4 drives low for download mode, as it drives the C6's IO9 today.

### 3.9 Release files

The C6 files keep their names (`c6_rcp.bin`, `c6_installer.bin`, `c6-updater-flash.zip`): boards in the field fetch
`c6_rcp.bin` by name. The C5 gets `c5_rcp.bin`, `c5_installer.bin` and `c5-updater-flash.zip` (its `flash_args` with
the bootloader at 0x2000). A board fetches `<short>_rcp.bin` and `<short>_installer.bin` by its radio's short name.
`versions.txt` (the release's version list, read by self-update) gains `c5_rcp:` and `c5 base:` lines after the
existing ones; a board reads the lines of its own radio, older firmware ignores the new lines, and the file stays
within its 1024-byte limit. `tools/flash_manifest.py` writes `firmware/<short>/` and a `radios` object in the index
(keyed by radio chip) instead of one `radio.json`; the flasher picks its board's entry. `tools/package_release.sh`,
`tools/image_sizes.py`, the Makefile (`--chip`, the bootloader offset, the file names) and the CI workflow follow.

### 3.11 Several USB radios (built for many, one open for now)

Decided 2026-11-16, after the part A review found that a second dongle behind the kits' hub was silently dropped. The
user's direction: shape the radio mux so that several USB dongles can be open **at the same time** in the future (one
in Zigbee, one in Thread, one as an RCP proxy, one exported over USB/IP), but support **one open USB device for now**,
chosen by the user. Everything below is the one-open behaviour; the "deferred" list is the future work.

**What the user sees now.**

- Every supported dongle that is plugged in is listed on the Radios page, also when another one is open. A dongle that
  is plugged in but not open is in a new channel state, **standby** (`channel_state: "standby"`, `channel_reason:
  "<open id> is open"`), with its stored mode shown.
- Only one USB dongle is open. Choosing a mode on a standby dongle switches to it: the page says "Saving closes
  <label>; it goes off". For `rcp-proxy` the switch happens at once; for `otbr` or `ziggurat` the board also reboots
  (the page says so), because moving Thread or Zigbee live between two USB dongles needs a stop-swap-detect-lease
  sequence with rollback that is deferred. Choosing `off` on a standby dongle only stores it.
- **`otbr` on a standby dongle whose firmware is unknown is refused** (decided 2026-11-16 after the Task 22 review, I5;
  replaces that part of R12): 409 `undetected`, detail "detect it first: set rcp-proxy, then otbr"; the page disables
  the card with "Detect it first: set rcp-proxy, then otbr." `rcp-proxy` opens the dongle and detects its firmware;
  `otbr` on the open dongle is then the probing move. `ziggurat` on such a dongle stays allowed (ruling R18).
- **A switch never stops Thread or Zigbee live** (decided 2026-11-16 after the Task 22 review, I3). When the open
  dongle it closes stores `otbr` or `ziggurat` (and the new mode does not take that over), the change is stored and the
  board reboots (`APPLY_REBOOT`), also for `rcp-proxy`. The page says "Saving closes <label>; it goes off and Thread
  stops. The board reboots." (Zigbee likewise). After the reboot no radio runs that mode until the user sets one.
- **The one-USB-mode rule may store an unplugged remembered `otbr` holder off** (ruling R17): setting a USB channel to
  a mode other than `off` or `otbr` stores every other USB channel `off`, including one that holds `otbr` but is not
  plugged in (Thread does not run there). The same holds for an unplugged `ziggurat` holder (not when `ziggurat` is picked). The page names it: "<label> stops holding Thread" (or Zigbee). It reads this from the
  `stored_mode` of every channel in `/device/channels`, so the API is unchanged.
- Unplugging the open dongle opens a standby one (the lowest slot, in `off`, so its firmware is detected). Plugging back
  a dongle whose stored mode is not `off` takes the slot from a dongle that was opened in `off`; it never pushes out a
  dongle that is running a mode.
- **Rule while one is open:** at most one USB channel has a stored mode other than `off`. A switch stores the closed
  dongle as `off` in the same commit.

**Architecture (shaped for many now, cheap).**

- **Open slots.** The mux's single USB port becomes an array of `RADIO_MUX_USB_OPEN_MAX` open slots (compile-time
  constant, 1 now, in `radio_mux.h`). A slot is today's port: attach machine, open device, detection, bound instance.
  A USB channel records which slot it is on (`open_slot`, -1 when not open); the device it wants opened next lives on
  the channel, not the port.
- **Transport per slot.** The USB transport's single handle, driver and baud move into a per-slot struct; every call
  names the slot.
- **Decisions are pure functions** (host-tested, they take `open_max`): which channels are open
  (`radio_mux_usb_open_set`), and what a mode change does (`radio_mux_usb_admit`: open in a free slot, evict an open
  channel, already open, or store only). With `open_max` = 1 they give the behaviour above; with more they give the
  future one (e.g. `otbr` on one dongle and `rcp-proxy` on another). The per-mode limits stay as they are and already
  fit the future (otbr 1, ziggurat 1, rcp-proxy unlimited).
- **Attach machine** gains a `RELEASE` event: close the device but keep it plugged in (standby), unlike `UNPLUG`.
- **USB/IP as an owner per channel.** Each USB channel gets an owner (`mux` or `usbip`). Now USB/IP still takes the
  whole USB host at boot (it installs its own host stack), so every USB channel shows owner `usbip`, and the API shows
  what it shows today.
- **API additions only** in `/device/channels`: per channel `"open": bool` and `"usb_owner": "mux"|"usbip"`; top level
  `"usb_open_max": 1`; channel state `standby`; error code 409 `undetected` on `PUT /device/channels/{id}`. Nothing is
  removed or renamed.
- **NVS:** no format change; at load, if old data has two or more USB channels stored in a mode other than `off`, the
  one with the newest `last_seen` keeps it and the others become `off`. When `last_seen` cannot decide (one of them was
  seen while the clock was never set, stored as 0, or they tie), the one holding `otbr` keeps it, then `ziggurat`, then
  the lowest slot. USB/IP's boot check (`radio_mux_stored_usb_stack`) makes the same choice. A dongle given a new mode
  gets `last_seen` now (when the clock is set), so a store cut by a reset resolves toward it. (Decided 2026-11-16 after
  the Task 22 review, I2: the lowest slot is the oldest remembered dongle, often not the one in use.)

**Deferred (future work, not in this branch):** more than one open USB device (`RADIO_MUX_USB_OPEN_MAX` > 1), which
needs more eventfds (`RADIO_MUX_EVENTFD_COUNT`, today 2, and the VFS total in `app_main.c`), one frame pool and PSRAM
buffer set per slot (memory unmeasured), a check that two CDC-ACM devices and their bandwidth through a Full-Speed hub
work; USB/IP borrowing one device from a host shared with the mux; live moves of Thread or Zigbee between two USB
dongles. Two dongles without a serial number still share an id; the second one is refused, with a log line.

### 3.10 Docs

- `docs/first-install.md` and `README.md`: a "Supported boards" list with the five boards, what each needs (the
  POE-ETH's PoE is built in; the others need an add-on module for PoE), the radio of each, and the
  chip-revision note for the DEV-KIT.
- `docs/radios.md`: the built-in radio is a C6 or a C5 by board; the USB port speed setting (what it costs, when a
  hub needs Full-Speed); on the kits, jumper H3 picks the hub or the direct port.
- `docs/updates.md` and `docs/flash.md`: the `c5_*` files beside the `c6_*` ones, and which board takes which.
- `docs/maintenance-jumper.md`: wiring per board, by header pin number (kits: C6 header P2, P4 pins on the 40-pin
  header; NANO and NANO-DB: three dupont wires, P1-12 (P4 GPIO4, RX) to P2-22 (radio TX), P1-11 (GPIO5, TX) to P2-20 (radio RX), P1-16 (GPIO22) to P2-24 (radio IO9); the NANO's C6 boot pin is IO9, the
  NANO-DB's C5 boot pin IO28 is on the same header pin). The guide warns that the kits' 40-pin header also carries P4 GPIO 6 and
  54 (the radio's UPDATE and reset lines) and nothing must be wired to them.
- `docs/api.md`: `radio_chip`, `builtin-c5`, `wrong_board`, `wrong_radio_chip`.
- `docs/reference/`: the 16 MB layout, the board descriptor and the radio facts; `docs/development.md`: the on-board
  checklists and the PoC results.

## 4. BDD skeleton

```
tools/targets.py
    load
        With the real registry
            - lists ESP32-P4-WIFI6-DEV-KIT and ESP32-P4-Module-DEV-KIT, each with rev1.3 and rev3.0
            - lists ESP32-P4-NANO-WIFI6-DB with rev3.0 only
            - gives every board a flash_mb and a radio_chip
        With a board that has no flash_mb
            - exits 2 naming the board
        With a radio_chip that is not in radios
            - exits 2 naming the board and the value
        With a board overlay whose flash size disagrees with flash_mb
            - exits 2 naming the board, the overlay value and flash_mb
    resolve(board_id, chip_id)
        With ESP32-P4-WIFI6-DEV-KIT / ESP32-P4-rev3.0
            - returns build dir p4/build_ESP32-P4-WIFI6-DEV-KIT_ESP32-P4-rev3.0
            - returns defaults: sdkconfig.defaults, the DEV-KIT overlay, the rev3.0 overlay, in that order
            - returns radio_chip esp32c6
        With ESP32-P4-NANO-WIFI6-DB / ESP32-P4-rev3.0
            - returns radio_chip esp32c5
        With ESP32-P4-NANO-WIFI6-DB / ESP32-P4-rev1.3
            - exits 2: not a listed pair
    radio_build(project, radio_chip)
        With esp32c6
            - returns <project>/build and <project>/sdkconfig
        With esp32c5
            - returns <project>/build_esp32c5 and <project>/sdkconfig_esp32c5
    radio_chips
        - lists each radio chip used by a listed target once

tools/target.cmake                                              [tools/tests/test_target_cmake.py]
    With a board whose radio_chip is esp32c5
        - defines OTBR_RADIO_CHIP="esp32c5" and OTBR_RADIO_CHIP_ESP32C5=1 for all components
    With a board whose radio_chip is esp32c6
        - defines OTBR_RADIO_CHIP="esp32c6" and OTBR_RADIO_CHIP_ESP32C6=1
    Without a radio chip
        - fails the configure step

tools/build_all.sh                                              [tools/tests/test_build_all.py]
    --all-targets
        - builds radio_updater, radio_rcp and radio_installer once per radio chip in the registry, with -DIDF_TARGET
        - builds every P4 target after the radio builds its base image comes from
    --target ESP32-P4-NANO-WIFI6-DB/ESP32-P4-rev3.0
        - builds the esp32c5 radio projects and that P4 target only

tools/base_version.cmake                                        [tools/tests/test_base_version.py]
    With the same sources and a different radio chip
        - gives a different base version
    With the same sources and radio chip
        - gives the same base version on every run

common/radio_board/radio_board.h                                [compile tests in the host test builds]
    With OTBR_RADIO_CHIP_ESP32C5 (P4) or CONFIG_IDF_TARGET_ESP32C5 (radio)
        - gives the C5 facts of section 3.7
    With neither or both
        - fails to compile

radio layout                                                    [tools/tests/test_radio_layout.py]
    For each radio chip
        - the updater build's bootloader ends at or below the partition table offset
        - its flash_args put the bootloader at the chip's offset (0x0 for esp32c6, 0x2000 for esp32c5)

rom_plan (rcp_sync)                                             [rcp_sync host test]
    On an esp32c5 board
        - writes the bootloader at 0x2000 and the partition table at 0x8000
        - leaves ota_0 and everything after it untouched
    On an esp32c6 board
        - writes what it writes today

rcp_sync_rom_target_check(found, expected) (rcp_sync)           [rcp_sync host test]
    With the expected loader target
        - returns ESP_OK
    With another loader target
        - returns ESP_ERR_NOT_SUPPORTED
        - logs the found and the expected chip

rcp_sync image check                                            [rcp_sync host test]
    With an RCP image whose header chip id is the radio's
        - accepts it
    With an RCP image whose header chip id is another chip's
        - refuses it with wrong_radio_chip before any image frame goes to the radio (the HELLO is sent, no BEGIN, nothing is erased)
    With an installer image for another chip
        - refuses it with wrong_radio_chip
    With an installer image whose project is c6_installer or radio_installer
        - recognises it as the installer

radio_hosted session                                            [radio_hosted host test]
    On an esp32c5 board
        With a slave that reports chip id 0x17
            - reports ESP-Hosted present
        With a slave that reports chip id 0x0D
            - reports ESP-Hosted not present
    On an esp32c6 board
        - behaves as today

radio_installer core                                            [radio_installer host test]
    Built for esp32c5
        - finds the C5 factory slots in the partition table it reads (the C5 fixture: 0x20000 / 0x200000, 0x1E0000)
        - writes the bootloader at 0x2000
    returning to the factory firmware
        With the other slot holding an installer named c6_installer or radio_installer
            - refuses to boot it and stays idle

radio_mux / builtin_rcp ids                                     [radio_mux and device_api host tests]
    On an esp32c5 board
        - lists the built-in channel as builtin-c5 with chip esp32c5 and label ESP32-C5 (built-in)
        - stores its settings under the NVS key c6
        - mode_fsm treats builtin-c5 as the built-in channel
    On an esp32c6 board
        - lists builtin-c6 as today

device_api
    GET /device/update
        - reports radio_chip esp32c5 on the NANO-DB, esp32c6 on the other boards
    radio firmware from the release (from_url)
        On an esp32c5 board
            - fetches c5_rcp.bin
        On an esp32c6 board
            - fetches c6_rcp.bin
    factory handover (Updates card)
        On an esp32c5 board
            - installs c5_installer.bin
    POST /device/radio/firmware with an image for another radio chip
        - answers 400 with error code wrong_radio_chip

radio chip mismatch (builtin_rcp)                               [builtin_rcp host test]
    On an esp32c6 board, when the radio reports the C5's ESP-Hosted chip id or ROM loader target
        - reports the radio as the wrong chip family, with the advice to install the right board's firmware
    On an esp32c5 board, when the radio reports the C6's
        - reports the same, naming the chips the other way round
    When the radio reports its own chip family
        - reports nothing of the kind

self_update versions.txt                                        [self_update host test]
    With c6_rcp, c6 base, c5_rcp and c5 base lines
        - an esp32c5 board takes the c5 lines, an esp32c6 board the c6 lines
    With the c6 lines only (an older release)
        - an esp32c6 board reads them as today; an esp32c5 board reports the RCP version unknown, not different
    The release's versions.txt
        - stays within 1024 bytes

usb_port (USB host install and the speed setting)               [usb_port host test, device_api host test]
    usb_port_speed_resolve(stored, board_default)
        With nothing stored
            - returns the board default (full on the kits, high elsewhere)
        With a stored value
            - returns it
        With a stored value that is neither full nor high
            - returns the board default and logs it
    PUT /device/usb
        With speed full on a board running high
            - stores it and answers restart_required true
        With the speed already active
            - answers restart_required false
        With another value
            - answers 400 invalid_request and stores nothing
    GET /device/usb
        - gives speed, default, active and hub
    usb_port_install (on board: the plan's USB PoC and kit pass)
        With full
            - a Full-Speed dongle behind the kits' CH334F hub enumerates and opens
        With high
            - a Full-Speed device behind the hub is dropped, and the Radios page says radios behind a hub need Full-Speed

board_desc_check(image_head, len, board_id)                    [board_desc host test]
    With an image whose descriptor names this board
        - returns ESP_OK
    With an image whose descriptor names another board
        - returns ESP_ERR_INVALID_ARG
        - logs both board ids
    With an app image without the descriptor, on ESP32-P4-WIFI6-POE-ETH
        - returns ESP_OK
    With an app image without the descriptor, on any other board
        - returns ESP_ERR_INVALID_ARG
    With bytes that are not an app image (no 0xE9 or no app description magic)
        - returns ESP_ERR_INVALID_VERSION
    With fewer bytes than the descriptor's end
        - returns ESP_ERR_INVALID_SIZE
    With a descriptor of format 2 that keeps the format-1 prefix
        - checks board_id as format 1 does
    With a board_id that fills all 32 bytes without a NUL
        - compares the 32 bytes and no more

ota_stream app_check (esp_br_http_ota)                          [esp_br_http_ota host test]
    With an app head for another board
        - returns ESP_BR_OTA_ERR_WRONG_BOARD from ota_stream_write
        - never opens the app slot and never commits
    With a matching head fed in 1-byte chunks
        - calls app_check once with exactly the head length, then passes every byte to app_write in order
    With an app shorter than the head
        - fails ota_stream_finish with ESP_ERR_INVALID_SIZE and never commits
    With app_check NULL
        - behaves as before

update errors (device_api)                                      [device_api host test]
    ESP_BR_OTA_ERR_WRONG_BOARD
        - maps to 409 wrong_board, on the upload and on the GitHub job
    ESP_ERR_INVALID_SIZE or ESP_ERR_INVALID_VERSION from the app check
        - maps to 400 invalid_bundle
    ESP_ERR_INVALID_SIZE from the web step
        - maps to 400 invalid_bundle with the detail that the web image does not fit and the bundle may be for another
          board

the P4 app image                                                [tools/tests, over every target's build]
    Built for any target
        - carries the descriptor at 0x120 with OTBR_BOARD_ID and OTBR_RADIO_CHIP

tools/make_bundle.py
    --inspect
        With a bundle whose app carries the descriptor
            - prints board_id and radio_chip
        With a bundle from before the descriptor
            - prints board_id as unknown

tools/package_release.sh                                        [tools/tests/test_package_release.py]
    - publishes c6_rcp.bin, c6_installer.bin, c6-updater-flash.zip with the names they have today
    - publishes c5_rcp.bin, c5_installer.bin, c5-updater-flash.zip
    - c5-updater-flash.zip's flash_args put the bootloader at 0x2000

tools/flash_manifest.py
    unpack
        - writes flash_mb and radio_chip for each board into manifest.json
        - writes firmware/<short>/ for each radio chip and a radios object keyed by radio chip in the index

docs/assets/flasher.js (flash_page_harness)
    detect
        With a v3 chip and 16 MB flash
            - offers the two DEV-KITs, the NANO and the NANO-DB and asks which board
            - names each choice's radio
        With a v1 chip and 16 MB flash
            - offers the two DEV-KITs and the NANO
        With a v3 chip and 32 MB flash
            - offers the POE-ETH only and shows Install
        With a flash size no board has
            - says so, offers no Install, resets the board and releases the port
        With an unreadable flash ID
            - says so, offers no Install, resets the board and releases the port
    after install
        On the NANO-DB
            - loads the radio files of esp32c5
        On a C6 board
            - loads the radio files of esp32c6
        When the radio step finds no radio
            - advises checking the board name printed on the PCB and installing that board's firmware

web UI pages (device_pages_harness)
    On a board whose radio_chip is esp32c5
        - the Status page's Radios card names the built-in slot ESP32-C5 (built-in)
        - the Firmware page and the hints name c5_rcp.bin and c5_installer.bin
    On a board whose radio_chip is esp32c6
        - every page shows what it shows today

OpenThread vendor name
    Built for ESP32-P4-Module-DEV-KIT
        - network diagnostics report vendor name ESP32-P4-Module-DEV-KIT

radio_mux_usb_open_set(cands, n, open_max, open_out)               [radio_mux host test]
    open_max 1, the open channel stored non-off, a newcomer stored non-off
        - keeps the open one; the newcomer is not marked
    open_max 1, the open channel stored off, a newcomer stored rcp-proxy
        - marks the newcomer only
    open_max 1, none open, all present in off
        - marks the lowest present slot
    open_max 1, two stored non-off (old NVS)
        - marks the lower slot
    open_max 2, one otbr and one rcp-proxy present
        - marks both
    a USB/IP-owned or unsupported channel
        - is never marked
    nothing present
        - returns 0

radio_mux_usb_admit(cands, n, open_max, target, want, evict)        [radio_mux host test]
    want off on a standby channel
        - STORE_ONLY
    want rcp-proxy, open_max 1, another channel open
        - EVICT, evict = the open channel
    open_max 2, one free slot
        - OPEN_FREE
    the target already open
        - ALREADY_OPEN
    open_max 2, both open, one stored off
        - EVICT picks the one stored off

radio_mux_attach_next (RELEASE)                                     [radio_mux host test]
    RELEASE while ATTACHED
        - state CLOSING, ACT_DETACH_CLOSE
    RELEASE while IDLE, PROBING or REOPENING
        - state CLOSING, ACT_CLOSE
    RELEASE, then PLUG, then CLOSED
        - ACT_PROBE, state PROBING
    RELEASE while ABSENT
        - ACT_NONE

radio_mux_orch_check_bind / modes_after (standby)                   [radio_mux host test]
    rcp-proxy on a standby channel, open_max 1
        - APPLY_SWITCH
    otbr or ziggurat on a standby channel
        - APPLY_REBOOT, with the evicted channel stored off
    rcp-proxy on a standby channel while the open dongle stores otbr
        - APPLY_REBOOT (no live teardown of Thread); the evicted channel is stored off
    rcp-proxy on a standby channel while the open dongle stores ziggurat (also when its rule does not reboot)
        - APPLY_REBOOT
    off on a standby channel while the open dongle stores otbr
        - APPLY, no channel named
    ziggurat on a standby channel with unknown firmware (R18)
        - is not REFUSE_INCOMPATIBLE
    otbr on a standby channel with unknown firmware
        - REFUSE_UNDETECTED, no channel named
    rcp-proxy on a standby channel with unknown firmware
        - APPLY_SWITCH
    a switch
        - the target gets the new mode, the evicted channel gets off, others unchanged

mux_load_chans / radio_mux_usb_stored_limit (old NVS with two USB channels stored non-off)  [radio_mux host test]
    clock set: A rcp-proxy seen long ago, B ziggurat seen recently
        - B keeps ziggurat, A is off
    clock never set: the C6 off, A ziggurat, B otbr
        - B keeps otbr, A is off
    clock never set: A rcp-proxy, B ziggurat
        - B keeps ziggurat
    clock never set (or a tie): both rcp-proxy
        - the lower slot keeps its mode
    one of them seen while the clock was unset
        - the mode order decides (otbr, ziggurat, lowest slot)
    open_max 2, three in a mode
        - the two most recently seen keep theirs
    radio_mux_stored_usb_stack (reads NVS: not host-tested; it calls radio_mux_usb_stored_limit)
        - names the USB channel the load keeps (same rule)

radio_mux_chan_state_name
    STANDBY
        - returns "standby"

device_api_channel_refusal (REFUSE_UNDETECTED)                      [device_api host test]
    - 409 undetected, detail "detect it first: set rcp-proxy, then otbr"

GET /device/channels                                                [device_api host test]
    - a standby channel has mode off, its stored_mode, channel_state standby, channel_reason "<open id> is open", open false
    - the top level has usb_open_max 1; each USB channel has usb_owner

Radios page (device_pages_harness)
    a standby row
        - shows "Standby", the stored mode and the reason; not greyed
    picking rcp-proxy on a standby row
        - the note says "Saving closes <label>"
    picking otbr or ziggurat on a standby row
        - the note also says the board reboots
    a standby row whose firmware is unknown
        - the otbr card is disabled with "Detect it first: set rcp-proxy, then otbr."; ziggurat and rcp-proxy are not
    a 409 undetected reply
        - the dialog shows "Detect it first: set rcp-proxy, then otbr."
    picking rcp-proxy on a standby row while the open dongle runs otbr (or ziggurat)
        - the note says "Saving closes <label>; it goes off and Thread stops. The board reboots." (Zigbee likewise)
    picking otbr on a standby row while the open dongle runs otbr
        - the note says the board also reboots, not that Thread stops
    picking a mode other than off or otbr on a USB row while an unplugged USB radio holds otbr
        - the note says "<label> stops holding Thread"
    picking otbr or off there, or the holder is the built-in radio, or it holds another mode
        - no such note
    picking a mode on a USB row while an unplugged USB radio holds ziggurat and is stored off
        - the note says "<label> stops holding Zigbee: only one USB radio keeps a mode, so it is stored off."
    picking ziggurat there
        - no Zigbee note
    picking otbr while another radio holds ziggurat
        - the note says "<label> stops holding Zigbee"
    usb_open_max above 1 with a free slot
        - no closing note

mux owner glue (on_new_dev, reconcile, per-slot transport)          [on board only]
    a second supported dongle behind the hub
        - is listed as standby, not dropped
    a hub plugged in while a dongle is listed
        - drops nothing (the hub is handled before anything else)

```

USB hubs (beyond the usb_port branch) and the C5's radio behaviour have no further host-testable behaviour; the
PoCs and the on-board checklists in the plan cover them.

## 5. Plan

The implementation plan, `docs/superpowers/plans/2026-11-15-more-p4-boards.md`, is the step list, including the PoCs,
the on-board checklists and the soak test design. It supersedes the step list this section held in revision 1.

## 6. Open questions and decisions

Decided 2026-11-15:

- All five boards are on hand for the PoC, the on-board passes and the soak tests.
- The kits' factory C6 firmware is ESP-Hosted over SDIO, as on the POE-ETH.
- The NANO-DB's C5 is a built-in radio; its first install goes through ESP-Hosted, with the jumper as the fallback.
- The C5 RCP is trusted after the PoC and the soak test (plan Task 24).
- The `c6_*` radio projects and C6-named code are renamed to `radio_*` (section 3.7).
- USB hub support is on for every board, and a USB port speed setting (kits default to Full-Speed) makes radios work
  behind a hub (section 3.3, revision 2).
- The board check lives in its own component and answers `invalid_bundle` for anything that is not an app image
  (section 3.4, revision 2); `radio_chip` goes in `GET /device/update` (section 3.8).
- The app project names stay chip-named (`c6_rcp`, …); only directories and code are renamed; the C6 base version
  changes once (section 3.7, revision 2).
- The C5's ROM recovery stays at 115200 (section 3.8).
- Several USB radios: built for many open at once, one open now, chosen by the user (section 3.11, 2026-11-16).
- The original ESP32-P4-NANO is supported too, as a part A board (added the same day).
- The two kits get their own board ids: the right name on every page and in diagnostics, a jumper guide per
  board, and no shared id to split if the boards diverge; for two more P4 builds and four more files per release.

Open:

1. Which chip revisions the kits and the NANO on hand carry (read on the first install); a board with v1.3 also checks
   the `rev1.3` targets in the C6-board pass.

**Task 11 results (NANO-DB PoC, 2026-11-30, unit nano-db-a: P4 v3.2, C5 v1.2, 4 MB).** Everything ran over the three
maintenance-jumper wires only; a throwaway P4 bridge firmware (`~/esp/phase0/c5_bridge`) passed esptool through to the
C5's UART0 for H0, the backup and the PoC reads.

- **H0 pass.** eFuses: flash encryption off (`SPI_BOOT_CRYPT_CNT` 0), secure boot off, download mode enabled. Factory
  firmware: ESP-Hosted-MCU slave 2.12.9 (ESP-IDF v5.5.4), SDIO only. Factory partition table at **0xC000**:
  `esp_secure_cert` 0xD000, `nvs_key` 0xF000, `nvs` 0x10000, `otadata` 0x16000, `phy_init` 0x18000, `ota_0` 0x20000 and
  `ota_1` 0x200000 (each 0x1E0000), `reserved` 0x3E0000, `fctry` 0x3FA000. Factory bootloader at 0x2000, 0x5D90 bytes.
  Full C5 backup: `~/esp/phase0/backup/nano-db-a-c5-factory-20261130.bin` (sha256 `9136545b…`).
- **H1 pass.** `c5_rcp` runs spinel over SPI at 10 MHz; OpenThread forms a network (channel 26). Across ten C5
  hardware resets (Thread off and on) the transport's `resets` and `rx_errors` stay 0; leader again in 16 s each time.
- **H2 fail as built, pass with two fixes (tried on board with a throwaway build and a manual activation).**
  - The ESP-Hosted OTA writes `c5_installer` into `ota_1` intact, but the C5 keeps booting the factory app: ESP-Hosted
    2.12.x's `OTAEnd` only ends the OTA; the slave switches slots and restarts only on `OTAActivate` (RPC 0x10A, no
    payload), which `radio_hosted` never sends. The P4 then waits about 190 s and answers `push_failed`.
  - The installer is built with the partition table at 0x8000 (`CONFIG_PARTITION_TABLE_OFFSET`, compiled into
    `esp_partition`), so under the factory bootloader it finds no partitions. Built with 0xC000 and started by hand
    (otadata selecting `ota_1`), it installs the updater, bootloader and partition table and restarts into
    `c6_updater base-305dd0e9`; the P4 then installs `c5_rcp` and Thread forms.
- **H3 pass.** With the jumper the P4 ROM-recovers the factory C5 by itself at boot: bootloader at 0x2000 (19,744 bytes),
  partition table, otadata erased, updater at 0x20000, in 26 s at 115200. `PCR_SYSCLK_CONF` (0x60096110) = 0xB0000200:
  bits 24–30 = 48 (48 MHz crystal).
- **H4 pass.** The P4 enters the C5 updater with IO2 held low at reset (probe and RCP install); with IO2 released every
  boot runs the RCP.

Decided 2026-11-30 (plan `docs/superpowers/plans/2026-11-30-c5-first-install-fix.md`):

- The ESP-Hosted push sends `OTAActivate` after `OTAEnd`; a slave that answers "not supported" or nothing (older
  slaves switch on `OTAEnd` themselves) counts as done, a refusal fails the push.
- The C5 installer is built with its partition table at the factory offset 0xC000 (section 3.7).

Checked on board 2026-11-30 with both fixes: a factory C5 (ESP-Hosted-MCU 2.12.9, nano-db-a) takes `c5_installer.bin`
from `POST /device/radio/firmware` in 43 s (base installed as expected), then `c5_rcp.bin`, and leads a Thread network
on channel 26. A factory C6 on ESP-Hosted-MCU 0.0.6 (moddevkit-a) does the same in 47 s: no answer to `OTAActivate`,
logged, and the slave switches on `OTAEnd` by itself.
