# VLAN roles, stage 2 (mDNS per VLAN): implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** mDNS runs on every VLAN that has `thread-backbone` or `thread-mgmt`, and each VLAN carries only the records
its roles allow, so Home Assistant's Thread panel lists the board from a VLAN that has `thread-mgmt` but not the
Thread backbone (the second half of issue 83).

**Architecture:** mechanism M2 of the spec, confirmed by the spike of 2026-12-23. The mDNS library is not patched.
`netcfg` gets a pure DNS packet filter (read a packet, ask a callback about each question and record, write the
packet again without the refused ones, names written out in full) and pure rules (which record class a VLAN's roles
allow; which record is the board's own name from its other VLAN). Two thin glue points use them: a link-time wrapper
around the library's raw write (`--wrap=mdns_priv_if_write`) for outgoing packets, and the existing receive filter
(`--wrap=udp_recv`, `mdns_filter.c`) for incoming ones. A VLAN with both `thread-backbone` and `thread-mgmt` is never
filtered, so one-VLAN boards and today's split boards send and receive exactly what they do now.

**Tech stack:** ESP-IDF v6.1, C, `espressif/mdns` 1.14.1 (pinned), lwIP, Unity host tests on the `linux` target,
pytest-embedded for the on-board suite. No web UI code changes.

**Spec:** `docs/superpowers/specs/2026-12-18-vlan-roles-design.md`: section 6.3, the mDNS spike in section 9, and the
four stage 2 blocks of section 10. Read it with this plan.

**Base:** branch `feat/vlan-roles-stage2-mdns`, cut from stage 1 (`feat/esp32-p4-otbr-issue-83-625f07`, PR 91). The
spike code is on the local branch `spike/vlan-mdns-per-vlan` for reference only: nothing is copied from it without
the tests of this plan.

**Styleguide:** `STYLEGUIDE.md`. In short, for this plan:
- C: astyle through `make lint`, `snake_case`, prefix `netcfg_`, `esp_err_t` with `ESP_RETURN_ON_ERROR`, one `TAG`
  per file. Pure code and glue stay in separate files; only pure files are built for the `linux` target.
- Host tests in `p4/components/netcfg/test_host/main/`, named as netcfg's existing cases:
  `TEST_CASE("On <situation>: <outcome>", "[netcfg]")`. netcfg has no `test_host_c5/`.
- On-board tests in `p4/pytest/test_vlan.py`, marker `vlan_switch`, one comment line per test that states the effect.
- A link-time interposition is recorded in `p4/components/PATCHES.md` (entry 13) with its reason.
- Docs: plain sentences, the terms of `docs/glossary.md` ("network" for a VLAN in user docs, role names as in the
  web UI).
- Commands run as `<command> 2>&1 | tee <log>`.

## Global constraints

- `espressif/mdns` stays at 1.14.1 with no source change. The wrapper depends on three private symbols of that
  version: `mdns_priv_if_write`, `mdns_priv_get_esp_netif`, `mdns_priv_get_global_hostname`. `PATCHES.md` names
  them, and the existing pin test (`tools/tests/test_mdns_config.py`) is what keeps them valid.
- The wrapper runs with the library's lock held (spike). It calls no public function of the mDNS library and takes
  no lock that an mDNS API caller can hold. The hostname comes from `mdns_priv_get_global_hostname`.
- A VLAN whose roles include both `thread-backbone` and `thread-mgmt` is passed through byte for byte in both
  directions, except for the reflector rule on receive. No packet of such a VLAN is ever re-written on send.
- A packet from which nothing is removed is sent (or handed to the library) as the original bytes, not as a
  re-written copy.
- A packet that does not parse is not sent on a filtered VLAN (fail closed) and is handed to the library unchanged
  on receive (the library has its own checks). Each case is counted and logged at most once a minute.
- `CONFIG_MDNS_MAX_INTERFACES` stays 2 and equal to `NETCFG_VLANS_MAX` (existing test).
- No config or API change: no new key, no new field. The boot log lines `mDNS active on <name>` and
  `mDNS not on <name>` keep their text; a filtered VLAN adds one line (Task 3).
- The web UI advert (`_http._tcp`) stays a service-level decision of `netnames` (registered only when the backbone
  VLAN has `admin`, stage 1). The packet rules treat it as "everything else": backbone only.
- No on-board run inside a task. Task 5 writes the on-board tests; one batched hardware pass follows the reviews,
  with the user's go-ahead.

**Calls this plan makes that the spec left open:**
1. Names are written without compression in re-written packets (the spike's way: no pointer can point into a removed
   record). Cost: a re-written packet can be larger than the original. A record that no longer fits in 1460 bytes is
   left out, additional records first.
2. Record classes are decided by the owner name (and, for the service list, the name the record points to). There
   are three: the board's hostname, `_meshcop._udp`, everything else. The hostname class is the name
   `<hostname>.local` with any type (addresses, the negative record, the probe question).
3. A question is filtered like a record: on a VLAN without `thread-backbone` the board's own browse questions
   (`_trel._udp`, the mesh scan) are removed.
4. On a backbone VLAN without `thread-mgmt` only `_meshcop._udp` is removed (the spec's table); everything else is
   untouched.
5. The reflector rule removes the single record and keeps the rest of the packet, in every section, queries
   included. It runs on every VLAN mDNS runs on. A cheap byte search for the other VLAN's addresses decides whether a
   received packet is parsed at all.
6. `netcfg_mdns_allowed` is renamed `netcfg_mdns_runs_on`, the spec's name.
7. No statistics in the API. Counters are visible in the log and in the test build's `net show` console output.

## Behaviour (BDD skeleton)

```
netcfg_dns_filter  (pure: read a DNS packet, write it without the refused questions and records)
    every question and record is kept
        - returns NETCFG_DNS_UNCHANGED, the output is not written
    one answer is refused, the others kept
        - returns NETCFG_DNS_REWRITTEN with the new length
        - the header's id and flags are the input's, the four counts are those of the kept entries
        - every kept entry has the same owner name, type, class, TTL and data as in the input
    a kept record's name was a compression pointer into a refused record
        - the kept record's name is written out in full and reads the same
    a kept PTR, SRV or NSEC whose data holds a compressed name
        - the name inside the data is written out in full, the record's data length is the new length
        - the bytes after the name (SRV has none, NSEC its type bitmap) are unchanged
    a record of any other type
        - its data is copied byte for byte
    every question and record is refused
        - returns NETCFG_DNS_EMPTY
    a question is refused, an authority record for the same name kept
        - the question count drops, the authority record stays
    the kept entries no longer fit in the output size
        - additional records are left out first, then authority, then answers; the result is still a valid packet
        - the left-out count is reported
    a packet shorter than a header, a name past the end, a pointer loop, a label over 63 bytes,
    a name over 255 bytes, a record whose data runs past the end, counts larger than the packet holds
        - returns NETCFG_DNS_MALFORMED, never reads outside the input, never writes outside the output
    the callback
        - gets the section, the type, the owner name as lower-case dotted text, the pointed-to name for PTR and SRV
          (else none), and for A and AAAA the address bytes

netcfg_mdns_runs_on
    VLAN with thread-backbone, or with thread-mgmt
        - true
    VLAN with neither (admin, rcp-proxy, usb-ip, zigbee in any mix)
        - false

netcfg_mdns_record_class
    owner name is <hostname>.local, any type, any letter case
        - hostname
    owner name is _meshcop._udp.local, an instance or a subtype below it
        - meshcop
    owner name is _services._dns-sd._udp.local and it points to _meshcop._udp.local
        - meshcop
    owner name is _services._dns-sd._udp.local pointing elsewhere, or as a question
        - other
    another host's name, _trel._udp, _http._tcp, a reverse-lookup name, an unknown service
        - other
    a name that only ends in the hostname's letters (xesp-otbr-aabbcc.local, esp-otbr-aabbcc.local.evil.local)
        - other

netcfg_mdns_record_allowed
    hostname, on a VLAN with thread-backbone or thread-mgmt
        - allowed
    meshcop, on a VLAN with thread-mgmt (with or without thread-backbone)
        - allowed
    meshcop, on a backbone VLAN without thread-mgmt
        - refused
    other, on a VLAN with thread-backbone
        - allowed
    other, on a VLAN without thread-backbone
        - refused

netcfg_mdns_tx_passthrough
    roles with thread-backbone and thread-mgmt (one VLAN; today's thread_bb)
        - true: the packet is never parsed
    any other roles
        - false

netcfg_mdns_is_other_vlan_record  (reflector rule)
    A or AAAA for the board's hostname, address of another VLAN of the board and not of the input VLAN
        - true: the record is removed, whatever the packet's source address, section or query/response bit
    A or AAAA for the board's hostname with the shared link-local address (an address of the input VLAN too)
        - false
    A or AAAA for the board's hostname with a foreign address
        - false: the library handles the conflict as today
    A or AAAA for another name with an address of another VLAN of the board
        - false
    any other type
        - false

outgoing packet (wrapper around the library's write)
    interface whose roles pass through
        - the original bytes are sent
    filtered interface, nothing refused
        - the original bytes are sent
    filtered interface, some entries refused
        - the re-written packet is sent; the library is told the write succeeded
    filtered interface, everything refused
        - nothing is sent; the library is told the write succeeded
    filtered interface, a packet that does not parse
        - nothing is sent, counted, logged at most once a minute
    an interface the library knows and netcfg does not (none today)
        - the original bytes are sent
    no memory for the work buffer
        - nothing is sent on a filtered interface; the library is told the write failed

incoming packet (receive filter)
    a response on a VLAN without thread-backbone
        - dropped before the library sees it
    a query on a VLAN without thread-backbone
        - handed to the library
    a packet holding the board's hostname with an address of its other VLAN
        - that record is removed, the rest is handed to the library; a packet left empty is dropped
    a packet whose source is an address of another interface of the board (the existing rule)
        - dropped, as today
    any packet on a one-VLAN board or on today's split thread_bb with no reflected record
        - handed to the library unchanged

interfaces at start
    VLAN with thread-backbone or thread-mgmt
        - registered with mDNS; log "mDNS active on <name>"
    such a VLAN that does not pass through
        - one more log line naming what it carries (hostname, and _meshcop._udp or everything but it)
    VLAN with neither role
        - not registered; log "mDNS not on <name>"

mDNS on the wire (on a board), VLAN A (admin, thread-mgmt) and VLAN B (thread-backbone)
    announcement after boot and answers to queries
        - A sees the hostname with A's addresses and _meshcop._udp from the board
        - A sees no _trel._udp, no _http._tcp and no record of a Thread device from the board's address
        - B sees the hostname with B's addresses and _trel._udp from the board, and no _meshcop._udp from it
    a query on A for _trel._udp
        - the board sends no answer on A
    behind a gateway that reflects between A and B, 60 s
        - the board answers its hostname on A and on B the whole time and keeps its name
    today's split roles (mgmt with admin only)
        - mgmt sees nothing and answers nothing; thread_bb sees what it sees today, _meshcop._udp included
    one VLAN
        - everything is announced, as today
    Home Assistant on A (manual check)
        - the Thread panel lists the board
```

## Review focus

1. A re-written packet that a strict resolver rejects (wrong count, wrong data length after a name was written out).
   Expected: every kept entry reads the same. Pinned by the round-trip cases of Task 1, which parse the output again
   with the same reader and compare entry by entry.
2. The board renaming itself or going silent behind a reflector. Expected: neither. Pinned by Task 2's rule cases
   (probe in the authority section of a query included) and Task 5's 60 s on-board test.
3. A hostile or broken packet from the LAN reaching the reader on receive. Expected: MALFORMED, no out-of-bounds
   access. Pinned by Task 1's malformed cases; the host tests run under the address sanitizer if the `linux`
   target's test project enables it (check `test_host/CMakeLists.txt`; if it does not, add the cases anyway and say
   so in the report).
4. A deadlock like the spike's (a library call or a contended lock inside the wrapper). Expected: none. No test can
   pin it; the reviewer checks the wrapper's call list against the constraint above.
5. A board with today's config behaving differently. Expected: byte-identical traffic. Pinned by
   `netcfg_mdns_tx_passthrough` cases and by the existing `TestSplitInterfaces` on-board tests, which must pass
   unchanged.

## File map

| File | Change |
|---|---|
| `p4/components/netcfg/include/netcfg_dns.h` (new) | the pure packet filter's types and `netcfg_dns_filter` |
| `p4/components/netcfg/dns_packet.c` (new) | its implementation; built for target and `linux` |
| `p4/components/netcfg/include/netcfg_mdns.h` | `netcfg_mdns_runs_on`, record class, `record_allowed`, `tx_passthrough`, `is_other_vlan_record` |
| `p4/components/netcfg/mdns_rules.c` | their implementation (pure) |
| `p4/components/netcfg/mdns_tx_filter.c` (new) | glue: `__wrap_mdns_priv_if_write` |
| `p4/components/netcfg/mdns_filter.c` | glue: responses off a non-backbone VLAN, the reflector rule |
| `p4/components/netcfg/ifaces.c`, `netcfg_glue.h` | register by `netcfg_mdns_runs_on`; roles of a netif; the new log line |
| `p4/components/netcfg/console.c` | `net show` (test build) prints the filter counters |
| `p4/components/netcfg/CMakeLists.txt` | new sources; `--wrap=mdns_priv_if_write` and its `-u` |
| `p4/components/netcfg/test_host/main/test_dns_packet.c` (new), `test_mdns.c`, `CMakeLists.txt` | host tests |
| `p4/components/PATCHES.md` | entry 13 extended |
| `p4/pytest/test_vlan.py`, `p4/pytest/mdns_query.py` | on-board tests (written, not run) |
| `docs/networking.md`, `docs/home-assistant.md`, `docs/troubleshooting.md`, `docs/development.md`, `CHANGELOG.md` | docs |

---

### Task 1: DNS packet filter (pure)

**Files:** create `include/netcfg_dns.h`, `dns_packet.c`, `test_host/main/test_dns_packet.c`; modify both
`CMakeLists.txt` files of `netcfg` (component and `test_host/main`).

**Interfaces (produces):**
- `typedef enum { NETCFG_DNS_UNCHANGED, NETCFG_DNS_REWRITTEN, NETCFG_DNS_EMPTY, NETCFG_DNS_MALFORMED } netcfg_dns_result_t;`
- `typedef enum { NETCFG_DNS_QUESTION, NETCFG_DNS_ANSWER, NETCFG_DNS_AUTHORITY, NETCFG_DNS_ADDITIONAL } netcfg_dns_section_t;`
- `typedef struct { netcfg_dns_section_t section; uint16_t type; const char *name; const char *target; const uint8_t *addr; size_t addr_len; } netcfg_dns_entry_t;`
  `name` and `target` are lower-case dotted text without the trailing dot; `target` is NULL unless the type is PTR
  or SRV; `addr` is NULL unless the type is A (4 bytes) or AAAA (16 bytes).
- `typedef bool (*netcfg_dns_keep_fn)(const netcfg_dns_entry_t *entry, void *ctx);`
- `typedef struct { uint16_t removed[4]; uint16_t left_out; } netcfg_dns_stats_t;`
- `netcfg_dns_result_t netcfg_dns_filter(const uint8_t *in, size_t in_len, uint8_t *out, size_t out_cap, size_t *out_len, netcfg_dns_keep_fn keep, void *ctx, netcfg_dns_stats_t *stats);`
- `#define NETCFG_DNS_NAME_TEXT_MAX 256`

**Consumes:** nothing from other tasks.

- [ ] **Step 1:** write `test_dns_packet.c`: one `TEST_CASE` per effect of the `netcfg_dns_filter` block above. The
  packets are built by a small helper in the test file (header, compressed and plain names, the record types A,
  AAAA, PTR, SRV, TXT, NSEC). Include one packet captured from the board's log format: an announcement with
  `_meshcop._udp`, `_trel._udp` and the hostname, names compressed as the library compresses them. Round-trip cases
  parse the output with `netcfg_dns_filter` again (a keep-all callback that records what it saw) and compare.
- [ ] **Step 2:** `make test-host 2>&1 | tee <log>`; expected: the new cases fail to build or fail.
- [ ] **Step 3:** implement `netcfg_dns_filter` in `dns_packet.c`. Two passes over the input keep the stack small:
  the first only decides (calls `keep`, counts), the second writes. Names are expanded with a hop limit; nothing is
  allocated.
- [ ] **Step 4:** `make test-host 2>&1 | tee <log>`; expected: all netcfg cases pass.
- [ ] **Step 5:** `make lint` for the touched files, then commit (`feat(netcfg): DNS packet filter`).

### Task 2: mDNS rules (pure)

**Files:** modify `include/netcfg_mdns.h`, `mdns_rules.c`, `test_host/main/test_mdns.c`, and the one caller of
`netcfg_mdns_allowed` (`ifaces.c`: rename only, behaviour changes in Task 3).

**Interfaces (produces):**
- `bool netcfg_mdns_runs_on(netcfg_roles_t vlan_roles);` (replaces `netcfg_mdns_allowed`; this task only renames
  it, so it still answers as in stage 1: backbone only. Task 3 changes the answer and its test cases, together with
  the filter that makes a second mDNS VLAN safe).
- `typedef enum { NETCFG_MDNS_HOSTNAME, NETCFG_MDNS_MESHCOP, NETCFG_MDNS_OTHER } netcfg_mdns_class_t;`
- `netcfg_mdns_class_t netcfg_mdns_record_class(const char *name, const char *target, const char *hostname);`
  (`name`, `target` as in `netcfg_dns_entry_t`; `hostname` without `.local`, any case)
- `bool netcfg_mdns_record_allowed(netcfg_mdns_class_t cls, netcfg_roles_t vlan_roles);`
- `bool netcfg_mdns_tx_passthrough(netcfg_roles_t vlan_roles);`
- `bool netcfg_mdns_is_other_vlan_record(const char *name, uint16_t type, const uint8_t *addr, size_t addr_len, const char *hostname, const netcfg_addr_t *input, size_t input_count, const netcfg_addr_t *other, size_t other_count);`

**Consumes:** `netcfg_addr_t` and the address comparison already in `mdns_rules.c`.

- [ ] **Step 1:** add the cases of the blocks `netcfg_mdns_record_class`, `netcfg_mdns_record_allowed`,
  `netcfg_mdns_tx_passthrough` and `netcfg_mdns_is_other_vlan_record` to `test_mdns.c`. Keep the existing
  `netcfg_mdns_source_is_foreign_own` cases; rename the `netcfg_mdns_allowed` cases to the new function name.
- [ ] **Step 2:** `make test-host 2>&1 | tee <log>`; expected: fail.
- [ ] **Step 3:** implement in `mdns_rules.c`.
- [ ] **Step 4:** `make test-host`, `make build 2>&1 | tee <log>`; expected: pass, and the firmware builds.
- [ ] **Step 5:** commit (`feat(netcfg): mDNS record rules by role`).

### Task 3: outgoing filter and registration (glue)

**Files:** create `mdns_tx_filter.c`; modify `ifaces.c`, `netcfg_glue.h`, `mdns_rules.c` (the switch of
`netcfg_mdns_runs_on`), `test_host/main/test_mdns.c` (its cases), `console.c`, `CMakeLists.txt`, `PATCHES.md`.

**Interfaces:**
- Consumes: `netcfg_dns_filter` (Task 1), the rules (Task 2).
- Produces: `bool netcfg_ifaces_netif_roles(const esp_netif_t *netif, netcfg_roles_t *roles);` in `netcfg_glue.h`
  (false when the netif is not one of netcfg's VLANs; safe to call from the mDNS task and from lwIP's thread: it
  reads the interface table that is fixed between create and destroy, the way `netcfg_backbone_netif` does);
  `void netcfg_mdns_tx_counters(netcfg_mdns_tx_counters_t *out);` with the fields `passed`, `rewritten`, `emptied`,
  `malformed`, `left_out`, for `net show` and Task 4's log.

- [ ] **Step 1:** `netcfg_mdns_runs_on` now answers by the spec (backbone or `thread-mgmt`); update its host cases;
  `make test-host` passes.
- [ ] **Step 2:** `ifaces.c` registers by it and logs the extra line for a VLAN that does not pass through:
  `mDNS on <name>: hostname and _meshcop._udp only` or `mDNS on <name>: without _meshcop._udp`.
- [ ] **Step 3:** `mdns_tx_filter.c`: `__wrap_mdns_priv_if_write` with the library's signature. It looks up the
  roles of the write's interface (`mdns_priv_get_esp_netif`, `netcfg_ifaces_netif_roles`), passes through by
  `netcfg_mdns_tx_passthrough`, else filters with a keep callback built from `netcfg_mdns_record_class` and
  `netcfg_mdns_record_allowed`, the hostname read once per packet from `mdns_priv_get_global_hostname`. The work
  buffer is one static buffer of the library's packet size with its own mutex; nothing else is called while it is
  held except the real write. Outcomes as in the "outgoing packet" block. The file's head comment states the lock
  constraint and names the spike.
- [ ] **Step 4:** `CMakeLists.txt`: the source, `-Wl,--wrap=mdns_priv_if_write`, `-Wl,-u,__wrap_mdns_priv_if_write`.
  Check the link map (`p4/build/p4.map`) shows `mdns_send.c`'s calls resolved to the wrapper:
  `grep -n '__wrap_mdns_priv_if_write' p4/build/p4.map | tee <log>`; expected: at least one reference from the
  mDNS library's archive.
- [ ] **Step 5:** `console.c`: `net show` in the test build adds `mdns_tx` with the counters.
- [ ] **Step 6:** `PATCHES.md` entry 13: the second interposition, the three private symbols, the lock constraint,
  why not a source patch (the spike), and that packets are re-written without name compression.
- [ ] **Step 7:** `make build 2>&1 | tee <log>`, `make build-test 2>&1 | tee <log>`, `make test-host`,
  `make test-tools`; expected: builds pass, host tests pass, tool tests as on the base branch.
- [ ] **Step 8:** commit (`feat(netcfg): mDNS per VLAN, outgoing filter`).

### Task 4: incoming filter (glue)

**Files:** modify `mdns_filter.c`, `PATCHES.md`.

**Interfaces:** consumes `netcfg_dns_filter`, `netcfg_mdns_is_other_vlan_record`, `netcfg_ifaces_netif_roles`. To
map lwIP's input netif to roles, add `bool netcfg_ifaces_lwip_roles(const struct netif *netif, netcfg_roles_t *roles);`
next to `netcfg_ifaces_netif_roles` if the existing helpers do not already give it.

- [ ] **Step 1:** in `mdns_input_filter`, after the existing own-source rule: on a VLAN without `thread-backbone`, a
  packet with the response bit is freed.
- [ ] **Step 2:** the reflector rule. First a byte search of the packet for each address of the board's other VLAN
  that is not also an address of the input VLAN (the lists the filter already collects). Only on a hit: copy the
  packet out of its buffer chain, run `netcfg_dns_filter` with a keep callback from
  `netcfg_mdns_is_other_vlan_record`, and hand the library a new buffer with the result (REWRITTEN), the original
  (UNCHANGED or MALFORMED), or nothing (EMPTY). The hostname comes from `mdns_priv_get_global_hostname`. All of it
  runs in lwIP's thread like the rest of the filter: static work buffers, no lock, no log per packet.
- [ ] **Step 3:** counters (`dropped_responses`, `reflected_removed`, `malformed`) next to Task 3's, in `net show`;
  one log line per minute at most while a counter moves.
- [ ] **Step 4:** `PATCHES.md` entry 13: the two new receive rules and the spike's reason for the second one.
- [ ] **Step 5:** `make build`, `make build-test`, `make test-host`, `make lint`; expected: pass.
- [ ] **Step 6:** commit (`feat(netcfg): mDNS per VLAN, incoming rules`).

### Task 5: on-board tests (written, not run)

**Files:** modify `p4/pytest/test_vlan.py`, `p4/pytest/mdns_query.py`.

- [ ] **Step 1:** `mdns_query.py`: `records()` also yields the questions (section `"qd"`, value none) behind a
  keyword so existing callers are unchanged.
- [ ] **Step 2:** a helper in `test_vlan.py` that returns only the packets whose source is one of the board's
  addresses on that VLAN (a reflector re-sends the board's records from the gateway's address; those are not the
  board's). Use it in every new assertion.
- [ ] **Step 3:** class `TestRolesIssue83Mdns`, one trial (the `roles_board` fixture with `roles_config(rig)`),
  effects checked with `check_effects`, one per line of the "mDNS on the wire" block for VLAN A and B: what A sees,
  what A does not see, what B sees, no answer to `_trel._udp` on A, the 60 s name-kept check on both VLANs (skipped
  with a reason when the gateway does not reflect), the boot log lines of Task 3, and `net show`'s `mdns_tx`
  counters showing re-written packets and no malformed one.
- [ ] **Step 4:** update the stage 1 effect "boot log: mDNS active on thread_bb only" in `TestRolesIssue83` to the
  stage 2 lines. `TestSplitInterfaces` is not edited: it is the proof that today's split is unchanged.
- [ ] **Step 5:** a `manual` note in the class docstring for the two checks no script does: Home Assistant's Thread
  panel lists the board from VLAN A; a phone commissioner on VLAN A does not reach the border agent.
- [ ] **Step 6:** `pytest --collect-only p4/pytest/test_vlan.py -m vlan_switch 2>&1 | tee <log>`; expected: the new
  tests are collected. `make lint`. Commit (`test(pytest): mDNS per VLAN on the rig`).

### Task 6: docs

**Files:** `docs/networking.md`, `docs/home-assistant.md`, `docs/troubleshooting.md`, `docs/development.md`,
`CHANGELOG.md`. No BDD for this task: documentation only.

- [ ] **Step 1:** `networking.md`: replace "mDNS runs on the Thread backbone network only" with the table of
  section 6.3 in user words (what a network announces by its roles); the hostname resolves on a network with Thread
  management too, with that network's addresses; the board ignores answers on a network without the Thread
  backbone.
- [ ] **Step 2:** `home-assistant.md`: the Thread panel lists the board when Home Assistant is on a network with
  Thread management; the setup by URL is unchanged. State the limit from the spike: the border agent answers only
  on the Thread backbone network, so adding the board with a phone commissioner needs that network.
- [ ] **Step 3:** `troubleshooting.md`: a gateway that reflects mDNS between the board's networks shows every record
  on both; the board cannot stop that; it keeps its name.
- [ ] **Step 4:** `development.md`: the on-board checklist entry for stage 2 and the two manual checks.
- [ ] **Step 5:** `CHANGELOG.md`, unreleased: the feature in one entry; "no change for a board with one network or
  with today's two-network setup".
- [ ] **Step 6:** `make docs 2>&1 | tee <log>` if the target checks links; commit (`docs: mDNS per network`).

## After the tasks

- Whole-branch review, fixes, then one hardware pass (lease `p4-otbr-boards/p4-otbr-a`, a C6 peer, the rig's VLAN 10
  and 20): `test_vlan.py -m vlan_switch`, `test_names.py`, `test_trel.py`, the two manual checks, and a 30-minute
  idle run in issue 83's setup watching `net show` counters and the board's name. Nothing in this plan flashes a
  board before that.
- Spike questions that stay open and go into that pass: a backbone VLAN without `thread-mgmt`, goodbyes when a
  service is removed, a packet near the size limit.
