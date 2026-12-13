# Router ban list: design

Date: 2026-12-11. Status: approved 2026-12-12; plan `docs/superpowers/plans/2026-12-12-router-ban.md`.

## 1. Purpose and scope

Some Thread devices are bad routers: they drop or delay the traffic they forward, and the devices behind them suffer.
Thread has no standard way to keep one device from becoming a router. The leader hands out router IDs, so a leader
that refuses chosen devices keeps them children. This board can be made the leader (leader weight and "Become leader",
`docs/superpowers/specs/2026-11-03-leader-weight-design.md`).

The user keeps a list of devices by hand. While this board is the leader, a listed device gets no router ID.

**Goals**

- A stored list of banned devices, set through the device API.
- While this board is the leader, a router request (Address Solicit) from a listed device is refused.
- A listed device that is a router now can be taken off its router ID in the same call.
- The API says whether the list is in force now, and how often each entry was refused.

**Non-goals**

- Web UI. It comes later, on the redesigned Topology page (PRs 71, 74, 79, 82), as its own design.
- Detecting bad routers automatically.
- Taking over leadership automatically. Take-over stays manual, as in the leader design.
- Any effect while another device is the leader.
- A ban that survives a factory reset of the banned device (see section 2, identity).
- A console command, a metric.

**Anti-goals**

- Any change of OpenThread's behaviour while the list is empty.
- A banned device that flaps between router and child.
- A list that looks in force when it is not.

## 2. Facts this design rests on (checked in IDF 6.1's OpenThread)

- The leader decides in `Mle::ProcessAddressSolicit` (`openthread/src/core/thread/mle_ftd.cpp`). The request carries
  the device's extended address (`AddrSolicitInfo::mExtAddress`), a reason, and optionally the router ID it wants
  back. The function starts from the answer "no address available" (status 1) and changes it to success when it
  grants. A device already in the router table gets its ID confirmed without any further check.
- The function is private and called from the same source file, so `-Wl,--wrap` cannot intercept it. A source patch
  is needed.
- The project already builds OpenThread from a generated component: `tools/ot_radio_port.cmake` makes
  `p4/build/ot_port_components/openthread` out of symlinks into IDF plus patched copies, each replaced text looked up
  first, and a missing text stops the configure. Today it links IDF's `openthread` submodule directory as a whole;
  patching a file inside it needs real directories down to `src/core/thread` with links for everything else.
  IDF's `CMakeLists.txt` also runs `git rev-parse` in `${CMAKE_CURRENT_SOURCE_DIR}/openthread` for
  `OPENTHREAD_VERSION`; once that is a real directory in the build tree, the call needs the same redirection to IDF's
  tree that the package version already has.
- A refused OpenThread device (`Mle::HandleAddressSolicitResponse`): if it had a router ID before, it drops its
  children and gives the ID up, once. It then stays a child, and it asks again: every advertisement of its parent
  runs `RoleTransitioner::DecideWhetherToUpgrade`, which restarts the 1 to 120 s jitter, and `HandleTimeTick` then
  sends a new request (reason "too few routers") while the network has fewer than 16 routers. Nothing on that path
  reads `mAddressSolicitRejected`. So a banned OpenThread device costs one small request and reply every minute or
  two, for as long as it is banned. It does not flap. Other vendors' stacks are not known (section 9).
- `otThreadReleaseRouterId(instance, id)` releases an ID in the leader's router table
  (`RouterTable::Release`). The released router sees the new router ID set, detaches and attaches again as a child in
  the same partition. It keeps its children until its next router request is refused, up to about two minutes later.
- `otThreadGetRouterInfo(instance, id, &info)` gives `mAllocated` and `mExtAddress` per router ID. The leader stores
  the extended address when it allocates an ID. A leader that restores its role after a reboot rebuilds the table
  from a neighbour's Route TLV and then knows the extended address only of routers that are its direct neighbours.
  So the leader can find a listed device's router ID for IDs it allocated since it last started, and for direct
  neighbours; not for a far router after a reboot of this board.
- After a take-over ("Become leader") the old routers ask the new leader for their IDs back (reason "parent partition
  change"). These requests go through the same function, so a take-over also puts the list in force for devices that
  were routers before.
- **Identity:** the extended address is all the request carries. A device that is factory-reset and joined again has
  a new one and is no longer on the list.

## 3. Approaches

1. **Refuse at the request (chosen).** A patch in `Mle::ProcessAddressSolicit` asks a filter before the router table
   is looked at. The device never becomes a router. Costs a third patched IDF file to carry.
2. **Kick afterwards, no patch.** Watch the router table and release the ID of a listed device. Rejected: the device
   becomes a router, takes children, is kicked, and repeats, which moves its children around each time. That is worse
   than the fault it is meant to cure.
3. **Wrap `RouterTable::Allocate` at link time.** Rejected: the call has no extended address, and the confirm path
   for a device already in the table does not pass through it.
4. **Security policy R bit, or the device's own `routereligible`.** Rejected: the first is for the whole network, the
   second needs access to the device.

The user chose 1 ("patched leader is fine", 2026-12-11) and a manual list.

## 4. Decisions

Decided by the user: manual list; patched leader; backend, API and tests now, UI later on the redesigned Topology
page. Everything else in this table is the author's call.

| Topic | Decision |
| --- | --- |
| Entry | one extended address (8 bytes). No name: the UI will join the Topology nickname itself |
| Capacity | 16 entries |
| Storage | NVS namespace `thread`, key `router_bans`, a blob of 8 bytes per entry; written only on a change; survives reboot and firmware updates; not touched by `net reset` (like `leader_adj`) |
| Own address | this board's own extended address cannot be listed. Checked when OpenThread can be asked within the lock wait; otherwise the entry is accepted (harmless: a leader never asks itself) |
| In force | only while this board is the leader in `BR_RUNNING`. The list can be read and changed in every mode |
| Refusal | every reason is refused (too few routers, child ID request, parent partition change, border router request), with status 1, "no address available" |
| Device already in the router table | refused as well (upstream would confirm its ID). Its table entry is left alone: the release in the add call, or the leader's own ageing of unreachable routers, removes it |
| Empty list | the filter is not installed; OpenThread runs upstream's code path |
| Release | optional in the add call (`"release": true`): the device's router ID is released once. Never done on its own, never repeated |
| Which ID is released | the one this board's router table holds for the address. If the table holds none (a far router after a reboot of this board), the caller's `router_id` is used when given: the later UI has it from the Topology scan. A `router_id` whose table entry carries a different, known address is not released |
| Release not possible | the entry is stored anyway; the reply says why nothing was released |
| Failed write | NVS can fail after it wrote the new list, so after any failed write the stored list is taken as unknown: the next add or remove writes the RAM list again, also when it changes nothing (an address already listed, an address not listed) |
| Counters | per entry, in RAM only: refusals since boot and the uptime of the last one |
| Logging | one line at the first refusal of an entry since boot (or since it was added), none after that: a banned device asks again every minute or two |
| Not leader | no take-over. `GET` answers `"active": false` with the reason |
| Styleguide | `STYLEGUIDE.md`; the patch is recorded in `p4/components/PATCHES.md` under "Generated ESP-IDF copies" |

## 5. API

Routes are registered in `device_api.c`'s table next to `/device/thread` and gated the same way. Errors use the
existing `json_err` helpers and the codes of `/device/thread` and `/device/channels`. An extended address is 16 hex
digits; input is accepted in either case, output is lower case.

### `GET /device/thread/router_bans`

```json
{"active": true, "capacity": 16,
 "bans": [{"ext_address": "f4ce36a1b2c3d4e5", "router_id": 12, "refused": 3, "last_refused_s": 41}]}
```

- `active`: the list is in force now. When `false`, `reason` is `not_leader` (attached, another device leads),
  `not_attached` (detached or disabled) or `not_running` (the mode is not `BR_RUNNING`).
- `router_id`: only while `active` and this board's router table holds a router ID for the address. Its absence does
  not prove the device is no router (section 2).
- `refused`: refusals of this entry since boot. `last_refused_s`: seconds since the last one; absent when there was
  none. A banned OpenThread device adds about one refusal every minute or two; a much higher rate marks a stack that
  retries hard.
- When the OpenThread lock was not free within the bounded wait the other Thread reads use: `"partial": true`,
  no `active`, no `router_id`. The stored list and the counters are always there.

### `POST /device/thread/router_bans`

Body, at most 128 bytes: `{"ext_address": "<16 hex>", "release": true, "router_id": 12}`. `release` is optional,
default `false`. `router_id` (0 to 62) is optional and only read with `release`.

- 201 with the `GET` body plus `"released": true|false` when `release` was asked, and a `detail` when it is `false`:
  `not leader`, `router id not known` (the table holds no ID for the address and no `router_id` was given),
  `router id not in use`, `router id belongs to another device`, `busy` (lock not free within 1 s), or the OpenThread
  error name.
- An address already listed: 200, same body; `release` is still honoured.
- 400 `invalid_config` with `field` `ext_address` (not 16 hex digits, or this board's own address), `release` (not
  a boolean), `router_id` (not an integer 0 to 62, or this board's own) or `body` (not a JSON object, or it holds
  the escape `\u0000` anywhere: the JSON library would end the string there); `length_required`; 413
  `payload_too_large`; 409 `list_full` (only for a list of 16; storage running out of memory is a 500); 500
  `storage_failed`.

### `DELETE /device/thread/router_bans/{ext_address}`

- 204. The device may become a router again by Thread's own rules; nothing is sent to it.
- 400 `invalid_config` (not 16 hex digits); 404 `unknown_ban`; 500 `storage_failed`.

## 6. Architecture

- **Generated OpenThread component** (`tools/ot_radio_port.cmake`): a third patched copy, `mle_ftd.cpp`. In
  `Mle::ProcessAddressSolicit`, after the default answer is set and before the router table lookup, a registered
  filter is asked with the extended address; "refuse" leaves the default answer and returns. No filter registered
  means upstream behaviour. The script gains real directories down to `openthread/src/core/thread`; the other entries
  stay symlinks. The patched `CMakeLists.txt` reads `OPENTHREAD_VERSION` from IDF's tree. `PATCHES.md` lists the
  changes.
- **`p4/ot_port`**: a small header and source linked into the generated component, with the registration call
  `ot_port_set_address_solicit_filter(filter, context)` and the lookup the patch uses. The filter type takes the
  context and the 8-byte address and returns whether to refuse. This keeps the `openthread` component free of a
  dependency on `br_core`. The registration is atomic with respect to a running call and may be made from any task.
- **`br_core`**:
  - `router_ban.c`, pure and host-tested: the list (add, remove, contains, capacity, no duplicates), the text form of
    an address (parse and format), the blob form for NVS, and the decision "in force or why not" from (mode, role).
    Header `include/br_core_router_ban.h`, prefix `br_core_router_ban_`.
  - In `br_core.c`: load at `br_core_note_storage_init`; `br_core_router_ban_add(ext, release, *result)`,
    `br_core_router_ban_remove(ext)`, `br_core_router_ban_read(*out)` (list, counters, and under a bounded lock wait
    the state and router IDs). The filter is registered at storage init when the stored list is not empty (before
    OpenThread starts), and registered or cleared when the list changes between empty and not empty.
  - The filter runs on the OpenThread task with the OpenThread lock held. It only compares against a RAM copy, counts
    and (rate-limited) logs. It never blocks, never touches NVS or lwIP, never takes the OpenThread lock. The list is
    changed from an HTTP task, so the RAM copy is guarded in a way that fits this (left to the builder).
- **`device_api`**: `router_bans_json.c/.h` (parse the `POST` body, write the `GET` body; host-tested) and the three
  handlers in `device_api.c`; the `DELETE` route is a prefix route like the channels one.
- **Docs**: three rows in the Device API table of `docs/api.md` and a subsection "Keeping a device from routing"
  next to "Choosing the leader": what it does, that it only works while this board leads, the `curl` calls, and the
  two warnings of section 8 a user can hit. No guide page until there is a UI.

Left to the builder: the names of the `ot_port` files, the guard of the RAM copy, how the cmake script is restructured,
the task split.

## 7. Behaviour (BDD skeleton)

```
br_core_router_ban (router_ban.c, pure)
    parse
        16 hex digits, either case
            - returns the 8 bytes
        Wrong length or a non-hex character
            - returns an error and leaves the output untouched
    format
        Any address
            - writes 16 lower-case hex digits
    add
        New address, list not full
            - the list holds it; reports "added"
        Address already in the list
            - the list is unchanged; reports "already there"
        List holds 16 entries
            - the list is unchanged; reports "full"
    remove
        Address in the list
            - the list no longer holds it; the other entries keep their order and counters
        Address not in the list
            - reports "not found"
    contains
        Address in the list / not in the list
            - true / false
    to_blob, from_blob
        Round trip
            - gives the same entries in the same order
        Blob length not a multiple of 8, or more than 16 entries
            - gives an empty list and an error
    state
        BR_RUNNING and leader
            - active
        BR_RUNNING, child or router
            - inactive, not_leader
        BR_RUNNING, detached or disabled
            - inactive, not_attached
        Any other mode
            - inactive, not_running

br_core (br_core.c)
    br_core_note_storage_init
        A stored list
            - the list is in RAM before OpenThread starts
        Nothing stored, or a blob that does not parse
            - empty list; one warning in the log for the bad blob
    storage init, then bring-up
        Stored list not empty
            - the filter is registered before OpenThread starts
        Stored list empty
            - no filter is registered
    br_core_router_ban_add
        New address, release not asked
            - stored in NVS, then in RAM; filter registered if the list was empty
            - returns ESP_OK
        This board's own address
            - returns ESP_ERR_INVALID_ARG; nothing stored
        List full
            - returns ESP_ERR_NO_MEM; nothing stored
        NVS write fails
            - returns the error; RAM list unchanged
        Release asked, this board leads, the router table holds an ID for the address
            - otThreadReleaseRouterId is called once for that ID; result "released"
            - a router_id given by the caller is ignored
        Release asked, the table holds no ID for the address, no router_id given
            - nothing released; result "router id not known"; the entry is stored
        Release asked, the table holds no ID for the address, router_id given, its entry has no known address
            - otThreadReleaseRouterId is called once for the given ID; result "released"
        Release asked, router_id given, its entry carries another known address
            - nothing released; result "router id belongs to another device"; the entry is stored
        Release asked, router_id given, that ID is not allocated
            - nothing released; result "router id not in use"; the entry is stored
        Release asked, router_id is this board's own
            - returns ESP_ERR_INVALID_ARG; nothing stored
        Release asked, this board is not the leader, or not BR_RUNNING
            - nothing released; result "not leader"; the entry is stored
        Release asked, OpenThread lock not free within 1 s
            - nothing released; result "busy"; the entry is stored
    br_core_router_ban_remove
        Address in the list
            - removed from NVS, then from RAM; filter cleared if the list is now empty
        Address not in the list
            - returns ESP_ERR_NOT_FOUND
    br_core_router_ban_read
        OpenThread up, lock free
            - list, counters, state, and the router ID of every entry that holds one
        Lock not free in time, or OpenThread not up
            - list and counters; marked partial (lock) or inactive not_running (not up)
    filter
        Address in the list
            - returns "refuse"; that entry's counter goes up by one and its last-refusal time is now
            - logs one line at the entry's first refusal, nothing after that
        Address not in the list
            - returns "allow"; no counter changes

Mle::ProcessAddressSolicit (patched)
    No filter registered
        - behaves as upstream
    Filter allows
        - behaves as upstream
    Filter refuses, device not in the router table
        - answers status 1 without a router ID; the router table is unchanged
    Filter refuses, device in the router table
        - answers status 1 without a router ID; the router table is unchanged

tools/ot_radio_port.cmake
    The text to replace is in IDF's mle_ftd.cpp
        - the generated component holds the patched copy; IDF's tree is unchanged
    The text is not there any more
        - the configure stops with an error naming the IDF file

device_api
    GET /device/thread/router_bans
        Leader, lock free
            - 200 with active true, capacity, bans with router_id where held, refused, and last_refused_s where refused
        Not the leader
            - 200 with active false and the reason; no router_id
        Lock not free in time
            - 200 with partial true, the list and counters
    POST /device/thread/router_bans
        Valid new address
            - 201 with the GET body
        Address already listed
            - 200 with the GET body
        release true and released
            - the body carries released true
        release true and not released
            - the body carries released false and the detail
        Bad ext_address, own address, release not a boolean, bad or own router_id, no JSON object
            - 400 invalid_config with the field
        Body over 128 bytes / no Content-Length
            - 413 payload_too_large / length_required
        List full
            - 409 list_full
        Storage fails
            - 500 storage_failed
    DELETE /device/thread/router_bans/{ext_address}
        Listed address
            - 204
        Address not listed
            - 404 unknown_ban
        Not 16 hex digits
            - 400 invalid_config
```

## 8. Testing

- Host tests (`br_core/test_host`, `device_api/test_host`): everything under `br_core_router_ban` and the JSON parse
  and write, one `TEST_CASE("<scenario>: <effect>")` per effect.
- `br_core.c`, the handlers and the patch are checked on the board. `p4/pytest/test_router_ban.py`, with the Thread
  peer (ot_cli on the C6 devkit) on Thread channel 26:
  1. The board forms the network and leads; the peer joins and becomes a router. `GET`: `active` true, empty list.
  2. `POST` the peer's address with `release`: `released` true; the peer is a child within about a minute; within
     about 3 more minutes `refused` is above 0 without any command on the peer, and the peer is still a child.
     `state router` on the peer leaves it a child.
  3. Reboot the board: the list is still there, the peer is still a child once the board leads again. (On this
     two-device rig the peer is a direct neighbour, so the far-router case of `router_id` is not covered on the
     board; the host tests cover its decision.)
  4. `DELETE`: 204; `state router` on the peer succeeds.
  5. With the peer as leader and the board as router: `GET` says `active` false, `not_leader`; a `POST` with `release`
     stores the entry and answers `released` false, `not leader`.
  6. The error replies of section 5.
- The on-board test is written in the plan and run in the batched hardware pass after review and fixes, not inside a
  task. The board is leased through the clerk first.
- With an empty list: the existing Thread tests pass unchanged.

## 9. Risks and open points

- **A ban is not silent.** A banned OpenThread device asks again every minute or two while the network has fewer
  than 16 routers: one small request and reply each time, for good.
- **Other vendors' stacks.** Only OpenThread's reaction to a refusal is known. A device that asks again every few
  seconds would cost air time; `refused` and `last_refused_s` show the rate. Not checkable on the bench rig; to watch
  on the real network.
- **A wrong `router_id`.** With a stale Topology scan the caller can name an ID that now belongs to another router
  whose address this board does not know. That router is released, attaches again and asks for an ID within two
  minutes; its children may move once.
- **Orphans.** If a banned device is the only router in reach of some devices, they lose the network. The board
  cannot know this. The docs say so; the later UI should warn in its confirm dialog.
- **Leadership is not kept by itself.** If this board is off for about two minutes, another router takes over and
  keeps the role (leader design, section 6). From then on the list does nothing until "Become leader" is pressed
  again. `GET` shows `active` false; nothing else tells the user.
- **Release moves children, late.** The released router keeps its children until its next request is refused, up to
  about two minutes after the call. Then they attach elsewhere, and traffic to them can drop while they do.
- **Patch upkeep.** A third patched IDF file. An IDF update that changes the replaced text stops the configure, as
  for the other two.
- **Thread conformance.** A leader that refuses on identity is outside the Thread specification. The status it sends
  is a standard one.
