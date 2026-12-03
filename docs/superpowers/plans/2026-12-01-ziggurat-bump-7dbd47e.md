# Bump Ziggurat to upstream main (7dbd47e)

Branch: `feat/ziggurat-bump-7dbd47e`, from `origin/master` (`ef676cc9`). Styleguide: `STYLEGUIDE.md`. Follows
`2026-11-15-ziggurat-bump.md` (6c35405, PR #64). Status: approved, implemented, on-board pass done 2026-12-01 (NANO-DB, C5 radio).

BDD skeleton: skipped. The bump needs no change to our C code (the C header and platform imports are the same) and
only a rebase of a patch; behaviour is covered by the existing host tests and `test_zigbee.py`.

## What changes upstream

`6c35405` → `7dbd47e`, 22 commits. Stack fixes, all inside the Rust crates:

| Area | PRs |
|------|-----|
| Link status and LQA: better LQA, debounced gratuitous link statuses, early link status for new routers gated | #144, #145, #151, #153 |
| Routing: fewer route-request storms, relay only the first or a cheaper copy, equal-cost relay, router mode | #109, #128, #130, #149 |
| Security and joins: authenticate children on their first secured frame, reissue the pending link key, ignore a Request-Key without a link key, reset the APS frame counter for a new key, drop a stale leave on rejoin | #127, #129, #133, #134, #135 |
| Robustness: crash when a retry tunable is 255, radius 0 means default, saturated Mgmt_Lqi/Rtg table sizes, neighbor address refresh | #126, #131, #138, #139 |
| New: standalone router base, nRF52840 firmware | #150, #81 |

Host protocol: new commands `AddEndpoint` (0x3A), `SetManufacturerCodes` (0x3B), `SetConcentrator` (0x3C), and a
`depth` field taken from reserved bits. Additive: the zigpy-ziggurat in HA keeps working; it uses them once it knows
them. The WebSocket bridge on the board passes frames through, so nothing changes here.

Checked already:
- `crates/ziggurat-ot/include/ziggurat.h` is unchanged: same `ziggurat_platform_*` imports and signatures.
- `ziggurat-ot` only gains an `nrf52` feature (with `embedded-alloc`); the `esp-idf` path is untouched.
- `firmwares/glue/ziggurat_glue.cpp` changes are nRF52 and OpenThread API ≥ 606 only; nothing for `platform.c`.
- radium 0.7 is still in the lock file (archive fix-up still applies); MSRV is still 1.98.

## The one break

`patches/ziggurat-ot-log.patch` no longer applies: its `Cargo.lock` hunk anchors on `"riscv"` following
`"embassy-time-queue-utils"`, and upstream inserted `"embedded-alloc"` between them. The `Cargo.toml` and source hunks
still apply. Fix: regenerate the patch against `7dbd47e` (same content, new lock context), keeping its commit message.

## Steps

1. Branch from `origin/master`; bump the submodule to `7dbd47e`.
2. Regenerate `patches/ziggurat-ot-log.patch` against `7dbd47e`; `git apply --check` it.
3. `make test-host` (zigbee project) and `make build`; check the version string reads `0.1.0+7dbd47e` and the archive
   checks pass.
4. CHANGELOG entry under Unreleased.
5. Lean on-board pass (clerk lease, version noted and put back, ch 20): the same five `test_zigbee.py` tests as last
   time (form + energy scan, radio reset, heap vs idle, latency p50, join + toggle with repeated router pairing).
   Router peer: c6-f9c4 (`zigbee_test_device`) if free, else c6-6403 (`s2q_zbpeer`) as last time.
6. Commit, then PR on your go.

## Verification commands

```
make test-host 2>&1 | tee <scratch>/host_tests.log
make build 2>&1 | tee <scratch>/build.log
```

## On-board pass (2026-12-01)

p4-otbr-a was not connected, so the pass ran on nano-db-a (P4 v3.2, ESP32-C5 radio, `builtin-c5`) with a test build of
the more-boards branch (`2daea9d`) plus this bump; the router peer was c6-6403 running `tools/zigbee_test_device`.
First Zigbee run on a C5.

- Form + energy scan, radio reset, heap vs idle: pass.
- Join + toggle and latency: pass; 12 joins (zigpy removing the device in between) in 7.5-13.6 s; on/off p50 44 ms.
- A factory-reset device rejoining while zigpy still knows it times out ("Verify key hash mismatch", then leave). Same
  on `6c35405` (A/B on the same rig), so not from this bump. Once in that state the test device's association requests
  fail locally (status 3) until it reboots; reset the peer before a run.
