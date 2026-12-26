# Dependency update, December 2026: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** every upstream dependency at the version in the spec's table, and the two workarounds upstream has made
unnecessary removed (one of them stays after all, see Task 4).

**Architecture:** five parts, one branch and one PR each, in order. Vendored code is updated by a three-way merge (old
upstream, new upstream, ours), never by re-typing patches. Behaviour changes are limited to three places: the all-nodes
join, the Ziggurat radio glue and the ROM recovery's flasher glue.

**Tech stack:** ESP-IDF v6.1.1, Unity on the `linux` target, pytest and pytest-embedded, Rust 1.100, Node 22.

**Spec:** `docs/superpowers/specs/2026-12-25-dependency-update-design.md` (versions, patch verdicts, order).

**Styleguide:** `STYLEGUIDE.md`, unchanged: astyle and ruff through `make lint`, `esp_err_t` with `ESP_RETURN_ON_ERROR`,
`TEST_CASE("<scenario>: <effect>", "[<component>]")`, Make targets as the only entry points, vendored code keeps
upstream formatting with every change in `p4/components/PATCHES.md`.

## Global constraints

- Versions exactly as in the spec's table. ESP-IDF v6.1.1 lives in `~/esp/esp-idf-v6.1.1`; v6.1 stays installed.
- The radio base versions stay `base-c697b63d` (C6) and `base-968d7b11` (C5) through all five parts.
- No lwIP option changes. `offsetof(struct netif, ...)` is compared with the v6.1 build before any board is flashed.
- Tasks run host tests and builds only. Board work happens once per part, after review and fixes: lease the unit with
  `clerk`, re-read `app.version` before each action. Zigbee tests use channel 20, Thread tests channel 26.
- Commands run as `<command> 2>&1 | tee <scratchpad>/<name>.log`, with `set -o pipefail` when the exit code matters. At
  most one firmware build at a time.
- `chore/deps-tooling` and `chore/deps-idf-6.1.1` start from `origin/master`. `chore/deps-esp-thread-br`,
  `chore/deps-ziggurat` and `chore/deps-serial-flasher` are stacked in that order on `chore/deps-idf-6.1.1`, since they
  need the new IDF and edit the same `PATCHES.md` and lock file. Each part's PR is opened after its checks pass; merging
  is the owner's.
- Each user-visible change gets a line under `[Unreleased]` in `CHANGELOG.md`.

## Review focus

1. A board updated in the field, with or without the jumper: it must not rewrite its radio base (Task 3 test).
2. A two-VLAN board where one network goes away: the other must keep receiving `ff02::1` (Task 4 test).
3. A radio reset while Zigbee runs: transmit power must be replayed, not fall back to the radio's default (Task 9 test).
4. A sleepy Zigbee device polling while a message waits: the frame-pending flag must reach the stack (Task 9 test).
5. A recovery that loses the radio halfway: the UART and pins must be released and a retry must work (Task 11 checks).

## BDD skeleton

Version bumps without behaviour of ours have no skeleton: the existing suites are their contract.

```
flasher.js
    connect
        On a board that resets during the baud change
            - calls main() of esptool-js unmodified (runStub is not replaced)

base_version.cmake
    PROJECT_VER
        When IDF_VERSION goes from v6.1 to v6.1.1
            - keeps the same base version
        When IDF_VERSION goes from v6.1.1 to v6.2
            - gives another base version
        When IDF_VERSION is not v<major>.<minor>[.<patch>]
            - fails the configure step

netcfg_mcast (table)
    join / leave
        When two netifs joined all-nodes and one leaves
            - keeps the EMAC filter entry
        When the second one leaves
            - removes the EMAC filter entry

zigbee_spinel
    zigbee_spinel_set_tx_power
        On success
            - sends PHY_TX_POWER with the signed value
            - returns 0
        On an RCP error status
            - returns nonzero
            - does not store the value
        Without a radio
            - stores the value and returns 0 without sending
    zigbee_spinel_configure
        On success
            - sends no PHY_TX_POWER
    zigbee_spinel_attach
        After a transmit power was set
            - replays it after the stored configuration
        When none was set
            - sends no PHY_TX_POWER
    received STREAM_RAW frame
        With flag SPINEL_MD_FLAG_ACKED_FP
            - delivers acked_frame_pending true
        Without it
            - delivers acked_frame_pending false

zigbee_json_status
    radio
        With a transmit power set
            - reports tx_power_dbm as before

rom_flash (ROM recovery, checked on the board)
    rcp_sync_rom_recover
        On success
            - the C6 answers with the expected base version
            - the RCP firmware in its slot survives
        When a region's MD5 does not match
            - retries at the next lower speed
        On any end
            - releases the UART and the three pins
            - a second recovery works
```

---

## Part 1: tooling (`chore/deps-tooling`)

### Task 1: development tools and CI

**Files:** `p4/web/package.json`, `p4/web/package-lock.json`, `p4/web/biome.json` (schema version), `p4/pytest/requirements.txt`,
`Makefile` (`CASE_PY`, `routing-vectors`), `.pre-commit-config.yaml`, `.github/workflows/*.yml`, `NOTICE` if it names versions.

- [ ] Install the current web dependencies (`make web-install`) and record the baseline: `make web-lint web-test web-build web-size web-e2e`.
- [ ] Set the npm versions from the spec, regenerate the lock with `npm install --prefix p4/web`, then repeat the same
  five targets. Expected: all pass, the size budget holds. Commit.
- [ ] Set the Python versions. Check they resolve in a fresh virtualenv (`uv venv`, `uv pip install -r p4/pytest/requirements.txt`)
  and that `pytest --collect-only p4/pytest` collects as many tests as before. `zigpy-ziggurat` stays at 1.2.1 here. Commit.
- [ ] Set the case and scapy versions. Run `make case-test`, `make case` and `make routing-vectors`. Expected:
  `docs/models/` and `vectors.h` unchanged. If the STLs change with build123d 0.15, compare the solids (volume and
  bounding box within 0.001) and commit the refreshed files; if a fit check fails, keep build123d at 0.13.0 and say so.
- [ ] Set the pre-commit revisions and run `make lint`. Reformatting goes in its own commit.
- [ ] Set the Actions versions after reading each major's release notes for renamed inputs (artifact names, hidden files,
  minimum runner). Container jobs must still start with Node from the action. Commit.

### Task 2: esptool-js 0.8.0

**Files:** `docs/overrides/flash.html`, `docs/assets/flasher.js`, `tools/tests/flash_page_harness.js`, `tools/tests/test_flash_page.py`.

- [ ] Change `test_loads_the_pinned_libraries` to expect `esptool-js@0.8.0`. Replace the tests at
  `test_flash_page.py:375-391` (`baudRecovery`, `noPostConnect`) with one that asserts the loader's `runStub` is the
  library's own after `connect`. Make the harness behave as 0.8.0 does: `postConnect` before `runStub` in the recovery.
- [ ] Run `make test-tools`; expected: the two changed tests fail.
- [ ] Bump the URL and delete the wrapper with its comment. Run `make test-tools`; expected: pass. Commit.
- [ ] **Board, separate from the PR** (it does not hold up the merge): on the rev 3.2 board, install from the Flash page in
  Chrome, then the radio step. Serve the built site, because `make docs-serve` has no firmware: `make docs`, then
  `make docs-firmware` (the site build empties the directory), then `python3 -m http.server -d site 8000`.
  Expected: the install completes, and the board starts by itself afterwards (0.8.0 changed its hard reset).
- [ ] Review the part, open the PR.

---

## Part 2: firmware base (`chore/deps-idf-6.1.1`)

### Task 3: ESP-IDF v6.1.1

**Files:** `IDF_VERSION`, `tools/base_version.cmake`, `tools/tests/test_base_version.py`, `.github/workflows/build.yml`
(two containers), `STYLEGUIDE.md`, `docs/building.md`, `docs/known-issues.md`, `docs/reference/internals.md`,
`p4/components/PATCHES.md`, `tools/tests/test_partition_tables.py` (default path), every `dependencies.lock`.

- [x] Install v6.1.1 (done 2026-12-25 with `idf_tools.py install`, not `install.sh`: the shared Python environment already
  satisfies it and was not changed; v6.1 and v6.1.1 both activate).
- [ ] Baseline on v6.1: `make test`, `make build-release`, `make sizes`. Copy `build/sizes.json` out of the repository
  (`make clean` deletes it) and note the `struct netif` offsets of the P4 build.
- [ ] Add the three `base_version.cmake` tests of the skeleton to `test_base_version.py`; run them; the first and third fail.
  Take `IDF_VERSION` out of the parameters of `test_changing_an_input_changes_the_version`: it writes `changed`, which the
  third test now expects to be refused.
- [ ] In `tools/base_version.cmake`, replace the `IDF_VERSION` file hash in the manifest by the SHA-1 of the text
  `v<major>.<minor>` plus a newline, under the same manifest name `IDF_VERSION`. The file stays a configure dependency.
  Update the header comment and `docs/reference/internals.md`. Tests pass.
- [ ] Set `IDF_VERSION` to `v6.1.1` and update the other files. In code comments that state "IDF v6.1 facts", change the
  version only where the fact was compared with v6.1.1; those not compared keep v6.1.
- [ ] `make clean build-release test`. Expected: both IDF override scripts apply, the bases are `base-c697b63d` and
  `base-968d7b11`, the `struct netif` offsets equal the baseline, no new warnings. Then
  `make sizes SIZES_BASE=<the saved baseline>`, which collects the new sizes and reports them against it.
- [ ] Commit, locks included.

### Task 4: the all-nodes join

**Changed 2026-12-26: the join stays.** ESP-IDF v6.1.1 joins all-nodes before it stores the netif's `esp_netif` pointer
(`esp_netif_lwip.c:1058` and `:1070`). With `CONFIG_LWIP_PPP_SUPPORT=y` the filter callback then finds no `esp_netif` and
returns without a message, so removing ours would bring issue 88 back. The task is now comments only: `mcast_glue.c`,
`ifaces.c` and `netcfg_glue.h` state the v6.1.1 facts. The original steps follow for the record.

**Files:** `p4/components/netcfg/ifaces.c`, `mcast_glue.c`, `netcfg_glue.h`, `test_host/main/test_mcast.c`.

**Interfaces:** `netcfg_mcast_glue_join_all_nodes` is removed; `netcfg_mcast_set_mac_filter` and `netcfg_mcast_glue_reset` stay.

- [ ] Add the two table scenarios of the skeleton with the all-nodes MAC. They pass at once: they pin what the removal relies on.
- [ ] Remove the function, its declaration and `ALL_NODES_MAC`; `netcfg_ifaces_start` returns `ESP_OK` after `esp_eth_start`.
  Rewrite the file header: lwIP's glue now joins all-nodes, the table exists for the 8 slots and the missing deduplication.
- [ ] `make test-host build`. Commit.

### Task 5: registry components

**Files:** `p4/main/idf_component.yml`, `p4/dependencies.lock`, `tools/tests/test_mdns_config.py`,
`p4/components/PATCHES.md` (patch 13 and the stale "mdns ^1.0.0" text), `tools/zigbee_test_device/main/idf_component.yml` and lock.

- [ ] Set `PINNED_VERSION` to `1.16.1`; run `make test-tools`; the two pin tests fail.
- [ ] Set `mdns ==1.16.1` and `esp_ot_cli_extension ~2.1.0`, update the lock (`usb` 1.7.0, `ethernet_init` 1.5.0),
  `esp-zigbee-lib` 2.1.1. `esp-serial-flasher` stays `==1.11.0`.
- [ ] Re-check patch 13 against the downloaded sources, as `PATCHES.md` demands: signatures of the three private symbols,
  `MDNS_MAX_PACKET_SIZE` 1460, the service lock held during the write, and that known-answer packets go through
  `mdns_priv_if_write`. Record the result in patch 13.
- [ ] In the linked P4 image, both `__wrap_` symbols are present and referenced. `make test build zigbee-test-device`. Commit.

### Task 6: USB CDC-ACM 2.5.0

**Files:** `p4/components/usb_host_cdc_acm/**`, `p4/components/PATCHES.md`.

- [ ] Commit 1: three-way merge of 2.4.1, 2.5.0 and ours. Resolve the two conflicts in `cdc_acm_host.c`: `in_xfer_len` (patch
  31) stays the single source of the transfer length, and `CDC_ACM_IN_XFERS` (patch 32) stays 8.
- [ ] Check the merge: the difference between our tree and pristine 2.5.0 must consist only of patches 30, 31, 32, 33, 46
  and 53. Walk through each entry in `PATCHES.md` and update version, commit, hash and any line it describes differently.
- [ ] `make test build`. Commit.

### Task 7: review and board pass

- [ ] Review the whole branch; fix findings; rerun `make test build-release lint`.
- [ ] **Boards** (one session, test build): `p4-otbr-a` and `nano-db-a`.
  - `test_boot.py`, `test_br_boot.py`, `test_multicast_ra.py` (marker `lan_ra`, single and split), `test_vlan.py`,
    `test_device_api.py`, `test_ha_compat.py`, `test_ota.py`.
  - mDNS in split mode: no rename storm for 5 minutes, `_meshcop._udp` seen where it should be.
  - A CH340 or CP210x dongle under two minutes of load: `uart_errors` and `rx_errors` 0; 50 reopens without an abort.
  - Web UI and a WebSocket page (Logs) open for 10 minutes: v6.1.1 rewrote parts of the HTTP server.
  - After the update from v0.8.0 with the jumper: no ROM recovery in the log, `base_installed` equals `base_expected`.
  - 6 cold boots on a rev 3.2 board without the first-boot panic.
- [ ] Record the results in `docs/development.md`, open the PR.

---

## Part 3: esp-thread-br (`chore/deps-esp-thread-br`)

### Task 8: sync to `6a8c55f6`

**Files:** `p4/components/esp_ot_br_server/**`, `p4/components/PATCHES.md`. `esp_br_http_ota` has no upstream change.

- [x] PR #93 merged on 2026-12-26 (`e8c7727a`), so its changes are in the base of every part.
- [ ] Baseline: `make test-vendored test-host`.
- [ ] Three-way merge of `1f5af46d`, `6a8c55f6` and ours. Decisions for the conflicts:
  - `70b8bef` (REST init): take upstream's move of `rest_self` into the worker task, but run it once under the lock only when
    `esp_br_web_openthread_ready()` (patch 11), before the first poll.
  - `76ff959` (diagnostics per router): take upstream's streaming; the requests still go through `netdiag_mux` (patch 17) and
    the guard and lock rules of patches 2 and 23 hold for every lock taken.
  - `d2db0a9`, `b7e8cee`: upstream's parser changes are applied in `src/esp_br_web_params.c`, where patch 55 moved the code.
    `cJSON_IsString` checks and `esp_br_web_prefix_normalize` stay.
  - `ecd94a1`: C changes only; the old frontend is not vendored any more.
- [ ] Add host tests to `test_web_params.c` for what `b7e8cee` changes in the join parser: a credential of the wrong JSON type
  is refused, a valid one of each type is accepted. Add to `tests/test_rest.c`: the worker reads its own data once OpenThread
  becomes ready after a not-ready start.
- [ ] `make test build`. Update the commit hash and every affected entry in `PATCHES.md`. Commit.
- [ ] Review, fix, then **board**: `test_rest_guard.py`, `test_topology.py`, `test_ha_compat.py`; form, join and leave a network on
  channel 26 from the web UI; a radio push while the Topology page polls (no deadlock, no supervisor reboot). Open the PR.

---

## Part 4: Ziggurat (`chore/deps-ziggurat`)

### Task 9: submodule, C glue and toolchain

**Files:** submodule `p4/components/zigbee/ziggurat`, `patches/ziggurat-ot-log.patch`, `rust-toolchain.toml`,
`tools/build_staticlib.sh`, `docs/building.md`, `include/zigbee_spinel.h`, `spinel_client.c`, `platform.c`, `zigbee.c`,
`include/zigbee_status.h`, `test_host/main/test_spinel.c`, `p4/components/device_api/zigbee_json.c` and its tests,
`p4/pytest/requirements.txt`.

**Interfaces:**
- `int zigbee_spinel_set_tx_power(zigbee_spinel_t *s, int8_t dbm)`; same return values as `zigbee_spinel_set_channel`.
- `zigbee_radio_config_t` loses `tx_power_dbm`; `zigbee_status_t` gains `int8_t tx_power_dbm`. The JSON does not change.
- `zigbee_spinel_sink_t.rx` gains a last parameter `bool acked_frame_pending`.
- `int32_t ziggurat_platform_radio_set_tx_power(int8_t dbm)` in `platform.c`, as declared in `ziggurat.h`.

- [ ] Rust 1.100 with the old submodule: build both ways (host rustup and Docker). Commit.
- [ ] Write the skeleton's spinel and JSON tests; run `make test-host`; the new ones fail.
- [ ] Implement in `spinel_client.c`: `PHY_TX_POWER` leaves `send_config`; a set value is stored and replayed after the
  configuration; `acked_frame_pending` comes from `SPINEL_MD_FLAG_ACKED_FP` (0x0010) of the STREAM_RAW flags. Tests pass. Commit.
- [ ] Move the submodule to `86662bd`, regenerate the log patch on it (same source changes, new `Cargo.lock` hunk), connect
  `platform.c` and `sink_rx`. Commit.
- [ ] Try the staticlib without the soft-float removal. If the P4 image links with no duplicate symbols, remove that step and
  its comment; otherwise keep it. Either way write the result into `PATCHES.md`.
- [ ] `make test build`. Report the size change and the zigbee task's stack and heap use against Part 2 (upstream grew by
  about 10000 lines).
- [ ] Set `zigpy-ziggurat` to 1.3.0 and check that it speaks the submodule's protocol version; if not, stay at 1.2.1. Commit.
- [ ] Review, fix, then **board** (channel 20, `nano-db-a` and a dongle): `test_zigbee.py` with the marker `zigbee_device`,
  including `test_radio_reset_survived` and `test_radio_gone_and_back`; the Zigbee page shows the same transmit power before
  and after a radio reset; a real sleepy end device joins and reports; Home Assistant's ZHA connects. Open the PR.

---

## Part 5: serial flasher (`chore/deps-serial-flasher`)

### Task 10: esp-serial-flasher 2.2.0

**Files:** `p4/main/idf_component.yml`, `p4/dependencies.lock`, `p4/components/rcp_sync/rom_flash.c`.

The public functions of `rcp_sync` and the `rom_ops_t` table in `rom_plan.h` do not change, so `rom_plan.c` and its host tests
stay as they are. Upstream's own migration (`0a1ca10` in esp-thread-br) and the component's
`docs/migration-v1-to-v2.md` are the references.

- [ ] Set `==2.2.0`, update the lock. The build fails in `rom_flash.c`.
- [ ] Migrate the glue. `s_fl` owns the `esp32_port_t`, the `esp_loader_t` and the current flash configuration. Mapping:
  - port setup by `esp_loader_init_serial`; a reconnect only changes the rate back to 115200 and connects again;
  - `flash_start` and `flash_write` take the flash configuration, with `skip_verify` false;
  - the MD5 check moves from `op_verify_region` to `esp_loader_flash_finish`, called in `op_verify_region` for a written region,
    so that `rom_plan`'s retry counting is unchanged;
  - erased regions keep `esp_loader_flash_verify_known_md5`, which still wants the hex text;
  - release calls `esp_loader_deinit` in the same order as today (boot pin floating, reset, deinit, TX floating).

  Read in the 2.2.0 source: `ESP32C5_CHIP` is 6 and `ESP32C6_CHIP` is 8 as before, `flash_finish` sends no end command
  without the stub (so the radio is not rebooted), and the port's deinit deletes the UART driver.
- [ ] `make test build`. Commit.

### Task 11: review and board pass

- [ ] Review the branch; fix findings.
- [ ] **Boards, jumper fitted:** `test_jumper.py` (marker `jumper`) on `p4-otbr-a` (C6) and `nano-db-a` (C5). It erases the
  bootloader and restores it, twice in a row. Compare the time with today's: 26 s (C6), about a minute (C5).
- [ ] Pull the TX wire during a recovery, put it back: the recovery fails cleanly or retries, and the next one succeeds.
  Have the USB-UART first-install files at hand before this step.
- [ ] Record the results in `docs/development.md`, open the PR.
