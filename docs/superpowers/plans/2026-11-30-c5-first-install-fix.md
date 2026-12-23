# C5 First Install Fix Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A factory NANO-WIFI6-DB C5 (ESP-Hosted-MCU 2.12.9) takes `c5_installer.bin` through ESP-Hosted, without the
maintenance jumper, as the spec's planned first install.

**Architecture:** Two independent defects found in the Task 11 PoC (spec section 6, "Task 11 results", open item 2).
`radio_hosted` ends every ESP-Hosted OTA with `OTAActivate` after `OTAEnd`, and treats a slave without that RPC (one
that switches slots on `OTAEnd` by itself) as done. The C5 build of `radio_installer` reads the partition table at the
factory C5's offset 0xC000, a new radio chip fact that a compile-time check ties to the build's
`CONFIG_PARTITION_TABLE_OFFSET`.

**Tech Stack:** C (ESP-IDF v6.1), Unity host tests on the `linux` target, pytest-embedded target tests.

**Spec:** `docs/superpowers/specs/2026-11-15-more-p4-boards-design.md` (sections 3.7, 5 and 6; the Task 11 results at the
end of section 6). Parent plan: `docs/superpowers/plans/2026-11-15-more-p4-boards.md` (this plan runs before its Task 23).

**Styleguide:** `STYLEGUIDE.md` (ESP-IDF astyle for C, `snake_case`, component-prefixed public symbols, `esp_err_t`
errors, fixed hardware facts as header constants, host tests in `<component>/test_host/` with one Unity `TEST_CASE` per
effect named `"On <scenario>: <effect>"`, C5 variants in `test_host_c5/`). Docs follow its "Commands and docs" section.

## Global Constraints

- ESP-Hosted RPC ids (esp-hosted-mcu v2.12.13 `common/proto/esp_hosted_rpc.proto`): `Req_OTAActivate` = 266 (0x10A),
  no payload; `Resp_OTAActivate` = 522; a request the slave has no handler for is answered with msg id 512
  (`Resp_Base`) and no payload.
- 2.x slaves: `OTAEnd` only ends the OTA; `OTAActivate` sets the boot partition and restarts the chip about 2 s later,
  and is refused unless the OTA completed. Older slaves (the C6 test slave, esp-hosted-mcu 0.0.27) set the boot
  partition and restart about 5 s after `OTAEnd` (`docs/superpowers/plans/2026-11-02-hosted-ota-install-handover.md`).
- Factory partition table offset: C6 0x8000, C5 0xC000 (read from nano-db-a). Our own radio layout keeps its table at
  0x8000 (`RADIO_FLASH_PTABLE_OFFSET`); only the installer's own build changes.
- No change to the C6 builds' images: the C6 `c6_installer.bin` must stay byte-identical apart from its version stamp.
- On-board work leases the board through clerk and re-reads `app.version` before every action; tests never form on
  802.15.4 channels 11, 15 or 25 (Thread uses 26).

## Review Focus

1. **An old slave restarting right after `OTAEnd`:** the `OTAActivate` request goes out to a slave that is already
   rebooting; it must not turn a working C6 install into a failure (Task 1: "On no answer to OTAActivate").
2. **A slave that answers `OTAActivate` with an error** (OTA not completed on its side): the push must fail and say so,
   not wait out the P4's come-back timeout silently (Task 1: "On OTAActivate refused").
3. **The unsupported-RPC answer (msg id 512)** arrives instead of `Resp_OTAActivate`; it must count as "no
   activate", not be skipped until the timeout (Task 1: "On OTAActivate not supported").
4. **A C5 build whose sdkconfig loses the 0xC000 offset** (a regenerated `sdkconfig_esp32c5`, a defaults file not
   picked up): the build must fail, not ship an installer that idles on a factory C5 (Task 2: compile-time check, and
   the build check step).
5. **The factory partition table left at 0xC000** lies inside our radio NVS region after the install; the Task 11 run
   showed the updater and RCP unaffected, Task 3 checks it again through the product path.

## Files

- Modify: `p4/components/radio_hosted/hosted_rpc.h` (activate and unsupported-response ids), `hosted_rpc.c` (if the
  encoder needs the new id), `hosted_session.h` (activate timeout), `hosted_session.c` (the activate step).
- Test: `p4/components/radio_hosted/test_host/main/test_rpc.c`, `test_session.c` (the scripted slave gains an
  activate response mode).
- Modify: `common/radio_board/radio_esp32c6.h`, `common/radio_board/radio_esp32c5.h` (new fact).
- Create: `radio_installer/sdkconfig.defaults.esp32c5` (picked up by `tools/build_all.sh` as `<defaults>.<chip>`).
- Modify: `radio_installer/main/installer_main.c` (compile-time check).
- Test: `radio_installer/test_host/main/test_installer_core.c` (the fact per chip, both host projects).
- Docs: `docs/reference/internals.md`, `docs/development.md`, the spec, `CHANGELOG.md`.

## BDD skeleton

```
hosted_rpc
    hosted_rpc_encode_req
        On OTAActivate
            - writes msg_type 1, msg_id 266, the uid and an empty oneof field 266
            - returns the encoded length
        On OTAActivate with data
            - returns 0
    hosted_rpc_decode
        On a Resp_Base answer (msg id 512, no payload)
            - returns ESP_OK with msg_type 2 and msg_id 512

hosted_session
    hosted_session_ota
        On a slave that answers everything, OTAActivate included
            - sends BEGIN, the WRITEs, END, then ACTIVATE, in that order
            - returns ESP_OK and releases the link
        On OTAActivate not supported (the slave answers with msg id 512)
            - returns ESP_OK
            - logs that the slave switches on OTAEnd by itself
        On no answer to OTAActivate (the slave restarts after OTAEnd)
            - returns ESP_OK after HOSTED_ACTIVATE_TIMEOUT_MS, not the 30 s END timeout
            - releases the link
        On OTAActivate refused (resp != 0)
            - returns ESP_FAIL
            - err_detail names "OTAActivate refused (<resp>)"
        On OTAEnd refused or unanswered
            - sends no OTAActivate
            - returns the END error as today

radio facts (radio_board.h)
    RADIO_STOCK_PTABLE_OFFSET
        Built for esp32c6
            - is 0x8000
        Built for esp32c5
            - is 0xC000

radio_installer (build)
    c5_installer
        Built for esp32c5
            - CONFIG_PARTITION_TABLE_OFFSET is 0xC000
            - the build fails when CONFIG_PARTITION_TABLE_OFFSET differs from RADIO_STOCK_PTABLE_OFFSET
        Built for esp32c6
            - CONFIG_PARTITION_TABLE_OFFSET stays 0x8000; c6_installer.bin unchanged apart from its stamp

first install on a factory NANO-DB (on board, no jumper)
    Upload of c5_installer.bin over the factory ESP-Hosted firmware
        - the P4 sends OTAActivate; the C5 restarts into the installer within seconds
        - the installer writes updater, bootloader and partition table and restarts into the updater
        - the upload answers 200; the status shows the expected base, mode RADIO_FAULT "no rcp firmware"
    Upload of c5_rcp.bin afterwards
        - mode BR_RUNNING; a Thread network forms on channel 26
    A C6 board with the 0.0.27 test slave (test_hosted_install.py)
        - ends in BR_RUNNING as before
```

---

### Task 1: `radio_hosted` activates the OTA

**Files:**
- Modify: `p4/components/radio_hosted/hosted_rpc.h`, `p4/components/radio_hosted/hosted_rpc.c`,
  `p4/components/radio_hosted/hosted_session.h`, `p4/components/radio_hosted/hosted_session.c`
- Test: `p4/components/radio_hosted/test_host/main/test_rpc.c`, `p4/components/radio_hosted/test_host/main/test_session.c`
- Docs: `docs/reference/internals.md` (the ESP-Hosted handover: the RPC sequence and the old-slave case),
  `CHANGELOG.md` (Unreleased, Fixed)

**Interfaces:**
- Consumes: `hosted_rpc_encode_req`, `hosted_rpc_decode`, `request()` and `ota()` in `hosted_session.c` as they are.
- Produces: `HOSTED_RPC_REQ_OTA_ACTIVATE` (266) and `HOSTED_RPC_RESP_NOT_SUPPORTED` (512) in `hosted_rpc.h`;
  `HOSTED_ACTIVATE_TIMEOUT_MS` (5000) in `hosted_session.h`. `hosted_session_ota` keeps its signature
  `esp_err_t hosted_session_ota(const hosted_link_t *link, const radio_hosted_source_t *source, char *err_detail, size_t err_cap)`.

- [ ] **Step 1: Write the failing tests.** In `test_rpc.c`: `"On OTAActivate: msg_type 1, msg_id 266, uid and an empty
  oneof field 266"` (same shape as the OTAEnd case), `"On OTAActivate with data: returns 0"`, `"On Resp_Base (msg id
  512, no payload): decodes msg_type 2, msg_id 512"`. In `test_session.c`: extend the scripted slave so the response
  script covers a fourth request (ACTIVATE) and can answer it with `Resp_OTAActivate`, with msg id 512, with a refusal,
  or not at all (`silent_msg`); then one `TEST_CASE` per effect of the `hosted_session` branch of the BDD skeleton,
  for example `"On a slave answering everything: BEGIN, WRITEs, END, then ACTIVATE"`, `"On OTAActivate not supported:
  ESP_OK"`, `"On no answer to OTAActivate: ESP_OK after the activate timeout, released"` (assert the fake clock moved
  by at least `HOSTED_ACTIVATE_TIMEOUT_MS` and less than `HOSTED_END_TIMEOUT_MS` after END), `"On OTAActivate
  refused: ESP_FAIL naming the step"`, `"On OTAEnd refused: no ACTIVATE"`. Update the existing "answering everything"
  case's expected request log to end in ACTIVATE.
- [ ] **Step 2: Run them and see them fail.**
  `make test-host 2>&1 | tee <scratchpad>/t1-red.log` — expected: the new radio_hosted cases fail (unknown constants
  or a missing ACTIVATE in the log), every other suite passes.
- [ ] **Step 3: Implement.** Add the two ids and the timeout. `step_name` names 266 `"OTAActivate"`. `request()`
  recognises a response whose msg id is `HOSTED_RPC_RESP_NOT_SUPPORTED` and returns a distinct result for it
  (`ESP_ERR_NOT_SUPPORTED`) instead of skipping it. `ota()` sends `OTAActivate` after a successful `OTAEnd`; a
  not-supported answer or no answer within `HOSTED_ACTIVATE_TIMEOUT_MS` logs once (`ESP_LOGI`: the slave switches on
  OTAEnd by itself) and counts as success; a refusal fails the OTA with the step named. Update the `hosted_rpc.h`
  comment on payloads (OTAActivate carries an empty message).
- [ ] **Step 4: Run the tests.** `make test-host 2>&1 | tee <scratchpad>/t1-green.log` — expected: all suites pass,
  both radio_hosted projects (`test_host`, `test_host_c5`) included.
- [ ] **Step 5: Docs.** `docs/reference/internals.md`: the handover sends OTABegin, OTAWrite…, OTAEnd, OTAActivate;
  slaves before 2.6 switch on OTAEnd and answer OTAActivate with nothing or "not supported". `CHANGELOG.md`
  (Unreleased, Fixed): the first install of a factory radio whose ESP-Hosted firmware is 2.6 or later (the NANO-WIFI6-DB's
  C5) no longer ends in "did not come back after the installer".
- [ ] **Step 6: Lint the changed files and commit.**
  `uvx pre-commit run --files <changed files> 2>&1 | tee <scratchpad>/t1-lint.log`, then
  `git commit -m "fix(radio_hosted): activate the ESP-Hosted OTA after OTAEnd"`.

### Task 2: The C5 installer reads the factory partition table at 0xC000

**Files:**
- Modify: `common/radio_board/radio_esp32c6.h`, `common/radio_board/radio_esp32c5.h`
- Create: `radio_installer/sdkconfig.defaults.esp32c5`
- Modify: `radio_installer/main/installer_main.c`
- Test: `radio_installer/test_host/main/test_installer_core.c`
- Docs: `docs/reference/internals.md` (radio chip facts table: the "Factory partition table offset" row added in
  def14920 now names the fact), the spec (section 3.7 paragraph on factory slots; section 6 open item 2 moves to
  "Decided"), `docs/development.md` (NANO-DB section: drop "needs the H2 fixes" once Task 3 passes, see Task 3)

**Interfaces:**
- Consumes: `radio_board.h` (one facts header per chip).
- Produces: `RADIO_STOCK_PTABLE_OFFSET` in each facts header (C6 0x8000, C5 0xC000): the partition table offset of the
  radio's factory ESP-Hosted image, which the installer's own build must use.

- [ ] **Step 1: Write the failing test.** In `test_installer_core.c`, under the existing per-chip `#if`s:
  `"Built for esp32c6: the factory partition table is at 0x8000"` asserting `RADIO_STOCK_PTABLE_OFFSET == 0x8000`, and
  `"Built for esp32c5: the factory partition table is at 0xC000"` asserting `0xC000`.
- [ ] **Step 2: Run it and see it fail.** `make test-host 2>&1 | tee <scratchpad>/t2-red.log` — expected: both
  installer projects fail to compile on the unknown macro.
- [ ] **Step 3: Implement.** Add the fact to both facts headers, with a comment naming where it was read (C6: the
  phase-0 PoC; C5: nano-db-a, Task 11). Create `radio_installer/sdkconfig.defaults.esp32c5` with
  `CONFIG_PARTITION_TABLE_OFFSET=0xC000` and a comment that the factory C5 bootloader reads its table there. In
  `installer_main.c`, a `_Static_assert` that `CONFIG_PARTITION_TABLE_OFFSET == RADIO_STOCK_PTABLE_OFFSET`, with a
  message that names the chip's `sdkconfig.defaults.<chip>`.
- [ ] **Step 4: Run the tests and the builds.** `make test-host 2>&1 | tee <scratchpad>/t2-green.log` — all pass.
  `bash -c 'make build-release' 2>&1 | tee <scratchpad>/t2-build.log` — passes; then check
  `grep PARTITION_TABLE_OFFSET radio_installer/sdkconfig_esp32c5 radio_installer/sdkconfig` shows 0xC000 and 0x8000,
  and compare `c6_installer.bin` with the build before this task (`esptool image-info` or a byte diff past the app
  descriptor): only the version stamp differs.
- [ ] **Step 5: Build check of the guard.** Temporarily set `CONFIG_PARTITION_TABLE_OFFSET=0x8000` in
  `radio_installer/sdkconfig_esp32c5`, build the C5 installer, expect the `_Static_assert` to fail, then restore the
  file (`git checkout` or rebuild from defaults). Record the result in the commit message body.
- [ ] **Step 6: Docs.** Spec 3.7: the installer's build uses the factory table offset, a chip fact. Spec section 6:
  item 2 becomes a decided line ("2026-11-30: send OTAActivate after OTAEnd, old slaves tolerated; the C5 installer is
  built with its table at 0xC000"). Internals: the facts table row names `RADIO_STOCK_PTABLE_OFFSET`.
- [ ] **Step 7: Lint the changed files and commit.**
  `git commit -m "fix(radio_installer): read the C5 factory partition table at 0xC000"`.

### Task 3: On-board check of the first install (NANO-DB, and the C6 old-slave path)

No code. Lease each board through clerk (`p4-nano-db/nano-db-a`; a C6 board for the second part) and re-read
`app.version` before every action.

- [ ] **Step 1: Put the factory C5 back.** With the jumper wires on, flash the P4 bridge (`~/esp/phase0/c5_bridge`),
  write `~/esp/phase0/backup/nano-db-a-c5-factory-20261130.bin` to the C5 (`esptool --before no-reset`, verify), boot
  it normally and see `ESP-Hosted-MCU Slave FW version :: 2.12.9`. Hold the P4 in its ROM loader, erase 0x9000–0x100000
  and write this build for `ESP32-P4-NANO-WIFI6-DB` / `ESP32-P4-rev3.0` with `--after no-reset`.
- [ ] **Step 2: Wires off, start the P4.** Status: `RADIO_FAULT`, "esp-hosted firmware", `jumper.present` false.
- [ ] **Step 3: First install through the product path.** Upload `radio_installer/build_esp32c5/c5_installer.bin` to
  `POST /device/radio/firmware` (as the Updates card does), with the P4 console captured (open with pyserial defaults;
  setting DTR/RTS false resets the P4). Expected: the log shows OTAActivate answered, the upload answers 200 within a
  minute, the status shows `base_installed` = `base_expected` and "no rcp firmware".
- [ ] **Step 4: RCP and Thread.** `make radio BOARD=<ip> RADIO_CHIP=esp32c5`; mode `BR_RUNNING`; form a network on
  channel 26 (`PUT /node/dataset/active` with `{"networkName": …, "channel": 26}`, then `"enable"`); leader.
- [ ] **Step 5: The C6 old-slave path.** On a C6 board with the jumper, run `p4/pytest/test_hosted_install.py` with the
  0.0.27 slave (`OTBR_C6_STOCK_URL`, `OTBR_C6_INSTALLER`, `OTBR_RCP_IMAGE`; see `docs/development.md`, Testing).
  Expected: pass, and the log shows the activate step tolerated (no answer or not supported).
- [ ] **Step 6: Record and release.** `docs/development.md` NANO-DB section: the first install passes through
  ESP-Hosted (drop "needs the H2 fixes" and "Until H2 is fixed…"). Ledger line in
  `.superpowers/sdd/2026-11-15-more-p4-boards/progress.md`. Commit `docs: C5 first install checked on board`. Release
  each lease with a note of the firmware left on the board and whether the jumper wires are on.
