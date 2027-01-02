# Moving the P4 firmware from C to Rust: phased plan

Status: approved 2026-12-25. Phases 0 and 1 are done, their results are in section 6. Phase 2 is next and gets its own
plan.

This is the plan for the whole move. Each phase gets its own implementation plan in `docs/superpowers/plans/` when it
is next, written against the code as it is then, and is approved on its own.

## 1. Why, and what counts as done

**Goal:** safe code. Code that reads bytes from outside the board must not be able to read or write out of bounds,
whatever the bytes are, and must stay that way when somebody changes it later.

**What Rust gives here, and what it does not**

- It gives a guarantee where C needs care. The spike's fuzzing found no memory error in the C filter it replaced, so
  this plan is insurance for future changes, not a repair of known bugs.
- It does not by itself fix state, ordering or protocol mistakes, which, by commit title, are most of this
  repository's firmware fixes. Phase 6 can help with some of them.
- Safe Rust can still stop the board: an index out of range panics, and a panic is a reboot. "Cannot panic" is
  therefore a separate rule with its own check (section 5.4).

**Goals**

1. Every hardware-free module that parses outside bytes is in Rust, with no `unsafe` in the parsing code (phases 1-5).
2. No behaviour change. The C headers, the API, the log texts and the existing host tests stay as they are.
3. Every phase can be the last one, and leaves the repository consistent.

**Non-goals**

- Replacing ESP-IDF, OpenThread, lwIP, the prebuilt `libopenthread_br.a` or the vendored components.
- The radio firmware (`radio_updater`, `radio_rcp`, `radio_installer`). It runs on other chips and needs another Rust
  target, so `common/rcp_sync_proto`, which it shares with the P4, stays C.
- Porting stable C for its own sake, or reaching a percentage of Rust.

**Would make this a failure even if it works:** two versions of a module side by side on master, a boundary with so much
`unsafe` that the risk only moved there, or a build that contributors can no longer run.

## 2. Approaches

| | Approach | For | Against |
|---|---|---|---|
| **A (picked)** | Bottom-up: one hardware-free module at a time, behind its unchanged C header, parsers of outside bytes first | Existing Unity tests are the contract; each step is small and can be reverted; most safety per line | C and Rust side by side for a long time; a boundary to keep right |
| B | Top-down: a Rust application on `esp-idf-svc` that calls the C components | Rust owns tasks and drivers early | Needs a nightly compiler and a tier 3 target; starts with the code that has no host tests; the untrusted bytes stay in C longest |
| C | New code only: no ports, new modules in Rust | Almost no cost | Today's parsers stay as they are |
| D | Stay in C, add fuzzing and sanitizers to CI | Cheapest; finds real bugs | Finds bugs, does not exclude them; every later change needs the same care |

A was picked in the conversation, with the order: BGP and RIPng messages, USB/IP, radio protocol parsers, then
logic-only modules, then ESP-IDF code last, if at all. A contains the useful half of D: every port is fuzzed against
the C version, which runs under the address and undefined-behaviour sanitizers.

## 3. What the spike showed (2026-12-24)

`netcfg/dns_packet.c`, the mDNS packet filter, was ported behind `netcfg_dns.h`. The code is uncommitted in the worktree
`nice-sammet-1bd6dc` and is throwaway.

| Question | Result |
|---|---|
| Existing tests, unchanged | 267 of 267 `netcfg` cases pass with C and with Rust |
| Same behaviour | 10.1 M generated packets, about 6.5 M of them valid, no difference |
| `unsafe` | 3 blocks, all in the 75-line boundary; none in the 370-line filter |
| Panic code in the P4 object | none |
| P4 image with Ziggurat | links; +1,280 bytes, no static RAM |
| Stack | about 1,010 bytes against 820 in C, added up from the compiled frames |
| Two own Rust libraries in one image | link, when the crate is built as `staticlib` only (checked in a small test link, not in the firmware) |

**Not known at that point:** it had never run on a board, and real stack use and speed were not measured. Phase 0 answered
these. Still open: only the default firmware target was built (phase 1, step 6).

The last table row corrects an earlier statement that a second library would clash. That came from the spike also
building an `rlib`, which seems to turn link-time optimisation off and leave the panic handler in the archive.

## 4. Phases at a glance

| Phase | Content | C lines | Test cases today | Outside bytes come from |
|---|---|---:|---:|---|
| 0 | Board check of the spike's filter | - | - | - |
| 1 | Foundation, and the mDNS filter done properly | 321 | 38 | any host on the LAN |
| 2 | BGP and RIPng messages | 830 | 67 | routers and any host on the backbone |
| 3 | USB/IP protocol and USB descriptors | 410 | 57 | USB/IP clients, any USB device |
| 4 | Radio framing, detection, RCP probe answers | 753 | 100 | radios, RCP proxy clients |
| 5 | The remaining readers of outside bytes | about 1,000 | per module | Thread devices, HTTP, GitHub, serial |
| 6 | Logic-only modules, chosen one by one | up to about 6,950 | per module | - |
| 7 | ESP-IDF code: a decision, not a commitment | - | - | - |

Lines are whole `.c` files; test cases are counted by `TEST_CASE` lines.

Phases 0 to 2 run in order. Phases 3 and 4 do not depend on each other. **Phases 1 to 4 are the core of the goal**; after
phase 4 the plan is reviewed before anything else starts.

**Open pull requests:** PR 94 (VLAN stage 3) changes `netcfg/CMakeLists.txt` and the `Makefile`; PR 93 (login) changes
`STYLEGUIDE.md` and the `Makefile`. Phase 1 touches all three, so it starts after both are merged. Phase 0 does not wait.

## 5. Rules for every phase

### 5.1 Styleguide

The project's styleguide is `STYLEGUIDE.md`, enforced by `make lint`. It has no Rust section. **The first step of phase 1
adds one**, with these rules:

- **Format and lint:** `rustfmt` with default settings and `clippy` with warnings as errors, both run by `make lint`. CI
  runs no lint job today, so the host-test job runs the two Rust checks itself.
- **Naming:** Rust's own (`snake_case` functions and files, `PascalCase` types). Exported functions keep the C name and its
  component prefix.
- **Errors:** safe code returns `Option` or `Result` with a small error enum per module. Only the boundary turns them into
  `esp_err_t`, a NOTIFICATION code or a length of 0.
- **Tests:** the Unity tests in `<component>/test_host/` stay the contract and call Rust through the C header. Rust unit
  tests are added only for what a C test cannot reach. They are nested as module > function > scenario, one test per
  effect.
- **Dependencies:** no third-party crates in phases 1 to 5. A later exception needs its own decision.

### 5.2 Layout

One component, `p4/components/rust_core/`, holding one cargo workspace and producing one static library:

- `core/`: the logic, a `no_std` crate that forbids `unsafe` for the whole crate. One module per C component, for example
  `netcfg::dns`, `routing::bgp_msg`, `usbip::proto`, `radio::hdlc`.
- `ffi/`: the boundary, the only crate with `unsafe`, built as `staticlib` only. One file per C header. It checks pointers
  and lengths, builds slices, calls `core`, converts the result.
- `compare/`: runs on the host only. It feeds the same generated input to the C and the Rust version. (As built: a C
  program, not a crate; a crate would need a third-party helper to compile the old C code.)
- The component's CMake file and build script. The component requires no other component, so any component can require
  it without a cycle.

One library rather than one per component is a choice, not a necessity: one build step, one set of checks, and shared
code is linked once.

The compiler is pinned once. `rust-toolchain.toml` moves from `p4/components/zigbee/` to `p4/`, so Ziggurat and
`rust_core` always use the same version. The target stays `riscv32imafc-unknown-none-elf` on the stable compiler. The
steps that both libraries need (finding the binutils, dropping soft-float members) move from
`zigbee/tools/build_staticlib.sh` to a shared script.

### 5.3 The boundary

- **The C header is the source of truth** and does not change in a port. No header is generated from Rust.
- **Struct layouts are asserted on both sides**, at compile time, for the 64-bit host and the 32-bit P4: size and offset
  of every field that crosses. A mismatch fails the build.
- **An enum or a number from C is never assumed valid.** It crosses as an integer and is converted with a check.
- **All-zero memory is a valid value** of every struct C allocates, because C code clears structs with `memset`.
- **Input and output must not overlap.** Overlapping Rust slices are undefined behaviour even where the C code happened to
  work. Every port checks its callers for this, and the boundary copies where a header allows overlap.
- **No mutable borrow is held across a callback that can call back in.** `zigbee/spinel_client.c` does exactly that: a
  frame arrives while a request waits. That is why it is in phase 6 and not with the other radio code.
- Rust allocates no memory and does not log. C keeps both.
- Every `unsafe` block has a comment that says why it is sound.

### 5.4 "Cannot panic"

Three layers, all of which fail the build or CI:

1. Clippy rejects indexing, `unwrap`, `expect`, `panic`, `unreachable` and unchecked arithmetic in `core/` and `ffi/`.
2. A check of the built P4 library fails when it contains any Rust panic function, imports an allocator, or exports a
   symbol that no C header declares.
3. The comparison run and the host tests feed malformed input.

If a panic ever happens anyway, the handler calls `abort`, so it shows up as a normal crash with a backtrace.

### 5.5 How one module is ported

1. Check that the host tests cover every sentence of the C header, and add missing cases **against the C version first**.
2. Write the Rust version and its boundary. Both versions exist on the branch only.
3. The unchanged Unity tests pass with Rust.
4. Run the comparison: at least 10 million inputs, at least half of them valid, C under sanitizers. A difference is
   settled in favour of the header. If the C version was wrong, the fix is a separate commit that a release note can name.
5. Delete the C file and its comparison target. The generator stays as a short robustness test of the Rust version with
   fixed seeds.
6. Review, then one batched board pass for the whole phase, then merge. **Master never holds two versions of a module.**
   Going back is a `git revert`.

### 5.6 Limits every phase must meet

| What | Limit |
|---|---|
| Existing host tests | pass, without editing an existing case |
| Panic functions, allocator imports in the library | none |
| `unsafe` outside `ffi/` | none (the compiler enforces it) |
| Image size | at most +2 KB per ported module and +16 KB in total for phases 1-5, from `make sizes` |
| Static RAM | no growth |
| Smallest free stack of every task that calls the ported code | at least 1 KB, from `GET /device/diag` |
| CPU of those tasks at the same load | at most 1 percentage point more |

The numbers are proposals. Flash is not tight (a 2.9 MB image in a slot of at least 6 MB); task stacks are the real limit.

### 5.7 Board work

No flashing inside a task. One batched pass per phase, after the reviews, with a clerk lease for the board and the
running version noted first and restored after.

## 6. The phases

### Phase 0: board check of the spike's filter

**Question:** does Rust code of ours run on the real board as well as it does on the host?

Steps:
1. Lease a board and note its firmware version.
2. Flash a test build with the C filter. Run the mDNS cases of `p4/pytest/test_vlan.py` on a board with split VLANs, then
   a fixed load of mDNS queries. Record `stack_free_min_bytes` and CPU of the `mdns` and `tcpip` tasks.
3. The same with `OTBR_RUST_DNS=1`, after a restart so that the stack minimum starts fresh.
4. Send malformed packets from the LAN and check that the uptime keeps counting.
5. Restore the board.

No BDD skeleton: this phase changes no code, it measures.

**Go on when:** the mDNS tests pass, no restart, and stack and CPU are within 5.6. An earlier measurement had 2,436 of
4,096 bytes free in `mdns` and 2,108 of 3,584 in `tcpip`, so about 190 bytes more should fit.
**Stop when:** it crashes for a reason that lies in mixing the two languages. The outcome is then approach D.

**Result (2026-12-25, `p4-otbr-a`, P4 rev 1.3): go on.** Two test builds of the same commit, one with each filter. The load
was 40 mDNS queries/s on one VLAN and 100 reflected packets/s on the other for 75 s, then 20,000 mangled packets.

| | C | Rust | Limit |
|---|---:|---:|---|
| Split-mode mDNS cases of `test_vlan.py` that need no Thread peer | 9 of 9 (one on a second run) | 9 of 9 | pass |
| Smallest free stack, `mdns` | 2,432 bytes | 2,240 bytes | at least 1 KB |
| Smallest free stack, `tcpip` | 2,108 bytes | 1,932 bytes | at least 1 KB |
| CPU under load (60 s), `mdns` | 4.2 % | 4.3 % | +1 point |
| CPU under load (60 s), `tcpip` | 3.0 % | 3.1 % | +1 point |
| Mangled packets counted as malformed | 6,950 | 6,950 | same |
| Panics or unexpected restarts | none | none | none |

- The first run of one case failed on the C build before it sent a packet: the test read the management VLAN's address
  before the board had one. It passed when repeated.
- Not run: the cases that need a Thread peer. No Thread device's service was therefore checked on the wire.
- **Found on both builds, not caused by the port:** after the mangled packets the board had renamed itself to `...-2` and
  no longer answered mDNS on the Thread backbone VLAN, for at least a minute. The cause was confirmed the same day: the mDNS
  library takes the second VLAN for a duplicate of the first when a record gives a name of the board the first VLAN's
  address, and switches it off (`mdns_priv_pcb_set_duplicate`). A well-formed record under a service name is enough. The
  fix is in `mdns_filter.c`, outside the ported filter, so it holds with either (`p4/components/PATCHES.md`, patch 13).

### Phase 1: foundation, and the mDNS filter done properly

Steps:
1. Add the Rust section to `STYLEGUIDE.md`, the lint hooks and the pinned toolchain in `p4/`.
2. Create `rust_core` with an empty library. Move the shared archive steps out of Ziggurat's build script; Ziggurat's
   library must come out with the same symbols as before.
3. Add the library check, the layout assertions and the comparison harness.
4. Make both CI jobs build Rust. The `host-tests` job has none today. Without a local Rust, both the P4 and the host
   library are built in Docker, as Ziggurat's is now, so `make test-host` needs no new installation.
5. Port the filter by 5.5. The spike's code may be copied after review. Delete `dns_packet.c`, `dns_rs/` and the
   `OTBR_RUST_DNS` switch.
6. Build every firmware target. Describe the Rust build in `docs/building.md` and `docs/development.md`.

**If it stops here:** one parser is safe and the build is ready for new Rust code.

**Result (2027-01-02, `p4-otbr-a`, P4 rev 1.3): done.** Two test builds, master 61b21aa (C) and the branch at db10069
(Rust), with the load of phase 0, which had been run on older code.

| | C | Rust | Limit |
|---|---:|---:|---|
| mDNS cases of `test_vlan.py` that need no Thread peer, with the two of PR 95 | 11 of 11 | 11 of 11 | pass |
| Smallest free stack, `mdns` | 2,148 bytes | 1,968 bytes | at least 1 KB |
| Smallest free stack, `tcpip` | 2,108 bytes | 2,028 bytes | at least 1 KB |
| CPU under load (60 s), `mdns` | 3.8 % | 3.8 % | +1 point |
| CPU under load (60 s), `tcpip` | 3.0 % | 3.1 % | +1 point |
| Mangled packets counted as malformed, of 20,000 | 13,940 | 13,940 | same |
| Release image | 3,036.3 KiB | 3,037.7 KiB | +2 KB |
| Panics or unexpected restarts | none | none | none |

- 10 million generated packets without a difference, 81 % of them valid. Static RAM did not grow.
- **Found in review:** the library also brought Rust's runtime, and unrelated C code took number conversions from it. The
  P4 library now holds our own code only; libc and libgcc give the rest.
- Not run: the cases that need a Thread peer, and a board with a P4 rev 3 chip.

### Phase 2: BGP and RIPng messages

`routing/bgp_msg.c` (485 lines) and `routing/ripng.c` (345 lines), both used by `routing/engine.c` in the `routing` task
(6 KB stack).

- `bgp_msg.c` has no state, so it is the simplest real port. The scapy vectors (`make routing-vectors`) keep checking it.
- `ripng.c` is a codec and a scheduler with state that C allocates inside `routing_engine_t`. It is the first port with a
  shared struct, and all of its time arithmetic must stay wrap-safe.
- The session state machine (`bgp_fsm.c`) and the engine stay C until phase 6.

Board pass: `p4/pytest/test_routing.py`, plus malformed BGP and RIPng messages from a peer.

**Decision at the end of this phase:** from now on, is every *new* hardware-free module written in Rust? Recommended if
the phase met its limits. It is cheaper than any port.

**If it stops here:** everything the routing feature reads from the network is parsed in Rust.

### Phase 3: USB/IP

`usbip/proto.c` (167 lines) and `usbip/core.c` (243 lines). `core.c` reads descriptors of whatever is plugged in.

- The command struct holds a C union. Rust reads the half that the command names, and nothing else.
- `usbip_proto.h` has functions that take fixed-size arrays without a length. The boundary relies on the caller there; the
  port checks each caller and says so in the comment.
- The session engine (`engine.c`, 916 lines) owns buffers across callbacks and stays C until phase 6.

Board pass: `p4/pytest/test_usbip.py`, and one real device attached from Linux.

### Phase 4: radio framing, detection, probe answers

`radio_mux/hdlc.c` (152 lines), `radio_mux/detect.c` (481 lines) and `br_core/otbr_probe.c` (120 lines).

- **Speed matters here.** The HDLC decoder sees every byte from a USB or wired radio, and every byte from RCP proxy
  clients. Measure it before and after, on the host and on the board, before anything else in this phase is ported.
- The decoder keeps a pointer to the caller's buffer between calls, and C reads its `len`, `buf` and error counters
  directly. The struct therefore stays as it is, and the boundary carries more trust than in the other phases.
- `radio_mux_spinel_uint.h` is inline C that `p4/ot_port` compiles into the OpenThread component. It stays for that
  caller. Rust gets its own version, tested with the same values.
- `radio_mux` is also tested for the C5 (`test_host_c5/`). Both test projects must pass.

Board pass: `test_channels.py`, `test_dongle.py`, `test_wired_radios.py`, `test_latency.py`, on radio channels allowed for
tests.

**Review point:** compare what phases 1 to 4 cost with what they gave. Decide whether 5 and 6 are worth it.

### Phase 5: the remaining readers of outside bytes

| Module | Lines | Reads |
|---|---:|---|
| `mesh_scan/srp.c` | 115 | service and TXT data that Thread devices register |
| `radio_hosted/hosted_frame.c` | 127 | frames from the radio chip's factory firmware |
| `radio_console/radio_console_proto.c` | 208 | frames on the serial console |
| `self_update/self_update_core.c` | 250 | the release's version file |
| `device_api/query.c` | 95 | the query part of HTTP requests |
| `rcp_proxy/core.c`, only the ring, first-bytes check and frame cutter | about 200 (estimate) | RCP proxy clients |

Order: as in the table, the least trusted source first. One pull request per module. Before the phase starts, the list is
checked again, because PR 93 (tokens, scopes) and PR 94 (IPv6 rules) add code of this kind.

Not in the list: JSON bodies. They are parsed by cJSON, a library, and our code reads its result.

### Phase 6: logic-only modules, chosen one by one

These read no raw bytes, so memory safety gains less. The possible gain is that the compiler checks that every state and
event is handled. **A module is ported only when** a larger change to it is due anyway, or its fix history shows state
mistakes that Rust's types would have caught.

| Candidate | Lines | Test cases | Note |
|---|---:|---:|---|
| `routing/bgp_fsm.c` | 430 | 38 | best first candidate: small, pure, next to phase 2 |
| `br_core/mode_fsm.c` | 540 | 133 | very well tested |
| `radio_mux/orch_core.c` | 389 | 102 | very well tested |
| `routing/engine.c` | 990 | 100 | after `bgp_fsm` |
| `mesh_scan/scan.c` | 1,491 | 149 | large |
| `radio_mux/core.c` | 1,216 | several files | among the most often changed |
| `usbip/engine.c` | 916 | 52 | owns buffers across callbacks |
| `zigbee/spinel_client.c` | 978 | 161 | last: calls itself again while it waits, needs a new design |

Each gets its own plan with its own skeleton. No total is promised.

### Phase 7: ESP-IDF code

The default answer is no. About 29,000 lines call ESP-IDF, FreeRTOS, lwIP and OpenThread directly, mostly without host
tests, and in Rust most of those calls would be `unsafe`.

Look at it again only when all of these hold: phases 1 to 5 are finished, the ESP-IDF Rust target builds with a stable
compiler, `esp-idf-svc` supports the P4 on the ESP-IDF version used here, and there is a concrete piece of glue that
causes trouble. Even then the first step is a spike.

`esp-hal`, Rust without ESP-IDF, is not an option while boards with P4 revisions below 3.0 are supported.

## 7. Behaviour (BDD skeleton)

The ports change no behaviour. For those blocks the skeleton restates the contract of the C header, and the existing Unity
cases cover most of it. Step 1 of section 5.5 adds what is missing. Phases 0 and 7 have none: they add no code.

### 7.1 Foundation (phase 1)

```
rust_core library check
    check_archive
        On a clean library
            - succeeds and prints the imported symbols
        On a library with a Rust panic function
            - fails and names the symbol
        On an import of malloc, calloc, realloc, free or heap_caps_*
            - fails and names the symbol
        On an exported function that no C header declares
            - fails and names the function
        On a soft-float member that is left over
            - fails and names the member
        On a file that is missing or is not a library
            - fails with a message, does not report success

rust_core build
    build library
        On the linux target
            - produces a library that the host test projects link
        On the P4 target
            - produces a library with the P4's float ABI
        Without a local Rust toolchain
            - builds in Docker with the pinned version
        Without a local Rust toolchain and without Docker
            - fails and says what to install
        On a changed Rust source
            - the next build rebuilds the library
        On no change
            - the next build does not run cargo
    layout assertions
        On a struct whose size or field offset differs between C and Rust
            - the build fails, on the host and on the P4

ziggurat build after the move of the shared steps
    build_staticlib
        On the pinned submodule
            - the library has the same exported and imported symbols as before

compare harness
    compare
        On equal results for every input
            - succeeds and prints the number of valid and malformed inputs
        On a difference
            - fails and prints the seed and the input bytes
        On fewer valid inputs than the required share
            - fails, the run does not count
        On a sanitizer report in the C version
            - fails
```

### 7.2 mDNS filter (phase 1)

```
netcfg::dns
    netcfg_dns_filter
        On a packet of which everything is kept
            - returns UNCHANGED, the output is not written
        On some refused entries
            - returns REWRITTEN with the new length
            - keeps id and flags, writes the counts of the kept entries
            - counts the refused entries per section
        On a kept name that points into a refused record
            - writes the name in full
        On every entry refused
            - returns EMPTY, the output is not written
        On kept entries that do not fit
            - leaves out additional records first, then authority, then answers, and counts them
        On a header and questions that do not fit
            - returns MALFORMED
        On a truncated packet, a pointer loop, a label over 63 or a name over 255 bytes, wrong counts
            - returns MALFORMED with zeroed statistics
            - reads nothing outside the input, writes nothing outside the output
        On no place for statistics (NULL)
            - filters the same
```

### 7.3 Routing messages (phase 2)

```
routing::bgp_msg
    routing_bgp_encode_open / _keepalive / _notification
        On enough room
            - writes the whole message and returns its length
        On an ASN above 65535
            - writes AS_TRANS in My AS and the real ASN in the capability
        On too little room
            - returns 0 and writes nothing
    routing_bgp_encode_update
        On iBGP
            - writes an empty AS_PATH and LOCAL_PREF 100
        On eBGP
            - writes AS_PATH with the local ASN and no LOCAL_PREF
        Without a global address
            - writes a 16-byte next-hop
        On an empty set, more than ROUTING_MAX_ANNOUNCED prefixes, or too little room
            - returns 0 and writes nothing
    routing_bgp_encode_withdraw
        On a set of prefixes
            - writes MP_UNREACH_NLRI only
        On an empty set
            - writes the End-of-RIB marker
        On a set count above the array size, or too little room
            - returns 0 and writes nothing
    routing_bgp_decode_header
        On a valid header
            - returns type and length
        On a bad marker, length or type
            - returns 1/1, 1/2 or 1/3
        On fewer than 19 bytes
            - returns 1/2 and reads nothing past them
    routing_bgp_decode_open
        On a valid OPEN, capabilities in one or several parameters
            - returns ASN, router ID, hold time and IPv6 unicast
        On a wrong version, ASN, identifier, parameter, hold time or a missing capability
            - returns the subcode the header lists, in the header's order of checks
        On a parameter or capability that runs past its field
            - returns 2/0
    routing_bgp_count_update_nlri
        On MP_REACH_NLRI and IPv4 NLRI
            - returns the number of prefixes in both
        On withdrawals only
            - returns 0
        On lengths that run past their field, a short next-hop, a prefix length that is too large
            - returns 3/1, 3/9 or 3/10
    routing_bgp_decode_notification
        On 21 bytes or more
            - returns code and subcode
        On fewer
            - returns 1/2

routing::ripng
    routing_ripng_classify
        On a short datagram, a wrong version or command, or a partial entry
            - returns INVALID
        On a response
            - returns RESPONSE
        On exactly one ::/0 entry with metric 16
            - returns REQUEST_ALL
        On any other request
            - returns REQUEST_SOME
    routing_ripng_encode_response / _encode_empty_response / _table
        On entries that fit
            - writes them in order and reports how many
        On more entries than fit
            - writes what fits, the next call continues
        On no room or no entries
            - returns 0 and writes nothing
    routing_ripng_encode_answer
        On a request for specific prefixes
            - repeats every entry, metric 1 when announced, else 16
        On another kind of request, no entries, or too little room
            - returns 0 and writes nothing
    routing_ripng_sched_start / _poll / _next_deadline_ms
        On start
            - a full update is due at once, then every 30 s plus 0 to 5 s
        On a clock that wraps
            - the next update is still due on time
    routing_ripng_sched_set_changed
        On a changed set
            - a triggered update with only the changed entries is due, at least 5 s after the last one
        On a removed prefix
            - it is sent with metric 16, in the triggered update and 4 regular ones, then left out
        On a full list of withdrawn prefixes
            - the entry closest to expiry gives way
        While stopped
            - does nothing
    routing_ripng_sched_stop
        While running
            - returns every prefix with metric 16, once
        While stopped
            - returns 0
```

### 7.4 USB/IP (phase 3)

```
usbip::proto
    usbip_proto_parse_op_header
        On version 0x0111 and a known code
            - returns ESP_OK with the code
        On another version
            - returns ESP_ERR_INVALID_VERSION, the code is not written
        On an unknown code
            - returns ESP_ERR_NOT_SUPPORTED, the code is not written
    usbip_proto_parse_cmd
        On CMD_SUBMIT or CMD_UNLINK
            - fills the fields of that command
        On another command
            - returns ESP_ERR_INVALID_ARG
        On negative lengths and other extreme values
            - passes them on unchanged for usbip_core_check_submit to refuse
    usbip_proto_encode_devlist / _encode_import_reply
        With a device
            - writes the record and one entry per interface
        On more interfaces than USBIP_IFACES_MAX
            - writes USBIP_IFACES_MAX of them
        On a path or bus id without a terminating NUL
            - writes the text cut to leave a NUL, and reads nothing past the field
        On too little room
            - returns 0
    usbip_proto_encode_ret_submit / _encode_ret_unlink
        On any values
            - writes the 48-byte header, big-endian
    usbip_proto_first_byte_ok
        On 0x01
            - returns true
        On any other byte
            - returns false

usbip::core
    usbip_core_dev_record
        On valid descriptors
            - fills ids, class, speed and interfaces from alternate setting 0
        On a hub, or more than 15 endpoints
            - returns ESP_ERR_NOT_SUPPORTED with a reason that fits its buffer
        On a truncated descriptor, or one with length 0
            - returns ESP_ERR_INVALID_SIZE and does not loop
    usbip_core_endpoints
        On a known interface and setting
            - stores at most cap endpoints and returns the full count
        On an unknown one, or a malformed configuration
            - returns 0
    usbip_core_classify_setup
        On each standard request the header lists
            - returns its kind
        On anything else
            - returns FORWARD
    usbip_core_check_submit
        On a valid bulk, interrupt or control request
            - returns 0
        On a wrong device id
            - returns -ENODEV
        On an unclaimed or isochronous endpoint, or a length that is negative or over the limit
            - returns -EINVAL
    usbip_core_status_errno / _alloc_fits / _check_enable / _boot_state / _state_name
        On every row of the header's tables
            - returns the value the table gives
        On a value outside the enum
            - returns the same as the C version does today
```

### 7.5 Radio (phase 4)

```
radio::hdlc
    radio_mux_hdlc_encode
        On any frame that fits
            - writes flags, escaped bytes and the CRC
        On too little room
            - returns 0 and writes nothing
    radio_mux_hdlc_dec_init / _dec_set_buf
        On a new buffer
            - clears the frame in progress; set_buf keeps counters and synchronisation, init does not
        On a buffer too short for a frame and its CRC, capacity 0 included
            - no frame completes, nothing is written past it, the frame counts in overruns
    radio_mux_hdlc_decode_feed
        On a frame in one or several pieces
            - reports it once, without its CRC, and stops right after it
        On a bad CRC, a frame shorter than the CRC, or an aborted frame
            - drops it, counts it in crc_errors, decodes the next one
        On a frame longer than the buffer
            - drops it, counts it once in overruns, writes nothing past the buffer
        On empty frames and bytes before the first flag
            - reports nothing
    radio_mux_hdlc_chunk
        On a stream with a complete frame
            - returns the bytes to drop and the frame's length
        On a stream without one
            - returns 0

radio::spinel_uint
    pack / unpack
        On values up to 2,097,150
            - unpack returns what pack wrote
        On a larger value, a longer encoding, or a cut-off one
            - returns 0 and changes nothing

radio::detect
    radio_mux_detect_start / _next
        On no answer
            - goes through the steps with the header's times, ends as unknown at 4,500 ms at the latest
        On a spinel, ZNP or EZSP answer, whole or split
            - reports the firmware, its version and the baud rate
        On a corrupt or oversized answer
            - ignores it, the step goes on
        On the Ziggurat question
            - sends a GET, never a SET
    radio_mux_detect_parse_spinel_version
        On a version text
            - splits version and chip, keeps printable ASCII only, cuts to the buffers with a NUL
        On NULL or an empty text
            - returns false

radio::probe
    otbr_probe_reset_frame / _get_frame
        On a TID of 1 to 15
            - writes the request and returns its length
        On a TID of 0 or above 15
            - returns 0
    otbr_probe_parse / _is_reset / _is_answer
        On a valid frame
            - returns its fields, the value stays inside the frame
        On a frame that ends inside its command or property, or without the spinel header flag
            - returns false
        On a value that is cut short
            - returns the bytes that are there, _is_reset returns false when the status is incomplete
    otbr_probe_has_cap / _radio_caps / _missing_caps
        On a capability list
            - finds a listed one, names the missing ones within the buffer
        On a list that ends inside a number
            - returns false, unless the capability was listed before that
```

### 7.6 Phases 5 and 6

Their modules keep their headers and tests too, so the existing `test_host` cases of each module are the contract until the
phase's own plan writes its skeleton. Every one of them gets at least this block:

```
<module>
    <each function that reads outside bytes>
        On valid input
            - returns what the C version returns
        On input cut off at any byte
            - returns the header's error, reads nothing past the end
        On an output buffer that is too small
            - returns the header's error, writes nothing past the end
```

## 8. Risks

| Risk | What we do |
|---|---|
| C and Rust disagree about a struct or a signature | Layout assertions on both targets; host tests call every exported function through the C header |
| `unsafe` at the boundary is wrong, and the safe code behind it hides that | Small boundary in one crate, a reason per block, review of `ffi/` as its own step |
| A task's stack gets too small | Measured on the board in every phase, limit in 5.6 |
| The HDLC decoder gets slower | Measured first in phase 4; it can stay C without affecting the rest |
| Building gets harder for contributors | Docker fallback for host tests too, one pinned compiler |
| A compiler or Ziggurat update breaks the link | One pin for both, library check on every build |
| It stops half way | Every phase ends without duplicates, so stopping costs nothing |

## 9. Decisions

**Yours:**
1. The order and the limits in 5.6.
2. At the end of phase 2: are new hardware-free modules written in Rust from then on?
3. After phase 4: go on with 5 and 6, or stop?

**Made in this plan, say so if you see it differently:**
- One Rust library and one component for all ports.
- C headers stay handwritten; no binding generator.
- The C version is deleted in the same pull request.
- No third-party crates in phases 1 to 5.
- `br_core/otbr_probe.c` moved into phase 4, since it reads radio answers. The other parsers became phase 5, ahead of the
  logic-only modules.
- Phase 1 waits for PR 93 and PR 94 (both merged 2026-12-26); phase 0 does not.

## 10. Next step after approval

The implementation plan for phase 2 (BGP and RIPng messages), once phase 1 is merged.
