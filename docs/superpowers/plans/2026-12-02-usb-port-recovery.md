# USB Port Recovery Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the five USB defects the Full-Speed PoC found (2026-12-02): the CDC driver's abort on a vanishing
device, a hub stuck in "wait device removal", Full-Speed lost after a root port recovery, `hub` always `false`, and
Thread left in `RADIO_FAULT` when a USB radio misses its first probe.

**Architecture:** `usb_port` gains a small watcher task with its own USB host client. Every second it lists the
devices, finds hubs by their descriptors (replacing the `NEW_DEV` note table, which never sees a hub), asks each hub for
its status, and reads HCFG.FSLSSupp. A pure decision in `usb_port_core` turns that into nothing, "set the bit" or "power
cycle the root port". All root port power changes, USB/IP's included, go through one `usb_port` call that sets the bit
before powering on. The vendored CDC driver returns an error instead of aborting. `br_core` retries a failed start on a
dongle twice, 2 s apart, before it settles in `RADIO_FAULT`.

**Tech Stack:** C (ESP-IDF v6.1, espressif/usb 1.6.0 public API only, `USB_DWC_HS` registers through the LL header),
Unity host tests on the `linux` target, CMock host tests of the vendored CDC driver.

**Spec:** `docs/superpowers/specs/2026-11-15-more-p4-boards-design.md` section 3.3 and its "PoC results" list. Parent
plan: `docs/superpowers/plans/2026-11-15-more-p4-boards.md` (this plan runs before its Task 23). Results:
`docs/development.md`, "USB Full-Speed PoC (Task 1, 2026-12-02)".

**Styleguide:** `STYLEGUIDE.md` (ESP-IDF astyle, `snake_case`, component-prefixed public symbols, `esp_err_t` errors,
fixed values as header constants, pure decisions in `*_core.c` with host tests in `<component>/test_host/`, one Unity
`TEST_CASE` per effect named `"On <scenario>: <effect>"`). Vendored code keeps upstream formatting; every change gets a
`p4/components/PATCHES.md` entry.

## Global Constraints

- espressif/usb stays a managed component at ==1.6.0: no edits to `managed_components/`.
- Watcher poll: 1000 ms. Hub status request: standard `GET_STATUS` (device), 500 ms timeout; 2 failures in a row of
  the same hub address make it stuck.
- Power cycle: off at least `USB_PORT_POWER_OFF_MIN_MS` = 200 ms, on only once `usb_host_lib_info().num_devices` is 0
  (give up and log after 5000 ms, retry on the next poll); at most one watcher-started cycle per 10 s.
- Start retry on a dongle: 3 attempts in all, 2000 ms apart; the C6 keeps its single attempt.
- New log lines name the cause: "root port power cycle: <why>" with why one of "hub <addr> stuck", "Full-Speed lost
  after a recovery".
- `GET /device/usb` keeps its shape; `hub` becomes true whenever a listed device is a hub (class 9).
- No flashing inside tasks; one lean on-board pass after the review and its fixes (Task 5). Tests never form on
  802.15.4 channels 11, 15 or 25.

## Review Focus

1. **A cycle while USB/IP holds a device:** the watcher must not power-cycle under an open USB/IP session for a reason
   that session caused (its own off phase); covered by "On the port off by its owner" in Task 2.
2. **Full-Speed set, nothing plugged:** a cleared bit with no device must be set directly, not cause a cycle loop
   every 10 s (Task 2, "On the bit cleared and no device").
3. **High-Speed set:** the watcher must never touch the bit or cycle for it (Task 2, "On speed high").
4. **A hub that is healthy but slow** (status in 400-500 ms under load): one slow answer must not cycle the port
   (two failures in a row, Task 2).
5. **A dongle unplugged during a retry wait:** the retry must stop on GONE, not probe a closed channel (Task 3, "On
   GONE during the wait").

## Files

- Modify: `p4/components/usb_host_cdc_acm/cdc_acm_host.c` (`cdc_acm_start`), `p4/components/PATCHES.md` (entry 53).
- Test: `p4/components/usb_host_cdc_acm/host_test/device_interaction/` (the existing CMock suite).
- Modify: `p4/components/usb_port/usb_port.c`, `usb_port_core.c`, `include/usb_port.h`, `include/usb_port_core.h`,
  `CMakeLists.txt`.
- Test: `p4/components/usb_port/test_host/main/` (new `test_watch.c`; `test_hubs` cases replaced).
- Modify: `p4/components/radio_mux/usb_transport.c`, `p4/components/usbip/usb_side.c` (drop `usb_port_hub_note`;
  USB/IP powers the port through `usb_port`).
- Modify: `p4/components/br_core/mode_fsm.c`, `mode_fsm.h`, `br_core_radio.c`.
- Test: `p4/components/br_core/test_host/main/test_mode_fsm.c`.
- Modify: `docs/api.md` (`hub`), `docs/usb-port.md` or the section that documents the speed (find it with
  `grep -rn "USB port speed" docs`), `docs/development.md` ("Not verified on hardware").

## BDD skeleton

```
cdc_acm_host (vendored)
    cdc_acm_host_open
        On the bulk IN poll submit failing (device gone during the open)
            - returns the submit's error (ESP_ERR_INVALID_STATE)
            - releases the claimed interface and frees the device (a later open of a new device works)
            - does not abort
        On every submit succeeding
            - returns ESP_OK as before

usb_port_core
    usb_port_hubs_from_list(devices, n) -> bool
        On a device with bDeviceClass 9 in the list
            - true
        On only class 0 / 2 / 0xEF devices
            - false
        On an empty list
            - false
    usb_port_watch_decide(in) -> usb_port_watch_act_t
        On the port off by its owner (USB/IP's or the watcher's own cycle running)
            - USB_PORT_WATCH_NONE
        On speed high
            - never USB_PORT_WATCH_SET_BIT or a cycle for the bit
        On speed full, bit set, no stuck hub
            - USB_PORT_WATCH_NONE
        On speed full, bit cleared, no device listed
            - USB_PORT_WATCH_SET_BIT
        On speed full, bit cleared, a device listed
            - USB_PORT_WATCH_CYCLE with why "Full-Speed lost after a recovery"
        On a hub whose status failed twice in a row
            - USB_PORT_WATCH_CYCLE with why "hub <addr> stuck"
        On a hub whose status failed once, then answered
            - USB_PORT_WATCH_NONE (the failure count resets)
        On a cycle wanted less than 10 s after the last watcher cycle
            - USB_PORT_WATCH_NONE (rate limit)

usb_port
    usb_port_root_port_power(bool on)
        On on with speed full
            - sets HCFG.FSLSSupp before usb_host_lib_set_root_port_power(true)
        On on with speed high
            - powers on without touching the bit
        On off
            - marks the port off by its owner until the next on
    usb_port_hub_attached
        On a hub listed (with or without devices behind it, at either speed)
            - true
    watcher task (every 1000 ms)
        On USB_PORT_WATCH_CYCLE
            - logs "root port power cycle: <why>"
            - powers off, waits >= 200 ms and until no device is listed, powers on with the bit set
        On USB_PORT_WATCH_SET_BIT
            - sets the bit, no power change

usbip usb_side
    port_power_cycle / power_restore_check
        On a session end with speed full
            - the device comes back at Full-Speed (power goes through usb_port_root_port_power)

mode_fsm
    mode_fsm_retry_due(attempts, since_ms, is_usb) -> bool
        On a USB channel, 1 or 2 failed attempts, >= 2000 ms since the last
            - true
        On a USB channel, 3 failed attempts
            - false (RADIO_FAULT stays, as today)
        On the built-in C6
            - false
        On less than 2000 ms since the last attempt
            - false
br_core_radio
    the start on BIND / BACK
        On the first probe unanswered, the second answered
            - Thread runs (BR_RUNNING), no PUT needed
        On GONE during the wait
            - no further attempt; NO_RADIO "radio unplugged (<id>)"
        On a PUT of mode otbr after 3 failures
            - starts again with a fresh count (today's retry)
```

---

### Task 1: The CDC driver returns an error instead of aborting

**Files:** `p4/components/usb_host_cdc_acm/cdc_acm_host.c:263-266`, `p4/components/PATCHES.md`,
`p4/components/usb_host_cdc_acm/host_test/device_interaction/`.

- [ ] **Step 1:** add the "On the bulk IN poll submit failing" test to the device interaction suite: the mocked
  `usb_host_transfer_submit` returns `ESP_ERR_INVALID_STATE` for the bulk IN poll; assert the open returns that error,
  the interface release and device close mocks are called, and a second open with all submits OK succeeds.
- [ ] **Step 2:** run it, expect an abort (the `ESP_ERROR_CHECK`). Command: the suite's own build (`idf.py
  --preview set-target linux build` and run in that directory; record the exact command in the task report).
- [ ] **Step 3:** replace the `ESP_ERROR_CHECK` with `ESP_GOTO_ON_ERROR(..., err, TAG, "Could not submit IN polls")`
  so the existing `err:` path releases what the open took.
- [ ] **Step 4:** run the suite: all pass. Run `make test-host`.
- [ ] **Step 5:** PATCHES.md entry 53 (title, file, reason: "a device that vanished during an open aborted the
  board; found on moddevkit-a 2026-12-02", spec 3.3). Commit `fix(usb_host_cdc_acm): no abort when a device vanishes
  during an open`.

### Task 2: usb_port watches the root port

**Interfaces (produces):**
- `usb_port_core.h`: `bool usb_port_hubs_from_list(const usb_port_dev_t *devs, size_t n)`, with
  `usb_port_dev_t { uint8_t addr; uint8_t dev_class; }`; `usb_port_watch_act_t { NONE, SET_BIT, CYCLE }`;
  `usb_port_watch_in_t { bool speed_full; bool bit_set; bool owner_off; size_t n_devices; uint8_t stuck_hub; int64_t
  now_ms; int64_t last_cycle_ms; }`; `usb_port_watch_act_t usb_port_watch_decide(const usb_port_watch_in_t *in, char
  *why, size_t cap)`; `uint8_t usb_port_hub_fail_note(usb_port_hub_fails_t *t, uint8_t addr, bool ok)` (returns the
  address once it failed twice in a row, else 0).
- `usb_port.h`: `esp_err_t usb_port_root_port_power(bool on)`; `usb_port_hub_note` and the hubs table are removed.

- [ ] **Step 1:** host tests in `test_watch.c` for every `usb_port_core` scenario of the skeleton (one `TEST_CASE` per
  effect); replace the `usb_port_hubs_*` tests with `usb_port_hubs_from_list` ones. Run `make test-host`: the new ones
  fail to build or fail.
- [ ] **Step 2:** implement the pure functions in `usb_port_core.c`. Run: pass.
- [ ] **Step 3:** `usb_port.c`: `usb_port_root_port_power`, the watcher task (started by `usb_port_install`, its own
  client registered there; 3 KB stack, priority below the USB lib task, on the core the USB lib task uses), the hub
  status request (open, `GET_STATUS`, close), the bit read (`USB_DWC_HS.hcfg_reg.fslssupp`), and
  `usb_port_hub_attached` reading the descriptors of the listed devices. `usb_port_install` powers on through
  `usb_port_root_port_power`.
- [ ] **Step 4:** `radio_mux/usb_transport.c` and `usbip/usb_side.c`: remove the `usb_port_hub_note` calls; USB/IP's
  off and on go through `usb_port_root_port_power` (its own wait for the freed device stays).
- [ ] **Step 5:** `make test-host` and `make build-release`: pass. Docs: `docs/api.md` (`hub` means a hub is listed,
  at either speed), the speed section (the port watcher, the two log lines), `docs/development.md` "Not verified on
  hardware" (the Task 5 checks). Commit `fix(usb_port): keep Full-Speed and recover a stuck hub`.

### Task 3: br_core retries a dongle's start

**Interfaces (produces):** `bool mode_fsm_retry_due(int attempts, int64_t since_ms, bool is_usb)` in `mode_fsm.h`.

- [ ] **Step 1:** host tests for the `mode_fsm_retry_due` scenarios. Run `make test-host`: fail.
- [ ] **Step 2:** implement; run: pass.
- [ ] **Step 3:** `br_core_radio.c`: after a failed start on BIND or BACK of a USB channel, keep the attempt count and
  the time; the radio task's poll starts again when `mode_fsm_retry_due` says so; GONE clears the count; a PUT of
  mode `otbr` resets it (today's `s_retry`). Log "<id>: start attempt <n> of 3".
- [ ] **Step 4:** `make test-host`, `make build-release`: pass. Docs: the Radios/Thread section that says a PUT
  retries a failed start (`grep -rn "PUT of mode otbr\|retries" docs`) gains the automatic retries. Commit
  `fix(br_core): retry a USB radio's start twice`.

### Task 4: Review

- [ ] Whole-change review (fresh reviewer, most capable model) against this plan and spec 3.3; one fix pass with
  tests; ledger lines in `.superpowers/sdd/2026-11-15-more-p4-boards/progress.md`.

### Task 5: Lean on-board pass (after the review; one P4 app flash)

On moddevkit-a (lease it; re-read `app.version` first), nice!nano RCP, H3 cap on DEVICE = hub, off = direct.
Console captured the whole time.

- [ ] Full-Speed, nano behind the hub: flip H3 at runtime (hub -> direct -> hub): "root port power cycle: hub 1
  stuck" then "... device 1 on the root port stuck" logged, the nano comes back each time without a reboot, `hub`
  true while on the hub. Also a hub replugged right after a recovery: `GET /device/usb` and the dongle behind it (no
  High-Speed lock-in). The watcher's stack high-water mark (`GET /device/diag`). No `EXT_HUB` errors caused by the
  status requests on a healthy hub.
- [ ] USB/IP session end with the flash drive on the direct port: it comes back at Full-Speed (`GET /device/usbip`
  `device.speed`).
- [ ] Nano unplugged and replugged while `otbr` runs on it: Thread back without a PUT ("starting OpenThread (attempt
  n of 3)" lines in the log).
- [ ] A USB/IP session reset while a watcher cycle runs: the port comes back on, both later cycles still work.
- [ ] High-Speed set: no watcher log lines over 2 minutes; `hub` true with the hub selected.
- [ ] Record in `docs/development.md`; commit `docs: USB port recovery checked on board`.
