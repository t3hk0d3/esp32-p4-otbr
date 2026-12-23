# Router ban list: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a stored list of extended addresses that this board, while it is the Thread leader, refuses as routers,
set through `GET`/`POST /device/thread/router_bans` and `DELETE /device/thread/router_bans/{ext_address}`.

**Architecture:** the generated OpenThread component (`tools/ot_radio_port.cmake`) gets a patched `mle_ftd.cpp` that
asks a filter registered through a small `p4/ot_port` module before it grants a router ID. `br_core` owns the list:
a pure, host-tested part (list, text and blob forms, state and release decisions) and a runtime part (NVS, filter,
release). `device_api` adds a pure JSON layer and three handlers. No web UI.

**Tech stack:** ESP-IDF v6.1 (OpenThread FTD), CMake, cJSON, NVS, Unity host tests, pytest (tools and on-board).

**Spec:** `docs/superpowers/specs/2026-12-11-router-ban-design.md` (approved 2026-12-12). Read it with this plan.

**Styleguide:** `STYLEGUIDE.md`. In short:
- astyle through `make lint`, `snake_case`, the prefixes `br_core_` and `device_api_`; files in `p4/ot_port` use
  `ot_port_`;
- `esp_err_t` with `ESP_RETURN_ON_ERROR`, one `TAG` per file;
- host tests in `<component>/test_host/`, named `TEST_CASE("<scenario>: <effect>", "[<component>]")`, and in
  `test_host_c5/` wherever the component has one (its `main` lists the `test_host/main` sources by path);
- tool tests in `tools/tests/`, a class per scenario and a `test_<effect>` method per effect;
- target tests in `p4/pytest/test_<feature>.py`;
- code on the OpenThread task never calls lwIP;
- generated IDF copies are recorded in `p4/components/PATCHES.md`, "Generated ESP-IDF copies";
- commands run as `<command> 2>&1 | tee <scratchpad>/<name>.log`.

## Global constraints

- Capacity 16 entries. An entry is one 8-byte extended address; its text form is 16 hex digits, read in either case,
  written in lower case.
- Storage: NVS namespace `thread`, key `router_bans`, a blob of 8 bytes per entry, written only on a change, first
  NVS then RAM. `net reset` does not touch it.
- In force only while this board is the leader in `BR_RUNNING`. The list can be read and changed in every mode.
- A listed address is refused for every request reason, also when it already holds a router ID, with OpenThread's
  default answer (status 1). The router table is not changed by a refusal.
- Empty list: no filter registered; `Mle::ProcessAddressSolicit` then runs upstream's path.
- The filter runs on the OpenThread task with the OpenThread lock held: no blocking, no NVS, no lwIP, no OpenThread
  lock. One log line at an entry's first refusal, none after.
- Release only on request (`"release": true`), once. Never automatic.
- Lock waits: 1 s for `POST` (`LEADER_LOCK_MS`), the status wait (`STATUS_LOCK_MS`) for `GET`. `DELETE` takes no
  OpenThread lock.
- Field names and codes exactly as in spec section 5: `active`, `reason` (`not_leader`, `not_attached`,
  `not_running`), `capacity`, `bans`, `ext_address`, `router_id`, `refused`, `last_refused_s`, `partial`,
  `released`, `detail` (`not leader`, `router id not known`, `router id not in use`,
  `router id belongs to another device`, `busy`, or the OpenThread error name); 400 `invalid_config` with `field`
  (`ext_address`, `release`, `router_id`, `body`); `length_required`; 413 `payload_too_large`; 409 `list_full`;
  404 `unknown_ban`; 500 `storage_failed`. `POST` body at most 128 bytes.
- IDF's tree is never written to.
- No flashing inside tasks. The on-board test is written in Task 6 and run in one batched hardware pass after review
  and fixes, with the board leased through the clerk and `app.version` re-read before every on-board action.
- Thread tests on the rig use channel 26.
- Commit trailers follow the session's attribution rule; the plan names only the subject lines.

Two points where this plan is more exact than the spec's wording (the spec was updated to match):

- The filter registration is atomic and may be called from any task. `br_core` registers at storage init when the
  stored list is not empty, which is before OpenThread starts, and again whenever the list changes between empty and
  not empty.
- "This board's own address cannot be listed" is checked when OpenThread is usable within the lock wait. Otherwise
  the entry is accepted: it is harmless, a leader never asks itself for a router ID.

## Review focus

Inputs the spec implies but no task's tests would otherwise exercise. Each has a test in its owning task.

1. **A build directory from before this change**, where `ot_port_components/openthread/openthread` is a symlink
   into IDF. The script must replace the link by a real directory, never create files through it. Owner: Task 1.
2. **Addresses as people paste them:** `f4:ce:36:a1:b2:c3:d4:e5`, `0xf4ce36a1b2c3d4e5`, 15 or 17 digits, an empty
   string, a JSON number. All answer 400 with `field` `ext_address`; upper case is accepted. Owner: Task 2 (parse),
   Task 4 (body).
3. **`router_id` as a script sends it:** `12.0` counts as 12; `12.5`, `"12"`, `null`, `-1` and `63` answer 400 with
   `field` `router_id`. `router_id` without `release`, or with `release: false`, is checked but not used.
   Owner: Task 4.
4. **Counters at their edges:** `refused` stays at its maximum instead of wrapping; an entry removed and added again
   starts at 0 with no `last_refused_s`; removing one entry leaves the others' counters alone. Owner: Task 2.
5. **`DELETE` paths:** upper-case hex is accepted, a query string is ignored, an extra path segment or an empty
   address answers 400. Owner: Task 4.

## Design notes

### `p4/ot_port/ot_port_solicit_filter.h` (linked into the generated component's `include/`)

- `typedef bool (*ot_port_address_solicit_filter_t)(void *context, const uint8_t ext_address[8]);` true means
  refuse.
- `void ot_port_set_address_solicit_filter(ot_port_address_solicit_filter_t filter, void *context);` `NULL` clears.
  The pair is swapped atomically with respect to a running call; callable from any task.
- `bool ot_port_address_solicit_refused(const uint8_t ext_address[8]);` false when no filter is registered. This is
  what the patch calls.

### `p4/components/br_core/include/br_core_router_ban.h` (host-safe: types and the pure functions of `router_ban.c`)

- `BR_CORE_ROUTER_BAN_MAX` 16, `BR_CORE_ROUTER_BAN_TEXT_LEN` 16.
- `br_core_router_ban_entry_t`: `uint8_t ext[8]`, `uint32_t refused`, `int64_t last_refused_us` (uptime; 0 = never).
- `br_core_router_ban_list_t`: `entries[BR_CORE_ROUTER_BAN_MAX]`, `size_t count`.
- `br_core_router_ban_add_t`: `BR_CORE_ROUTER_BAN_ADDED`, `_PRESENT`, `_FULL`.
- `br_core_router_ban_state_t`: `BR_CORE_ROUTER_BAN_ACTIVE`, `_NOT_LEADER`, `_NOT_ATTACHED`, `_NOT_RUNNING`.
- `br_core_router_ban_release_t`: `BR_CORE_ROUTER_BAN_RELEASE_NOT_ASKED`, `_DONE`, `_NOT_LEADER`, `_ID_UNKNOWN`,
  `_ID_NOT_IN_USE`, `_ID_OTHER_DEVICE`, `_BUSY`, `_FAILED`.
- `br_core_router_ban_release_in_t`: `bool leader`, `int table_id` (the ID the router table holds for the address,
  −1 when none), `int given_id` (the caller's, −1 when none), `bool given_allocated`, `bool given_other_address`
  (the given ID's entry carries a known address that is not the banned one).
- `br_core_router_ban_snapshot_t`: `br_core_router_ban_list_t list`, `int router_id[BR_CORE_ROUTER_BAN_MAX]` (−1
  when none or unknown), `bool state_known`, `br_core_router_ban_state_t state`, `bool partial`, `int64_t now_us`.
- `br_core_router_ban_add_result_t`: `bool added` (false: already listed), `br_core_router_ban_release_t release`,
  `char release_error[24]` (the OpenThread error name when `_FAILED`).
- Pure functions:
  - `esp_err_t br_core_router_ban_parse(const char *text, size_t len, uint8_t out[8]);`
  - `void br_core_router_ban_format(const uint8_t ext[8], char out[BR_CORE_ROUTER_BAN_TEXT_LEN + 1]);`
  - `br_core_router_ban_add_t br_core_router_ban_list_add(br_core_router_ban_list_t *list, const uint8_t ext[8]);`
  - `bool br_core_router_ban_list_remove(br_core_router_ban_list_t *list, const uint8_t ext[8]);`
  - `int br_core_router_ban_list_find(const br_core_router_ban_list_t *list, const uint8_t ext[8]);` index or −1.
  - `void br_core_router_ban_list_count_refusal(br_core_router_ban_list_t *list, int index, int64_t now_us);`
  - `size_t br_core_router_ban_to_blob(const br_core_router_ban_list_t *list, uint8_t *out, size_t cap);`
  - `esp_err_t br_core_router_ban_from_blob(br_core_router_ban_list_t *list, const uint8_t *blob, size_t len);`
  - `br_core_router_ban_state_t br_core_router_ban_state(bool br_running, bool attached, bool is_leader);`
  - `br_core_router_ban_release_t br_core_router_ban_pick_release(const br_core_router_ban_release_in_t *in,
    uint8_t *id);` `_DONE` means "release `*id`".

### Runtime, declared in `br_core.h`, implemented in the new `br_core_router_ban.c`

- `esp_err_t br_core_router_ban_add(const uint8_t ext[8], bool release, int router_id,
  br_core_router_ban_add_result_t *result);` `router_id` −1 when not given. Returns `ESP_OK`,
  `ESP_ERR_INVALID_ARG` (own address or own router ID), `ESP_ERR_NO_MEM` (full), or the NVS error (also when storage
  is degraded).
- `esp_err_t br_core_router_ban_remove(const uint8_t ext[8]);` `ESP_OK`, `ESP_ERR_NOT_FOUND`, or the NVS error.
- `void br_core_router_ban_read(br_core_router_ban_snapshot_t *out);`
- Private, in `br_core_priv.h`: `void core_router_ban_load(void);` (called by `br_core_note_storage_init`), and the
  lock helpers of `br_core.c` that this file needs, made non-static with the `core_` prefix: `core_ot_usable`,
  `core_br_running`, `core_ot_lock_while`, `core_ot_unlock`.

Order inside `br_core_router_ban_add`: take the OpenThread lock if it can be had within 1 s; with it, check the own
address and the own router ID; store (NVS, then RAM, then register the filter if the list was empty); with the lock,
read the router table and act on `br_core_router_ban_pick_release`; release the lock. Without the lock the checks
are skipped, the entry is stored, and a requested release answers `_BUSY` (lock not free) or `_NOT_LEADER` (not
`BR_RUNNING`). A short NVS write under the OpenThread lock is accepted here.

The RAM list and its counters are guarded by a `portMUX_TYPE` critical section (the filter must never block); NVS
writes are serialised by a mutex created in `br_core_note_storage_init`. The log line is written outside the
critical section.

An address of all zeros in `otRouterInfo.mExtAddress` counts as "not known" (Task 3 checks this in IDF's source
before relying on it).

### `p4/components/device_api/router_bans_json.h` (pure, includes only `br_core_router_ban.h`)

- `device_api_router_bans_post_t`: `uint8_t ext[8]`, `bool release`, `int router_id` (−1 when absent).
- `esp_err_t device_api_router_bans_parse(const char *body, device_api_router_bans_post_t *out, const char **field);`
- `esp_err_t device_api_router_bans_path(const char *uri, uint8_t ext[8]);` the address after
  `/device/thread/router_bans/`, without a query.
- `device_api_router_bans_reply_t`: `bool has_released`, `bool released`, `const char *detail`.
- `int device_api_router_bans_json(char *buf, size_t cap, const br_core_router_ban_snapshot_t *snapshot,
  const device_api_router_bans_reply_t *reply);` `reply` is `NULL` for `GET`. Length, or −1 when `cap` is too small.
- `const char *device_api_router_bans_release_detail(const br_core_router_ban_add_result_t *result);` the `detail`
  text, `NULL` for `_DONE` and `_NOT_ASKED`.

## Behaviour (BDD skeleton)

Spec section 7 is the contract for `br_core`'s runtime, the patched function and the handlers. The blocks below are
what this plan adds or names more exactly; host and tool tests come from them, one test per effect.

```
ot_port_solicit_filter
    ot_port_address_solicit_refused
        No filter registered
            - returns false
        A filter that refuses
            - returns true; the filter saw the registered context and the same 8 bytes
        A filter that allows
            - returns false
    ot_port_set_address_solicit_filter
        NULL after a filter was registered
            - ot_port_address_solicit_refused returns false; the old filter is not called

tools/ot_radio_port.cmake
    Fresh build directory
        - openthread/, openthread/src, openthread/src/core and openthread/src/core/thread are real directories
        - every other entry on that path is a symlink into IDF
        - mle_ftd.cpp is a real file holding the filter call before the router table lookup, and the include
        - the generated CMakeLists.txt runs both git commands in IDF's tree
        - the fake IDF tree holds the same files with the same content as before
    Build directory where openthread/ is still a symlink into IDF
        - the link is replaced by a real directory
        - the fake IDF tree holds the same files as before
    Second configure with nothing changed
        - the patched files keep their modification time
    mle_ftd.cpp without the looked-up line
        - the configure fails and names IDF's mle_ftd.cpp
    CMakeLists.txt without the second git call
        - the configure fails and names IDF's CMakeLists.txt

br_core_router_ban (router_ban.c)
    parse
        16 hex digits, lower, upper or mixed case
            - ESP_OK and the 8 bytes
        15 or 17 digits, an empty text, a non-hex character, ':' separators, a "0x" prefix
            - ESP_ERR_INVALID_ARG; the output is untouched
    format
        Any address
            - 16 lower-case hex digits and a terminator
    list_add
        New address, room left
            - ADDED; count grows by one; the entry's counters are 0
        Address already listed
            - PRESENT; the list and its counters are unchanged
        16 entries listed
            - FULL; the list is unchanged
    list_remove
        Listed address
            - true; the others keep their order and counters
        Address not listed
            - false; the list is unchanged
        Removed and added again
            - the new entry's counters are 0
    list_find
        Listed / not listed
            - its index / -1
    list_count_refusal
        Valid index
            - refused grows by one; last_refused_us is the given time
        refused at UINT32_MAX
            - stays at UINT32_MAX; last_refused_us is still updated
    to_blob, from_blob
        Round trip of 0, 1 and 16 entries
            - the same addresses in the same order; counters 0
        Length not a multiple of 8, or more than 128 bytes
            - ESP_ERR_INVALID_SIZE and an empty list
        The same address twice in the blob
            - listed once
        to_blob with a buffer too small
            - returns 0
    state
        running, attached, leader
            - ACTIVE
        running, attached, not leader
            - NOT_LEADER
        running, not attached
            - NOT_ATTACHED
        not running (whatever the other two)
            - NOT_RUNNING
    pick_release
        Not the leader
            - NOT_LEADER
        The table holds an ID for the address (a given ID or none)
            - DONE with the table's ID
        No table ID, none given
            - ID_UNKNOWN
        No table ID, given ID not allocated
            - ID_NOT_IN_USE
        No table ID, given ID carries another known address
            - ID_OTHER_DEVICE
        No table ID, given ID allocated with no known address
            - DONE with the given ID

device_api_router_bans (router_bans_json.c)
    parse
        {"ext_address": "<16 hex>"}
            - ESP_OK; release false; router_id -1
        release true, router_id 12 or 12.0
            - ESP_OK; release true; router_id 12
        router_id given, release false or absent
            - ESP_OK; the value is checked and kept
        ext_address missing, not a string, or not 16 hex digits
            - ESP_ERR_INVALID_ARG; field "ext_address"
        release not a boolean
            - ESP_ERR_INVALID_ARG; field "release"
        router_id 12.5, "12", null, -1 or 63
            - ESP_ERR_INVALID_ARG; field "router_id"
        Not a JSON object
            - ESP_ERR_INVALID_ARG; field "body"
        Unknown keys
            - ignored
    path
        Prefix plus 16 hex digits, either case
            - ESP_OK and the 8 bytes
        A query string after the address
            - ignored
        Empty address, an extra path segment, bad digits
            - ESP_ERR_INVALID_ARG
    json
        Active, two entries, one with a router ID and refusals
            - active true, capacity 16; router_id, refused and last_refused_s on that entry
            - the other entry has refused 0 and neither router_id nor last_refused_s
        State known and not active
            - active false and the reason; no router_id on any entry
        Partial
            - partial true; no active, no reason, no router_id; the list and counters are there
        Empty list
            - "bans": []
        Reply with has_released, released false and a detail
            - released false and the detail after the GET fields
        Reply with released true
            - released true, no detail
        16 entries, all with every field
            - fits a 2048-byte buffer
        Buffer too small
            - returns -1
    release_detail
        Every br_core_router_ban_release_t value
            - the spec's text; NULL for DONE and NOT_ASKED; the stored error name for FAILED
```

## Tasks

Before Task 1: a worktree and branch `feat/router-ban` from `origin/master`; commit the spec and this plan there
(`docs: router ban list, design and plan`).

### Task 1: The filter hook in the generated OpenThread component

**Files:**
- Create: `p4/ot_port/ot_port_solicit_filter.h`, `p4/ot_port/ot_port_solicit_filter.c`
- Create: `p4/ot_port/test_host/main/test_solicit_filter.c`; modify the two `CMakeLists.txt` of `p4/ot_port/test_host`
- Modify: `tools/ot_radio_port.cmake`
- Create: `tools/tests/test_ot_radio_port.py`
- Modify: `p4/components/PATCHES.md`, `STYLEGUIDE.md` (the "Build mechanisms" sentence on the generated component)

**Interfaces:**
- Consumes: nothing.
- Produces: the three declarations of `ot_port_solicit_filter.h` (Design notes); a firmware whose
  `Mle::ProcessAddressSolicit` leaves with the default answer when `ot_port_address_solicit_refused` is true.

- [ ] **Step 1:** write the host tests of the `ot_port_solicit_filter` block and add the source and the test to the
  `p4/ot_port/test_host` project.
- [ ] **Step 2:** run `make test-host`; expected: the new tests fail to build (no such file).
- [ ] **Step 3:** implement the header and source.
- [ ] **Step 4:** run `make test-host`; expected: pass.
- [ ] **Step 5:** write `tools/tests/test_ot_radio_port.py` after `test_cache_arbitration_patch.py`: a throwaway
  CMake project and a fake IDF tree whose `components/openthread` holds synthetic files with exactly the texts the
  script looks up (the two existing patched files and a small `openthread/src/core/thread/mle_ftd.cpp`), plus a few
  sibling files and directories on every level. One class per scenario of the `tools/ot_radio_port.cmake` block.
  "Same files as before" compares a listing with content hashes of the fake IDF tree taken before the configure.
- [ ] **Step 6:** run `make test-tools`; expected: the existing-behaviour assertions pass, the new ones fail.
- [ ] **Step 7:** change `tools/ot_radio_port.cmake`:
  - `openthread`, `openthread/src`, `openthread/src/core` and `openthread/src/core/thread` become real directories
    made with the script's link-all helper, excluding the next path element on each level and `mle_ftd.cpp` on the
    last. Before a directory is made, a symlink of that name is removed.
  - A patched copy of `mle_ftd.cpp`: the include of `ot_port_solicit_filter.h` after the file's own
    `#include "mle.hpp"`, and one statement before the line
    `aInfo.mRouter = mRouterTable.FindRouter(aInfo.mExtAddress);` that exits the function when
    `ot_port_address_solicit_refused(aInfo.mExtAddress.m8)` is true. Both carry an `// ot_radio_port:` comment.
  - `ot_port_solicit_filter.c` linked into `src/port`, the header into `include`.
  - In the patched `CMakeLists.txt`, the second `git rev-parse` runs in IDF's `openthread` directory.
  - `mle_ftd.cpp` joins the configure dependencies; the header comment of the script lists the new copy.
- [ ] **Step 8:** run `make test-tools`; expected: pass.
- [ ] **Step 9:** run `make build`; expected: success. Then check in `p4/build`: `ot_port_components/openthread/
  openthread/src/core/thread/mle_ftd.cpp` is a regular file with the filter call, and `git -C $IDF_PATH status
  --porcelain --ignore-submodules=none` prints nothing new compared with before the build.
- [ ] **Step 10:** record the change in `PATCHES.md` ("Generated ESP-IDF copies": the directories, the third copy
  with its two edits, the second `CMakeLists.txt` replacement, the two linked files) and adjust the styleguide
  sentence. Run `make lint` and `make test-tools`; expected: pass.
- [ ] **Step 11:** commit (`feat(ot_port): address solicit filter in the generated OpenThread component`).

### Task 2: The pure list (`br_core`)

**Files:**
- Create: `p4/components/br_core/include/br_core_router_ban.h`, `p4/components/br_core/router_ban.c`
- Create: `p4/components/br_core/test_host/main/test_router_ban.c`
- Modify: `p4/components/br_core/CMakeLists.txt` (both branches), `test_host/main/CMakeLists.txt`,
  `test_host_c5/main/CMakeLists.txt`

**Interfaces:**
- Consumes: nothing.
- Produces: every type and pure function of `br_core_router_ban.h` (Design notes).

- [ ] **Step 1:** write the header (types and declarations only) and the host tests of the `br_core_router_ban`
  block, Review focus 2 and 4 included.
- [ ] **Step 2:** run `make test-host`; expected: link errors for the missing functions.
- [ ] **Step 3:** implement `router_ban.c`. It includes nothing from OpenThread or FreeRTOS.
- [ ] **Step 4:** run `make test-host`; expected: pass, in `test_host` and `test_host_c5`.
- [ ] **Step 5:** run `make lint`; commit (`feat(br_core): router ban list, the pure part`).

### Task 3: The runtime (`br_core`)

**Files:**
- Create: `p4/components/br_core/br_core_router_ban.c`
- Modify: `p4/components/br_core/br_core.c` (the lock helpers lose `static` and get the `core_` prefix;
  `br_core_note_storage_init` calls `core_router_ban_load`), `br_core_priv.h`, `include/br_core.h`,
  `CMakeLists.txt` (target branch only)

**Interfaces:**
- Consumes: Task 1's `ot_port_set_address_solicit_filter`; Task 2's types and functions.
- Produces: `br_core_router_ban_add`, `br_core_router_ban_remove`, `br_core_router_ban_read` (Design notes).

No host test: this file is OpenThread, NVS and FreeRTOS glue (spec section 8). Its behaviour is spec section 7,
block `br_core (br_core.c)`, and is checked on the board by Task 6's test.

- [ ] **Step 1:** in IDF's OpenThread, confirm how a router table entry without a known address reads through
  `otThreadGetRouterInfo` (expected: `mExtAddress` all zeros, from the entry being cleared on allocation). If it is
  anything else, stop and report before writing code.
- [ ] **Step 2:** move the four lock helpers to `br_core_priv.h` under their new names; adjust their callers in
  `br_core.c`. Run `make build`; expected: success, no behaviour change.
- [ ] **Step 3:** implement `br_core_router_ban.c` to the Design notes and spec section 7:
  - `core_router_ban_load`: mutex, blob read, a warning and an empty list for a blob that does not parse, filter
    registered when the list is not empty. Nothing is read when storage is degraded.
  - the filter: find, count, time stamp inside the critical section; the first-refusal log line outside it.
  - `add`, `remove`, `read` in the order the Design notes give. `read` fills `router_id` from the router table only
    when the state is `ACTIVE`; `now_us` is the uptime at the copy.
- [ ] **Step 4:** run `make build` and `make build-test`; expected: success. Run `make test-host`; expected: pass.
- [ ] **Step 5:** run `make lint`; commit (`feat(br_core): router ban list, storage, filter and release`).

### Task 4: The JSON layer (`device_api`)

**Files:**
- Create: `p4/components/device_api/router_bans_json.h`, `router_bans_json.c`
- Create: `p4/components/device_api/test_host/main/test_router_bans_json.c`
- Modify: `p4/components/device_api/CMakeLists.txt` (both branches), `test_host/main/CMakeLists.txt`,
  `test_host_c5/main/CMakeLists.txt`

**Interfaces:**
- Consumes: Task 2's header.
- Produces: the five declarations of `router_bans_json.h` (Design notes).

- [ ] **Step 1:** write the header and the host tests of the `device_api_router_bans` block, Review focus 2, 3 and
  5 included.
- [ ] **Step 2:** run `make test-host`; expected: link errors.
- [ ] **Step 3:** implement `router_bans_json.c` with the helpers the other `*_json.c` files use (`json_out`,
  cJSON for the body).
- [ ] **Step 4:** run `make test-host`; expected: pass.
- [ ] **Step 5:** run `make lint`; commit (`feat(device_api): router ban bodies`).

### Task 5: The handlers and the docs

**Files:**
- Modify: `p4/components/device_api/device_api.c` (three handlers after the `/device/thread` ones; three rows in
  the route table, the `DELETE` one a prefix route like the channels')
- Modify: `docs/api.md`, `docs/development.md`, `CHANGELOG.md` (if it has an unreleased section)

**Interfaces:**
- Consumes: Task 3's three functions; Task 4's five.
- Produces: the three endpoints of spec section 5.

- [ ] **Step 1:** implement the handlers. Status codes and bodies as in spec section 5 and the Global constraints:
  `GET` 200; `POST` 201 for a new entry and 200 for a listed one, `released` and `detail` only when `release` was
  asked; `ESP_ERR_INVALID_ARG` from `br_core_router_ban_add` is 400 `invalid_config` with `field` `ext_address`
  (own address) or `router_id` (own ID); `ESP_ERR_NO_MEM` is 409 `list_full`; any other error 500
  `storage_failed`. `DELETE` 204, 404 `unknown_ban`, 400 for a bad path. Body limit 128 bytes through
  `device_api_length_check`. Reply buffer 2048 bytes.
- [ ] **Step 2:** run `make build`, `make build-test` and `make test`; expected: success and pass.
- [ ] **Step 3:** docs. In `docs/api.md`: three rows after `PUT /device/thread` in the Device API table, and a
  subsection "Keeping a device from routing" after "Choosing the leader": what the list does, that it only works
  while this board leads and how to see that (`active`), the three `curl` calls, what `refused` and
  `last_refused_s` tell, and the warnings a user can hit (devices behind a banned router can lose the network; a
  release moves that router's children up to two minutes later; a factory-reset device is no longer listed; a ban
  costs one small request every minute or two). In `docs/development.md`: the on-board check list of spec
  section 8. A changelog line.
- [ ] **Step 4:** run `make lint` and `make docs`; expected: pass, no new warnings.
- [ ] **Step 5:** commit (`feat(device_api): /device/thread/router_bans`).

### Task 6: The on-board test (written, not run)

**Files:**
- Create: `p4/pytest/test_router_ban.py`

**Interfaces:**
- Consumes: the endpoints; the rig fixtures `board_ip`, `peer`, `stored_dataset`, and `thread_peer_address` from
  `test_latency.py` as `test_leader.py` uses them.
- Produces: the six checks of spec section 8, hardware-gated like `test_leader.py`.

- [ ] **Step 1:** write the test module: a fixture that empties the list afterwards (every listed address deleted,
  failures ignored); one test per numbered check of spec section 8. Waits: 90 s for the peer to become a child after
  a release, 200 s for the first refusal. The peer's extended address comes from its `extaddr` command. The leader
  swap of check 5 uses the peer's `leaderweight` as `test_leader.py` does, and puts it back.
- [ ] **Step 2:** run `uvx ruff check p4/pytest/test_router_ban.py` and `make lint`; expected: pass. Collect only:
  `pytest --collect-only p4/pytest/test_router_ban.py`; expected: the tests are listed, none run.
- [ ] **Step 3:** commit (`test(router_ban): on-board checks`).

## After the tasks

1. Whole-branch review, then fixes.
2. The hardware pass, only with the user's go-ahead: lease the board and the peer through the clerk, re-read
   `app.version`, flash the test build, run `make test-target TEST=p4/pytest/test_router_ban.py` and the existing
   `test_leader.py` and `test_topology.py` (the generated OpenThread component changed), on Thread channel 26.
3. Not covered on the rig and to say so in the PR: a far router's release through `router_id`, other vendors'
   stacks, a network with more than one banned device.
