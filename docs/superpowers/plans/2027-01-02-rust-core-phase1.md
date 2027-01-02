# Rust migration, phase 1: foundation and the mDNS filter. Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the firmware's mDNS packet filter is safe Rust, and the build, checks and CI are ready for the next ports.

**Architecture:** a new component `rust_core` builds one static library from a cargo workspace: `core` (logic, no
`unsafe`) and `ffi` (the C entry points). `netcfg` links it in place of `dns_packet.c`; the C header and its callers do
not change. The steps shared with Ziggurat's Rust build move into one script.

**Tech Stack:** Rust 1.100 (stable, `no_std`, edition 2024), ESP-IDF v6.1.1, CMake, Bash, Unity, pytest. No third-party
crates.

**Spec:** `docs/superpowers/specs/2026-12-24-rust-migration-design.md` (approved 2026-12-25, cited as "S" with its
section).

**Styleguide:** `STYLEGUIDE.md`. It has no Rust section, so Task 1 starts by adding one; every later task follows it.

**Branch:** `feat/rust-core` from master 61b21aaa or later. One pull request.

## Tried while planning

Checked on 2027-01-02 with the spike's code:

- It builds with Rust 1.100.1 for the P4 and for the host. The whole P4 library holds no panic function.
- The lints of S 5.4 reject 20 arithmetic operations in it, so the filter is reworked, not copied.
- The library also carries Rust's own `memcpy`, `memset` and `memcmp`. They are weak symbols, and the firmware links
  ESP-IDF's. Nothing guards that today; Task 2 adds the check.
- 32 members of the library are soft-float and must be dropped, as for Ziggurat.
- Since v1.0.0 neither `dns_packet.c`, its header nor its tests changed.

## Global constraints

- Compiler: channel `1.100`, pinned once in `p4/rust-toolchain.toml`. Targets: `riscv32imafc-unknown-none-elf`, and the
  host for tests.
- `core` has `#![forbid(unsafe_code)]`. `unsafe` exists in `ffi` only, each block with a `SAFETY:` comment.
- No third-party crates, no allocation and no logging in Rust.
- `netcfg_dns.h` keeps its declarations. No existing test case is edited.
- Limits (S 5.6): image at most +2 KB; no static RAM growth; at least 1 KB free stack in the `mdns` and `tcpip` tasks; at
  most 1 percentage point more CPU in each at the same load.
- The pull request never leaves two versions of the filter on master.
- No flashing inside a task; one board pass in Task 7.

## Review focus

Conditions the spec implies but does not spell out. Each has a test in the task named.

1. A PC with a distribution's `cargo` and no `rustup` (the maintainer's own): the pinned version in Docker is used, never
   the system's. Task 2.
2. Several host test projects building at once: each has its own output directory and none fails. Task 2.
3. No network after the first build: an unchanged source runs no cargo, and a host build in Docker needs no download.
   Task 2.
4. A new compiler pin: both Rust libraries are rebuilt. Task 1 and 2.
5. A legal but odd name from the LAN (a dot or a NUL inside a label, 127 pointers): same result as before. Task 4.

## Files

| File | Responsibility |
|---|---|
| `p4/rust-toolchain.toml` | moved from `p4/components/zigbee/`; the only pin; also lists `rustfmt` and `clippy` |
| `tools/rust_archive.sh` | Bash functions both Rust builds source: pin, binutils, soft-float members, imports |
| `p4/components/rust_core/CMakeLists.txt` | the component: build step and prebuilt library; requires no component |
| `p4/components/rust_core/Cargo.toml`, `Cargo.lock` | workspace, lints, release profile |
| `p4/components/rust_core/core/src/lib.rs`, `core/src/netcfg/dns.rs` | the filter |
| `p4/components/rust_core/ffi/src/lib.rs`, `ffi/src/netcfg_dns.rs` | panic handler; the C entry point and its layout |
| `p4/components/rust_core/tools/build.sh` | builds the library for one target |
| `p4/components/rust_core/tools/check_archive.sh` | the library check |
| `p4/components/rust_core/tools/lint.sh` | `rustfmt` and `clippy` |
| `p4/components/rust_core/compare/` | comparison driver `compare.c`, `compare.h`, `run.sh` |
| `p4/components/netcfg/rust_layout.c` | the C side of the layout assertions |
| `p4/components/netcfg/test_host/main/dns_gen.c`, `.h` | packet generator |
| `tools/tests/test_rust_*.py` | tests of the scripts and of the built image |
| `p4/components/netcfg/dns_packet.c` | deleted in Task 6 |

One change from S 5.2: `compare/` is a small C program, not a crate. Calling the old C code from a crate would need a
third-party build helper, and the C side must run under the sanitizers anyway.

---

### Task 1: Styleguide, one compiler pin, shared archive steps

**Files:** modify `STYLEGUIDE.md`, `p4/components/zigbee/tools/build_staticlib.sh`,
`p4/components/zigbee/build_ziggurat.cmake`, `.github/workflows/build.yml`, `docs/building.md`; move
`rust-toolchain.toml`; create `tools/rust_archive.sh`, `tools/tests/test_rust_archive.py`.

**Produces**, for sourcing in Bash. Each dies with a message on a failure:
- `rust_channel`: prints the pinned channel.
- `rust_binutil <ar|nm|objcopy|ranlib|readelf>`: prints the path of the riscv32-esp-elf tool.
- `rust_drop_soft_float <lib>`
- `rust_imports <lib>`: prints the symbols the library needs and does not define, one per line, sorted.
- `rust_forbid_allocator <imports>`

```
tools/rust_archive.sh
    rust_channel
        On the pin file
            - prints the channel
        On a file without a channel
            - fails and names the file
    rust_binutil
        On a tool on PATH
            - prints that path
        On a tool only in the ESP-IDF tools directory
            - prints the highest version's path
        On no such tool
            - fails and says to activate ESP-IDF
    rust_drop_soft_float
        On a library with soft-float members
            - removes them and prints their names
            - keeps every other member
        On two members of the same name
            - fails and names them
        On a member that is not an object file
            - fails and names it
    rust_imports
        On a symbol one member needs and another defines
            - does not print it
        On a symbol no member defines
            - prints it once
    rust_forbid_allocator
        On malloc, calloc, realloc, free or any heap_caps_*
            - fails and names them
        On none of them
            - succeeds

ziggurat build
    build_staticlib
        On the pinned submodule
            - exports and imports the same symbols as before the move
    CMake step
        On a changed p4/rust-toolchain.toml
            - rebuilds the library
```

- [ ] **Step 1:** add the section "Rust (`p4/components/rust_core/`)" to `STYLEGUIDE.md` with the rules of S 5.1, the
  layout of S 5.2 and the boundary rules of S 5.3, as short bullets. Reword the two bullets "Functions return `esp_err_t`"
  and "Host tests live in ..." only if they contradict it.
- [ ] **Step 2:** build Ziggurat's library on the unchanged branch and save its lists of defined and undefined symbols.
- [ ] **Step 3:** write `test_rust_archive.py` from the skeleton, with small objects compiled by `riscv32-esp-elf-gcc`.
  Without that compiler the tests skip. Run it: it fails, the script is missing.
- [ ] **Step 4:** create `tools/rust_archive.sh` by moving the code out of `build_staticlib.sh`; source it there. The
  radium edit, the patches, the heap rename and the two Ziggurat-only checks stay where they are.
- [ ] **Step 5:** move the pin file, add `components = ["rustfmt", "clippy"]`, and change the three places that read it:
  the script, `build_ziggurat.cmake` (`DEPENDS`) and the CI step "Install Rust for ziggurat" (now `cd p4`). Update the
  path in `docs/building.md`.
- [ ] **Step 6:** run the tests and a P4 build. Expected: pass, and both symbol lists equal those of Step 2.
- [ ] **Step 7:** `make lint`; commit `build(zigbee): one Rust pin and shared archive steps`.

### Task 2: The `rust_core` component with an empty library

**Files:** create the component without `core/src/netcfg/`, `ffi/src/netcfg_dns.rs` and `compare/`; create
`tools/tests/test_rust_core_build.py`, `test_rust_check_archive.py`, `test_rust_link.py`; modify
`p4/components/netcfg/CMakeLists.txt` and the top `CMakeLists.txt` of the six host test projects that build netcfg:
`netcfg/test_host`, `netnames/test_host`, `diag/test_host`, `metrics/test_host`, `device_api/test_host`,
`device_api/test_host_c5`; the image check step in `build.yml`.

**Consumes:** Task 1's functions.

**Produces:**
- `tools/build.sh <out dir> <linux|esp32p4>`: writes `<out dir>/librust_core.a`.
- `tools/check_archive.sh <lib> <header>...`: exit 0, or a message and exit 1.
- CMake: a component `rust_core` that others name in `PRIV_REQUIRES`. Its list of checked headers is the variable
  `RUST_CORE_HEADERS` in its `CMakeLists.txt`, empty for now.

Decisions:
- Cargo runs on the PC only when `rustup` has the pinned toolchain with the needed target. Otherwise it runs in
  `rust:<channel>-slim`. A host build in that container runs with the network off.
- Output goes to the project's own build directory.
- The library check runs at the end of `build.sh`, for the P4 target.
- Release profile: size-optimised, fat LTO, one codegen unit, `panic = "abort"`. The `ffi` crate is `staticlib` only. The
  panic handler calls C's `abort`.
- Workspace lints, all `deny`: `clippy::indexing_slicing`, `unwrap_used`, `expect_used`, `panic`, `unreachable`,
  `arithmetic_side_effects`, `undocumented_unsafe_blocks`.

```
rust_core library check
    check_archive
        On a clean library
            - succeeds and prints the imported symbols
        On a library with a Rust panic function
            - fails and names the symbol
        On an import of malloc, calloc, realloc, free or heap_caps_*
            - fails and names the symbol
        On an exported function that no given header declares
            - fails and names the function
        On the weak memory functions of Rust's own runtime
            - succeeds
        On a strong memcpy, memmove, memset or memcmp
            - fails and names the function
        On a soft-float member that is left over
            - fails and names the member
        On a file that is missing or is not a library
            - fails with a message

rust_core build
    build.sh
        On the linux target
            - writes a library for the PC
        On the esp32p4 target
            - writes a library with the P4's float ABI and runs the library check
        With rustup and the pinned toolchain
            - runs cargo on the PC with that toolchain
        With a cargo that is not rustup's
            - does not call it, builds in Docker with the pinned version
        Without rustup and without Docker
            - fails and names both ways to install
        For the linux target in Docker on a PC that is not Linux
            - fails and says that rustup is needed
        In Docker
            - leaves files that belong to the calling user
            - has no network for the linux target
    CMake step
        On a changed Rust source, manifest, script or pin
            - the next build rebuilds the library
        On no change
            - the next build does not run cargo
        On six host test projects built at the same time
            - all succeed

built P4 image
    link map
        On every firmware target
            - memcpy, memmove, memset and memcmp do not come from a Rust library
```

- [ ] **Step 1:** write `test_rust_check_archive.py` from the skeleton (objects from `riscv32-esp-elf-gcc`); run, it
  fails. Write `check_archive.sh`; run, it passes. A panic function is any symbol whose name contains `core9panicking`,
  `rust_begin_unwind` or `panic_fmt`.
- [ ] **Step 2:** write the `build.sh` cases of `test_rust_core_build.py` with fake `cargo`, `rustup`, `docker` and
  `uname` on `PATH`, as `test_build_all.py` does for `idf.py`; run, they fail. Write the workspace and `build.sh`; run,
  they pass.
- [ ] **Step 3:** write the component's CMake file. Use `CONFIGURE_DEPENDS` globs as `build_ziggurat.cmake` does, and
  `add_prebuilt_library`. Add `rust_core` to netcfg's `PRIV_REQUIRES` on both targets and to `EXTRA_COMPONENT_DIRS` of
  the six projects.
- [ ] **Step 4:** run `make test-host`. Expected: every project passes. Run it again with the network off. Expected: the
  same, with no cargo output. Touch one Rust file: the library is rebuilt.
- [ ] **Step 5:** write `test_rust_link.py`. It reads the `p4.map` of every target and skips those not built; run it in
  CI's "Board descriptor and radio chip" step, where a skip already counts as a failure. Run `make build`, then the
  test. Expected: pass for the default target.
- [ ] **Step 6:** `make lint`; commit `build(rust_core): component for Rust code, with a checked library`.

### Task 3: Lint and CI

**Files:** create `p4/components/rust_core/tools/lint.sh`; modify `.pre-commit-config.yaml`, `Makefile`,
`.github/workflows/build.yml`, `docs/building.md`, `docs/development.md`.

**Produces:** `make rust-lint`, and a pre-commit hook limited to `^p4/(components/rust_core/|rust-toolchain\.toml)`.

```
lint.sh
    On formatted code without findings
        - succeeds
    On code rustfmt would change
        - fails and prints the difference
    On an index expression or unchecked arithmetic in core or ffi
        - fails and names file and line
    Without the pinned toolchain on the PC
        - runs in Docker
```

- [ ] **Step 1:** write `lint.sh`: `cargo fmt --check`, then `clippy -D warnings` for the P4 target. Same choice of host
  or Docker as `build.sh`.
- [ ] **Step 2:** check each failing case once by hand with a temporary edit, and undo it. No automated test: it would
  only test rustfmt and clippy.
- [ ] **Step 3:** add the make target and the hook. In CI, install the pinned toolchain in the `host-tests` job too, and
  run `make rust-lint` there, because CI has no lint job.
- [ ] **Step 4:** document the Rust build: what is needed (building.md), and how to add a module (development.md, a short
  list after S 5.5).
- [ ] **Step 5:** `make lint`; commit `ci: lint and build Rust in both jobs`.

### Task 4: Missing tests, generator and comparison, against the C version

**Files:** modify `netcfg/test_host/main/test_dns_packet.c` (new cases only) and `main/CMakeLists.txt`; create
`dns_gen.c`, `dns_gen.h`, `rust_core/compare/`, `tools/tests/test_rust_compare.py`; modify `Makefile`.

**Produces:**
- `uint32_t dns_gen_next(dns_gen_t *gen)` and `size_t dns_gen_packet(dns_gen_t *gen, uint8_t *out, size_t cap)`;
  `dns_gen_t` holds the seed's state, so a seed always gives the same packets.
- `compare.h`: a module supplies `compare_module_t` with a name, a generate function and a run function that returns
  `COMPARE_VALID`, `COMPARE_MALFORMED` or `COMPARE_DIFFERENT`.
- `make rust-compare MODULE=<name> COUNT=<n>` (default 10,000,000), split over at most four processes with different
  seeds.

```
netcfg::dns (cases the header promises and no test checks)
    netcfg_dns_filter
        On a packet that breaks off after refused entries
            - returns MALFORMED with zeroed statistics
            - leaves out_len untouched
        On a label that holds a dot or a NUL
            - gives the callback the bytes as they are
            - writes the label unchanged
        On a name that follows 127 pointers
            - reads it
        On a name that follows 128 pointers
            - returns MALFORMED
        On kept questions and no kept record that fits
            - returns REWRITTEN with the header and the questions only
        On a re-written packet
            - asks the callback for every entry a second time, in the same order

compare
    driver
        On equal results for every input
            - succeeds and prints the number of valid and malformed inputs
        On a difference
            - fails and prints the seed and the input bytes
        On less than half valid inputs
            - fails, the run does not count
        On a sanitizer report in the C version
            - fails
    dns module
        On one packet
            - compares result, length, output bytes, statistics and every entry the callback gets
```

- [ ] **Step 1:** add the filter cases and run them against C. Expected: pass. A failure is a bug in the C version: stop
  and report it, the fix is a commit of its own.
- [ ] **Step 2:** write `test_rust_compare.py` with tiny fake modules; run, it fails. Write the driver and `run.sh`
  (address and undefined-behaviour sanitizers on the C side); run, it passes.
- [ ] **Step 3:** write the generator: questions and records of types A, PTR, TXT, AAAA, SRV, NSEC and an unknown one;
  pointers mostly to real names; then random byte changes and cuts for a part of the packets. Output sizes vary from
  too small to ample.
- [ ] **Step 4:** write the dns module with C on both sides and run 1,000,000 inputs. Expected: no difference, at least
  half valid, each of the four results and left-out records seen.
- [ ] **Step 5:** `make lint`, `make test-tools`; commit `test(netcfg): DNS filter cases, generator and comparison`.

### Task 5: The filter in Rust

**Files:** create `core/src/netcfg/dns.rs`, `ffi/src/netcfg_dns.rs`, `netcfg/rust_layout.c`; modify `rust_core` and
`netcfg` `CMakeLists.txt` and the compare module.

**Consumes:** `netcfg_dns_filter` exactly as `netcfg_dns.h` declares it.

**Produces**, in `core`: `filter(input: &[u8], out: &mut [u8], keep: impl FnMut(&Entry) -> bool) -> Filtered`, with
`Filtered { outcome, len, stats }`.

Contract: the whole skeleton of S 7.2 and the cases of Task 4. In addition:

```
layout of the types that cross the boundary
    On netcfg_dns_entry_t and netcfg_dns_stats_t
        - size and every field offset are asserted in C and in Rust, for 32 and 64 bits
    On netcfg_dns_result_t and netcfg_dns_section_t
        - size and every value are asserted in C and in Rust
    On a difference
        - the build fails

netcfg_dns_filter at the boundary
    On a NULL input with length 0
        - returns MALFORMED
    On a NULL output with capacity 0
        - returns UNCHANGED, EMPTY or MALFORMED as the packet demands, writes nothing
```

- [ ] **Step 1:** add the two boundary cases to the Unity tests; they pass with C.
- [ ] **Step 2:** write `dns.rs`, starting from the spike's `netcfg/dns_rs/src/filter.rs` (uncommitted in this worktree), with checked arithmetic so
  that `make rust-lint` passes without an `allow`.
- [ ] **Step 3:** write the boundary and the assertions, and list `netcfg_dns.h` in `RUST_CORE_HEADERS`. Check both
  callers again for overlapping buffers; on 2027-01-02 both use separate static ones.
- [ ] **Step 4:** drop `dns_packet.c` from netcfg's sources on both targets (the file stays for the comparison). Run
  `make test-host`. Expected: every project passes. Check in the map file that `librust_core.a` provides the function.
- [ ] **Step 5:** change one field's order on the Rust side by hand. Expected: the host build and the P4 build fail. Undo.
- [ ] **Step 6:** `make rust-compare MODULE=dns`. Expected: 10,000,000 inputs, no difference. A difference is settled by
  the header.
- [ ] **Step 7:** `make build`, `make sizes`. Expected: at most +2 KB, no static RAM growth.
- [ ] **Step 8:** commit `feat(netcfg): mDNS packet filter in Rust`.

### Task 6: Remove the C version

**Files:** delete `dns_packet.c`, `compare/`'s dns module and the spike's `netcfg/dns_rs/` (never committed); modify
`test_dns_packet.c`, `p4/components/PATCHES.md` (entry 13 names the file), `CHANGELOG.md`.

```
netcfg::dns with generated packets
    netcfg_dns_filter
        On 100,000 generated packets from fixed seeds
            - writes nothing behind the output
            - a re-written packet parses, and keeping everything leaves it UNCHANGED
            - statistics are zero for every MALFORMED result
```

- [ ] **Step 1:** add the test, built on the generator. Run it with the Rust filter. Expected: pass, in under 5 seconds.
- [ ] **Step 2:** delete the files. The driver and its tests stay for phase 2.
- [ ] **Step 3:** changelog, under Changed: the mDNS filter for split networks is now written in Rust; no change in
  behaviour.
- [ ] **Step 4:** `make test`, `make lint`, `git grep dns_packet.c` outside `docs/superpowers`. Expected: pass, no hit.
- [ ] **Step 5:** commit `refactor(netcfg): drop the C version of the mDNS filter`.

### Task 7: Every target, review, board pass, pull request

No BDD skeleton: this task adds no code.

- [ ] **Step 1:** `make build-release`, then `test_rust_link.py` and `test_target_images.py`. Expected: pass, nothing
  skipped. Note the image sizes against master.
- [ ] **Step 2:** review the branch, with a separate look at `ffi/` alone (S 8). Fix what it finds.
- [ ] **Step 3:** board pass on `p4-otbr-a`, leased through the clerk. Note the version, back up the flash, and restore it
  at the end. Build a test image of master and one of the branch, and on both:
    - run the mDNS cases of `p4/pytest/test_vlan.py`, including the two of pull request 95 and, if the C6 peer is free and
      you agree to its use, those that need a Thread peer;
    - apply the load of phase 0 (40 queries/s and 100 reflected packets/s for 75 s), then 20,000 mangled packets;
    - read stack and CPU from `GET /device/diag`.
  Expected: the limits above, equal malformed counts, no restart, both networks still answer.
- [ ] **Step 4:** write the results into S section 6 and set its next step to phase 2.
- [ ] **Step 5:** ask before pushing and opening the pull request.

## Spec coverage

| S | Task |
|---|---|
| 5.1 styleguide, 5.2 layout and pin | 1, 2 |
| 5.3 boundary | 5 |
| 5.4 cannot panic | 2 (check), 3 (lints), 4 and 6 (malformed input) |
| 5.5 port steps | 4, 5, 6, 7 |
| 5.6 limits | 5 (size), 7 (stack, CPU) |
| 7.1, 7.2 skeletons | 1 to 6 |
