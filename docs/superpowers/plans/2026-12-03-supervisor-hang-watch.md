# Supervisor Hang Watch Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.
> Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A board whose network stack or supervisor is stuck aborts with a core dump that names the stuck probe, then
reboots, instead of hanging silently (seen 2026-12-02/03 on devkit-a twice and on nano-db-a: no ping, console silent,
no core dump).

**Architecture:** `supervisor` already aborts when the OpenThread lock or the HTTP server task stays stuck, but its HTTP
probe (`httpd_queue_work`, a send on the server's control socket through lwIP) blocks forever when lwIP's thread is the
one stuck, so the supervisor blocks too and never aborts. Three changes: (1) the supervisor records which step it is in
and when it entered it (a heartbeat); an `esp_timer` callback (the esp_timer task, high priority, no locks) aborts when
a step overruns its limit, naming the step; (2) a non-blocking lwIP probe (`tcpip_try_callback`) aborts when lwIP's
thread has run no callback for `SUPERVISOR_TCPIP_STALL_S`; (3) nothing on the abort path logs (a stuck stdout lock
would block it). The core dump (to flash, already enabled) then holds every task's stack: the hang's location.

**Tech Stack:** C (ESP-IDF v6.1, FreeRTOS, lwIP), Unity host tests on the `linux` target.

**Spec:** none for the supervisor beyond its header; the hang is recorded in `docs/development.md` ("WIFI6-DEV-KIT with
USB radios", 2026-12-03) and in final review A's analysis (`.superpowers/sdd/2026-11-15-more-p4-boards/progress.md`).

**Styleguide:** `STYLEGUIDE.md` (pure decisions in `*_core.c` with host tests in `<component>/test_host/`, one
`TEST_CASE` per effect, `"On <scenario>: <effect>"`, fixed values as header constants).

## Global Constraints

- Steps and limits (from entering the step): `SLEEP` (between rounds) `SUPERVISOR_PERIOD_S` + 30 s; `HTTPD_QUEUE` 30 s;
  `OT_SESSION` (`br_core_ot_session_begin`) 30 s; `OT_LOCK` `SUPERVISOR_OT_LOCK_WAIT_S` + 30 s; `TCPIP_QUEUE` 30 s.
- Watch timer period: 5 s. lwIP probe: a callback queued each round; `SUPERVISOR_TCPIP_STALL_S` = 60 s without one run
  aborts; a full mailbox (`ERR_MEM`) queues nothing and counts as no run.
- Abort texts: `supervisor: stuck in <step> for <s> s`, `supervisor: the lwIP thread is stuck`; the existing two stay.
- No ESP_LOG on any abort path; the existing `ESP_LOGE` for one OpenThread lock failure stays (not an abort path).
- No change to the existing probes' limits.

## BDD skeleton

```
supervisor_core
    supervisor_step_overrun(step, entered_us, now_us) -> bool
        On a step within its limit
            - false
        On SLEEP past SUPERVISOR_PERIOD_S + 30 s
            - true
        On OT_LOCK past SUPERVISOR_OT_LOCK_WAIT_S + 30 s
            - true
        On HTTPD_QUEUE, OT_SESSION or TCPIP_QUEUE past 30 s
            - true
    supervisor_step_name(step) -> "sleep", "httpd_queue", "ot_session", "ot_lock", "tcpip_queue"
    supervisor_tcpip_stalled(last_run_us, started_us, now_us) -> bool
        On a callback run within 60 s
            - false
        On no run for 60 s since the last run (or since the start, none yet)
            - true
supervisor (on board, Task 2)
    On lwIP's thread blocked
        - aborts within ~70 s with "the lwIP thread is stuck" (or "stuck in httpd_queue"), core dump written, reboot
    On a healthy board for hours
        - never aborts
```

## Review Focus

1. The watch timer firing during a long but legitimate step (a radio push holds no br_core session; an HTTP handler
   waits at most 30 s for OpenThread): the limits sit above them; check none of the probes can legitimately last longer.
2. The esp_timer task itself blocked: then nothing aborts (as today); note it, no fix.

---

### Task 1: Hang watch in the supervisor

**Files:** create `p4/components/supervisor/supervisor_core.c`, `include/supervisor_core.h`,
`test_host/` (CMakeLists, main/test_supervisor_core.c, sdkconfig.defaults like other components' host tests); modify
`supervisor.c`, `include/supervisor.h` (constants), `CMakeLists.txt` (linux target builds only the core).

- [ ] **Step 1:** host tests for every `supervisor_core` scenario of the skeleton. `make test-host`: fail (no core).
- [ ] **Step 2:** implement `supervisor_core.c`. `make test-host`: pass.
- [ ] **Step 3:** `supervisor.c`: the step and its entry time in atomics, set before each probe and the sleep; the
  `esp_timer` periodic watch (5 s) aborting on `supervisor_step_overrun` or `supervisor_tcpip_stalled` with the texts
  above (the step's name and seconds formatted into a static buffer, no log); the lwIP probe queued each round with
  `tcpip_try_callback`, its callback storing the run time.
- [ ] **Step 4:** `make build`, `make test-host`: pass. Docs: `docs/reference/internals.md` (the supervisor paragraph,
  find it with `grep -n supervisor docs/reference/internals.md`), `docs/troubleshooting.md` (what the new abort texts
  mean). Commit `fix(supervisor): abort with a core dump when lwIP or the supervisor itself is stuck`.

### Task 2: On the boards that hang

- [ ] Test build (`make build-test`) on devkit-a and nano-db-a (lease them; re-read `app.version`); leave them running
  with the console captured until one hangs (or 24 h).
- [ ] On an abort: the reason in the boot log; `idf.py coredump-info` (or `esp-coredump`) with the build's ELF on the
  dump read from the `coredump` partition: every task's backtrace. Record in `docs/development.md`; the fix for the
  stuck lock gets a plan of its own.
