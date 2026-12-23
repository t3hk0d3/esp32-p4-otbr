# EZSP Detection Budget Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.
> Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The radio mux's firmware detection recognises a SONOFF Dongle Plus MG24 (EmberZNet NCP) as `ezsp`.

**Architecture:** Measured 2026-12-02 (`docs/development.md`, "USB port recovery pass"): the MG24 answers an ASH RST
with RSTACK only after it reboots, between 0.8 s and 1.6 s after the request. Detection waits 800 ms
(`RADIO_MUX_DETECT_EZSP_MS`), so it misses the answer, then sends an ASH RST at 460800 that the rebooting chip takes as
noise; the first ASH RST after detection then goes unanswered (every later one is answered at once, also through
`rcp-proxy`). The DTR/RTS line state is not the cause: the dongle runs with both asserted (the radio mux's choice). The
fix is the EZSP step's budget and the cap that bounds the whole detection; the probe order stays.

**Tech Stack:** C (ESP-IDF v6.1), Unity host tests (`p4/components/radio_mux/test_host`).

**Spec:** `docs/superpowers/specs/2026-11-15-more-p4-boards-design.md` (section 3.11, firmware detection).

**Styleguide:** `STYLEGUIDE.md` (fixed values as header constants, one `TEST_CASE` per effect, `"On <scenario>:
<effect>"`).

## Global Constraints

- `RADIO_MUX_DETECT_EZSP_MS` 800 → 2000; `RADIO_MUX_DETECT_CAP_MS` 3000 → 4500. Every other step budget, the probe order
  and the baud list stay.
- A spinel RCP is still found in its first step (unchanged timing); only a device that answers nothing earlier waits
  longer (worst case 4.5 s instead of 3 s).
- No change to the proxy, the line state or the USB transport.

## BDD skeleton

```
radio_mux_detect (detect.c)
    EZSP step at 115200
        On an ASH RSTACK 1500 ms after the RST (an EmberZNet NCP rebooting)
            - finishes with ezsp at 115200 (no step at 460800 runs)
        On no answer within 2000 ms
            - moves to EZSP RST at 460800
    the whole detection
        On no answer at all
            - ends at the 4500 ms cap, firmware unknown
```

## Review Focus

1. A Thread or Zigbee dongle now waits up to 4.5 s in detection when it answers nothing: a plug-in to listed time goes
   up for unknown devices only; check nothing upstream times out at 3 s (the radio mux's detect wait, the API's
   `detecting` state, page texts that say "about 3 s").

---

### Task 1: The EZSP budget and the cap

**Files:** `p4/components/radio_mux/include/radio_mux_detect.h` (constants and their comment),
`p4/components/radio_mux/test_host/main/test_detect.c`, `docs/radios.md` (the "about 3 s" line), any upstream wait found
by Review Focus 1.

- [ ] **Step 1:** Update the two existing budget tests ("moves to EZSP RST at 115200 for 800 ms", "... at 460800 until
  the 3000 ms cap") to the new values, and add "On an ASH RSTACK 1500 ms after the RST: finishes with ezsp at 115200".
  Run `make test-host`: the new and changed cases fail.
- [ ] **Step 2:** Change the two constants and the header comment (the cap now leaves the last EZSP step 700 ms).
- [ ] **Step 3:** `grep -rn "DETECT_CAP_MS\|3000\|about 3 s" p4/components docs` for waits or texts tied to the old cap;
  update them. `make test-host`, `make build`: pass.
- [ ] **Step 4:** Commit `fix(radio_mux): give EZSP's reset answer 2 s in firmware detection`.

### Task 2: On the board (one app OTA)

- [ ] moddevkit-a (lease, re-read `app.version`), MG24 behind the passive hub: replug it; the channel shows firmware
  `ezsp`; `rcp-proxy` on it; the first ASH RST through TCP gets RSTACK. CC2674P10 still `znp`, the nano still `spinel`.
- [ ] Record in `docs/development.md`; commit `docs: MG24 detected as ezsp on board`.
