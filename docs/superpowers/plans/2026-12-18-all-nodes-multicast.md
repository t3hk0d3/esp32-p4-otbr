# All-nodes multicast reception (issue 88): implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the board receives link-local all-nodes multicast (`ff02::1`, MAC `33:33:00:00:00:01`) on Ethernet in every
network mode, so multicast Router Advertisements reach lwIP and OpenThread, and a full EMAC address filter can no longer
silently drop a multicast group.

**Architecture:** netcfg takes over the Ethernet MAC filter callback of every netif it makes. A pure, host-tested
group table (`mcast_table.c`) counts references per multicast MAC, programs the EMAC's perfect filter once per MAC,
and switches the EMAC to pass-all-multicast the first time a filter entry cannot be added. A target-only glue
(`mcast_glue.c`) drives the EMAC through `esp_eth_ioctl`, serialises callers and joins all-nodes when the interfaces
start.

**Tech stack:** ESP-IDF v6.1 (esp_eth, esp_netif, lwIP), Unity host tests on the `linux` target, pytest-embedded with
Docker macvlan containers on the LAN.

**Spec:** none. The requirements come from the issue 88 investigation (2026-12-18), summarised under "Background".
Issue: https://github.com/t3hk0d3/esp32-p4-otbr/issues/88.

**Styleguide:** `STYLEGUIDE.md`. In short:
- astyle through `make lint`, `snake_case`, public names prefixed `netcfg_`;
- `esp_err_t` with `ESP_RETURN_ON_ERROR`, one `static const char *TAG` per file;
- host tests in `p4/components/netcfg/test_host/`, `TEST_CASE("<scenario>: <effect>", "[netcfg]")`; netcfg has no
  `test_host_c5` (nothing here depends on the radio chip);
- test seams (ops structs) only where a host test needs them: the table's EMAC ops are one;
- target tests in `p4/pytest/test_<feature>.py`;
- commands run as `<command> 2>&1 | tee <scratchpad>/<name>.log`.

## Background (what the investigation showed)

- IDF v6.1 programs the EMAC's destination-address filter only from the groups lwIP joins (MLD and IGMP, through the
  netif's `driver_set_mac_filter`, `esp_netif_lwip.c` around line 1040). lwIP never joins `ff02::1`: `mld6.c` assumes
  the driver passes it. The EMAC init never enables pass-all-multicast. So no multicast RA reaches the board; it learns
  routers only from unicast replies to its own Router Solicitations.
- Effect: an on-link prefix that only other routers advertise by multicast (other Thread border routers' on-link
  prefixes, a second router's ULA) is unknown to lwIP. A Thread device's reply to a LAN host in that prefix is routed
  to some router and lost. On the rig: LAN host in `fd28:…/64` → device 0/5; from `fdaa:1::/64` 5/5.
- PoC (one `ETH_CMD_ADD_MAC_FILTER` of `33:33:00:00:00:01` after `esp_eth_start`, build `20261218T163703Z-7f6a942-dirty`):
  the board forms an address in the multicast-only prefix, `br routers` lists all four routers on the LAN, and the
  device answers 5/5 from that prefix.
- The P4 EMAC has 8 address filter slots (`EMAC_LL_MAX_MAC_ADDR_NUM`), slot 0 being the board's own MAC.
  `emac_hal_add_addr_da_filter_auto` takes the first free slot, does not deduplicate, and returns `ESP_FAIL` when all
  are taken. In split mode both netifs share one MAC, so each adds its own copy of a group. lwIP only logs a failed
  add; the group is then silently not received.
- Not changed by this plan: packets to the board's own Thread addresses (and replies to `ot ping` from the board
  console) are taken by lwIP, which holds the same addresses on its Thread netif. That is how the shared netifs work.

## Global constraints

- All-nodes MAC: `33:33:00:00:00:01`. Joined once per interface start, held until `netcfg_ifaces_destroy`.
- Group table capacity: 16 distinct MACs (`NETCFG_MCAST_GROUPS_MAX`), above the 7 free EMAC slots so groups are still
  counted after the fallback.
- Fallback: the first failed EMAC filter add, or a 17th distinct MAC, turns pass-all-multicast on
  (`ETH_CMD_S_ALL_MULTICAST`). It stays on until `netcfg_mcast_reset`. One `ESP_LOGW` line when it turns on, none
  after.
- The filter callback returns `ESP_OK` whenever the group will be received (filter entry or pass-all-multicast), so
  lwIP logs no error for a handled overflow.
- A MAC is added to the EMAC once, however many netifs or joins reference it, and removed when its last reference
  leaves.
- The table and glue never call lwIP. They are called from the lwIP tcpip task (MLD/IGMP callbacks) and from the
  netcfg task (`netcfg_ifaces_start`, `netcfg_ifaces_destroy`); the glue serialises them with one FreeRTOS mutex.
- IDF's tree is never written to.
- No flashing inside tasks. The target test is written in Task 3 and run in one batched on-board pass after review and
  fixes, with `p4-otbr-boards/p4-otbr-a` leased through the clerk and `app.version` re-read before every OTA.

## Review focus

- Split mode, both netifs joining the same groups (solicited-node, IPv4 all-systems): one EMAC slot per MAC, not two.
  Test: Task 1 "Two references to one MAC".
- A group lwIP leaves after the fallback turned on: no `ETH_CMD_DEL_MAC_FILTER` for a MAC that never got a slot.
  Test: Task 1 "Leave after fallback".
- `netcfg_ifaces_destroy` after a failed half-way start, then a new start: no stale EMAC entries, all-nodes joined
  again, pass-all-multicast off. Test: Task 1 "Reset", Task 2 manual check in the on-board pass (trial revert).
- lwIP joining a group before `netcfg_ifaces_start` joins all-nodes (netif up happens on the Ethernet start event):
  order must not matter. Test: Task 1 "Join order".
- A multicast-only prefix on the Thread backbone VLAN in split mode. Test: Task 3, split-mode case.

---

## File structure

- Create `p4/components/netcfg/include/netcfg_mcast.h`: the pure table's types and functions.
- Create `p4/components/netcfg/mcast_table.c`: the pure table (host-tested).
- Create `p4/components/netcfg/mcast_glue.c`: EMAC ops through `esp_eth_ioctl`, the mutex, the esp_netif filter
  callback, the all-nodes join (target only).
- Modify `p4/components/netcfg/netcfg_glue.h`: glue functions (section `/* ---- mcast_glue.c ---- */`).
- Modify `p4/components/netcfg/vlan_glue.c`: `vlan_set_mac_filter` goes through the glue.
- Modify `p4/components/netcfg/ifaces.c`: take over the untagged netif's driver config after attach; init, join,
  reset in create/start/destroy.
- Modify `p4/components/netcfg/CMakeLists.txt`: `mcast_table.c` in both source lists, `mcast_glue.c` in the target list.
- Create `p4/components/netcfg/test_host/main/test_mcast.c`; add it to `test_host/main/CMakeLists.txt`.
- Create `p4/pytest/test_multicast_ra.py`; add the marker `lan_ra` to `p4/pytest/pytest.ini` (excluded by default).
- Modify `CHANGELOG.md` (`[Unreleased]` → `### Fixed`).

## BDD skeleton

```
netcfg_mcast (mcast_table.c)
    netcfg_mcast_init
        On a fresh table
            - holds no groups
            - netcfg_mcast_all_multicast() is false
            - calls no op
    netcfg_mcast_join
        First reference to a MAC, filter has room
            - calls ops->add_filter once with that MAC
            - returns ESP_OK
            - netcfg_mcast_refs(mac) is 1
        Two references to one MAC (split mode: both netifs join)
            - calls ops->add_filter only for the first
            - netcfg_mcast_refs(mac) is 2
        ops->add_filter fails (EMAC slots full)
            - calls ops->set_all_multicast(true) once
            - returns ESP_OK
            - netcfg_mcast_all_multicast() is true
            - the MAC is counted without a filter slot
        Already in pass-all-multicast
            - calls neither add_filter nor set_all_multicast
            - returns ESP_OK and counts the reference
        17th distinct MAC (table full)
            - turns pass-all-multicast on if it is off
            - returns ESP_OK; the MAC is not counted
        ops->set_all_multicast fails
            - returns that error
            - netcfg_mcast_all_multicast() stays false
            - the MAC is not counted
        NULL MAC
            - returns ESP_ERR_INVALID_ARG, calls no op
        Join order (all-nodes after other groups, or before)
            - every MAC ends with one add_filter call, in join order
    netcfg_mcast_leave
        Last reference to a MAC that has a filter slot
            - calls ops->remove_filter once with that MAC
            - netcfg_mcast_refs(mac) is 0
        One of two references
            - calls no op; netcfg_mcast_refs(mac) is 1
        Leave after fallback (the MAC never got a slot)
            - calls no op; the reference is dropped
        MAC with a slot, after the fallback turned on
            - calls ops->remove_filter (its slot is freed)
        Unknown MAC
            - returns ESP_ERR_NOT_FOUND, calls no op
        ops->remove_filter fails
            - returns that error; the reference is dropped anyway (the slot state is unknown, the count is not)
    netcfg_mcast_reset
        Table with slotted MACs and pass-all-multicast on
            - calls ops->remove_filter for every slotted MAC
            - calls ops->set_all_multicast(false) once
            - the table is empty and netcfg_mcast_all_multicast() is false
            - returns the first op error, after trying all of them
        Empty table, filtered
            - calls no op, returns ESP_OK

mcast_glue.c (target; checked on board, Task 3)
    netcfg_mcast_glue_init(eth)
        - binds the table's ops to esp_eth_ioctl on `eth` (ETH_CMD_ADD_MAC_FILTER, ETH_CMD_DEL_MAC_FILTER,
          ETH_CMD_S_ALL_MULTICAST)
    netcfg_mcast_set_mac_filter(handle, mac, mac_len, add)   (esp_netif driver_set_mac_filter)
        - mac_len other than 6: ESP_ERR_INVALID_ARG
        - add: netcfg_mcast_join under the mutex; else netcfg_mcast_leave
    netcfg_mcast_glue_join_all_nodes()
        - joins 33:33:00:00:00:01
    netcfg_mcast_glue_reset()
        - netcfg_mcast_reset under the mutex

ifaces.c
    add_iface (untagged)
        - after esp_netif_attach, sets the netif's driver config to: handle = eth, transmit = esp_eth_transmit,
          driver_free_rx_buffer = free of the buffer, driver_set_mac_filter = netcfg_mcast_set_mac_filter
    netcfg_ifaces_start
        - joins all-nodes after esp_eth_start; a failed join fails the start
    netcfg_ifaces_destroy
        - resets the glue after the netifs are destroyed
vlan_glue.c
    vlan_set_mac_filter
        - forwards to netcfg_mcast_set_mac_filter

test_multicast_ra.py (on board)
    Single mode, multicast RA with a 60 s test PIO from a LAN container
        - the board forms an address in the test prefix within 10 s (GET /device/network)
    Split mode, the same RA on the Thread backbone VLAN
        - thread_bb forms an address in the test prefix within 10 s
```

---

### Task 1: Multicast group table (pure)

**Files:**
- Create: `p4/components/netcfg/include/netcfg_mcast.h`, `p4/components/netcfg/mcast_table.c`
- Modify: `p4/components/netcfg/CMakeLists.txt` (both `SRCS` lists)
- Test: `p4/components/netcfg/test_host/main/test_mcast.c`, `p4/components/netcfg/test_host/main/CMakeLists.txt`

**Interfaces:**
- Produces (`netcfg_mcast.h`):
  - `#define NETCFG_MCAST_MAC_LEN 6`, `#define NETCFG_MCAST_GROUPS_MAX 16`
  - `typedef struct { esp_err_t (*add_filter)(void *ctx, const uint8_t mac[NETCFG_MCAST_MAC_LEN]); esp_err_t (*remove_filter)(void *ctx, const uint8_t mac[NETCFG_MCAST_MAC_LEN]); esp_err_t (*set_all_multicast)(void *ctx, bool enable); void *ctx; } netcfg_mcast_ops_t;`
  - `typedef struct { const netcfg_mcast_ops_t *ops; bool all_multicast; struct { uint8_t mac[NETCFG_MCAST_MAC_LEN]; uint16_t refs; bool slotted; } group[NETCFG_MCAST_GROUPS_MAX]; } netcfg_mcast_t;`
  - `void netcfg_mcast_init(netcfg_mcast_t *m, const netcfg_mcast_ops_t *ops);`
  - `esp_err_t netcfg_mcast_join(netcfg_mcast_t *m, const uint8_t *mac);`
  - `esp_err_t netcfg_mcast_leave(netcfg_mcast_t *m, const uint8_t *mac);`
  - `esp_err_t netcfg_mcast_reset(netcfg_mcast_t *m);`
  - `bool netcfg_mcast_all_multicast(const netcfg_mcast_t *m);`
  - `uint16_t netcfg_mcast_refs(const netcfg_mcast_t *m, const uint8_t *mac);` (0 for an unknown MAC)
- The table is not thread-safe and logs nothing; the glue does both.

- [ ] **Step 1: Write the failing tests** in `test_mcast.c`: one `TEST_CASE` per effect of the `netcfg_mcast` part of
  the BDD skeleton, named `"<scenario>: <effect>"`, tag `[netcfg]`. A fake ops struct records every call (op, MAC,
  enable flag) in order and has a per-op forced result. Use `33:33:00:00:00:01`, `33:33:ff:d2:ca:fc` and
  `01:00:5e:00:00:01` as the sample MACs; the table-full case joins 16 distinct MACs `33:33:00:00:01:00`..`0f` first.
- [ ] **Step 2: Run them, expect a build failure** (no `netcfg_mcast.h`):
  `make test-host 2>&1 | tee <scratchpad>/mcast_red.log`
- [ ] **Step 3: Implement `mcast_table.c`** with the signatures above. "Slotted" means `add_filter` succeeded for that
  MAC; only slotted MACs are ever passed to `remove_filter`. `netcfg_mcast_join` on a full table does not record the
  MAC, so a later `leave` of it returns `ESP_ERR_NOT_FOUND`; the glue ignores that result (Task 2).
- [ ] **Step 4: Run the host tests, expect PASS:** `make test-host 2>&1 | tee <scratchpad>/mcast_green.log`
- [ ] **Step 5: Lint:** `make lint 2>&1 | tee <scratchpad>/mcast_lint.log`
- [ ] **Step 6: Commit** `feat(netcfg): multicast group table with pass-all-multicast fallback`

### Task 2: EMAC glue and netif wiring

**Files:**
- Create: `p4/components/netcfg/mcast_glue.c`
- Modify: `p4/components/netcfg/netcfg_glue.h`, `p4/components/netcfg/vlan_glue.c`, `p4/components/netcfg/ifaces.c`,
  `p4/components/netcfg/CMakeLists.txt` (target `SRCS`), `CHANGELOG.md`

**Interfaces:**
- Consumes: Task 1's `netcfg_mcast_*`.
- Produces (`netcfg_glue.h`):
  - `void netcfg_mcast_glue_init(esp_eth_handle_t eth);` (called in `netcfg_ifaces_create` before the first
    `add_iface`; creates the mutex once, re-binds the ops to `eth` on every call)
  - `esp_err_t netcfg_mcast_set_mac_filter(void *handle, const uint8_t *mac, size_t mac_len, bool add);` (the
    esp_netif `driver_set_mac_filter` of every netcfg netif; `handle` is unused)
  - `esp_err_t netcfg_mcast_glue_join_all_nodes(void);`
  - `esp_err_t netcfg_mcast_glue_reset(void);`

- [ ] **Step 1: Implement `mcast_glue.c`.** The three ops wrap `esp_eth_ioctl` with `ETH_CMD_ADD_MAC_FILTER`,
  `ETH_CMD_DEL_MAC_FILTER` and `ETH_CMD_S_ALL_MULTICAST` (a `bool *`). The mutex wraps every table call. The one
  `ESP_LOGW` names the MAC whose add failed and says pass-all-multicast is on. `netcfg_mcast_set_mac_filter` maps an
  `ESP_ERR_NOT_FOUND` from a leave to `ESP_OK`. A header comment lists the IDF v6.1 facts this relies on, as
  `vlan_glue.c` does: the 8 slots and no dedupe (`emac_hal.c`, `emac_hal_add_addr_da_filter_auto`), lwIP never joining
  all-nodes (`mld6.c` header), and the filter callback being registered at `netif_add` only when
  `driver_set_mac_filter` is set (`esp_netif_lwip.c`, `esp_netif_lwip_add`).
- [ ] **Step 2: `vlan_glue.c`:** `vlan_set_mac_filter` keeps its length check and calls
  `netcfg_mcast_set_mac_filter`.
- [ ] **Step 3: `ifaces.c`:**
  - `netcfg_ifaces_create`: `netcfg_mcast_glue_init(eth)` before the first `add_iface`.
  - `add_iface`, untagged branch: right after `esp_netif_attach`, `esp_netif_set_driver_config` with the four fields
    of the BDD skeleton. The buffer free is a static function in `ifaces.c` that calls `free` (the stock glue's
    `eth_l2_free` is static in IDF and does the same). Check before relying on it that `esp_netif_lwip_add` (which
    registers the MLD/IGMP callbacks) runs after this point, at `esp_netif_start`; note the result in a comment.
  - `netcfg_ifaces_start`: after `esp_eth_start`, `netcfg_mcast_glue_join_all_nodes()` with `ESP_RETURN_ON_ERROR`.
  - `netcfg_ifaces_destroy`: `netcfg_mcast_glue_reset()` after the netifs and glues are freed; a failure is logged,
    not returned (destroy returns void).
- [ ] **Step 4: Build both images:**
  `bash -c 'make build && make build-test' 2>&1 | tee <scratchpad>/mcast_build.log` — expect both "Project build
  complete".
- [ ] **Step 5: Host tests and lint still pass:**
  `bash -c 'make test-host && make lint' 2>&1 | tee <scratchpad>/mcast_checks.log`
- [ ] **Step 6: CHANGELOG** `[Unreleased]` → `### Fixed`: "The board now receives Router Advertisements sent to all
  nodes, so Thread devices can answer LAN hosts whose address comes from a prefix that another router advertises
  (issue 88). When the Ethernet controller's multicast filter is full, it falls back to receiving all multicast."
- [ ] **Step 7: Commit** `fix(netcfg): receive all-nodes multicast; fall back to pass-all-multicast when the filter is full`

### Task 3: On-board test

**Files:**
- Create: `p4/pytest/test_multicast_ra.py`
- Modify: `p4/pytest/pytest.ini` (marker `lan_ra`, added to the `addopts` exclusions)

**Interfaces:**
- Consumes: the board's `GET /device/network` (`interfaces[].ipv6`), `PUT /device/network` and
  `POST /device/network/confirm` for the split-mode case.

- [ ] **Step 1: Write the test module.** Module docstring as in `test_pd.py`: rig, env, run line. Marker `lan_ra`
  (`env RA_HOST_IF` default `mgmt0`, `RA_SPLIT_HOST_IF` for the backbone VLAN host interface; the split case skips
  without it). A module fixture makes a Docker macvlan network on the host interface the way `test_pd.py`'s
  `lan_network` does, and removes it afterwards. The RA comes from a `python:3.14-alpine` container on that network
  (`NET_RAW`) running a script next to the test: ICMPv6 type 134, router lifetime 0, one PIO (L and A set, valid and
  preferred 60 s), sent to `ff02::1` with hop limit 255. Test prefixes `fdee:8888:0:1::/64` (single) and
  `fdee:8888:0:2::/64` (split). Two tests, one per scenario of the skeleton, each sending the RA twice 3 s apart and
  polling `GET /device/network` for 10 s. The split case saves the network config, switches, confirms, and puts the
  saved config back in teardown.
- [ ] **Step 2: Collect it without a board:**
  `.venv/bin/pytest p4/pytest/test_multicast_ra.py --collect-only -m lan_ra 2>&1 | tee <scratchpad>/mcast_collect.log`
  — expect 2 tests collected.
- [ ] **Step 3: Lint:** `make lint 2>&1 | tee <scratchpad>/mcast_lint3.log`
- [ ] **Step 4: Commit** `test(netcfg): on-board multicast RA test`

### On-board pass (after review and fixes, not part of a task)

Flash budget: one P4 OTA of `make build-test`; no C6 write unless the device check below is wanted, then `c6-6403`
with `ot_cli` and its esp_sdr backup put back afterwards.

1. Lease `p4-otbr-boards/p4-otbr-a`; read `app.version`; note mode and dataset.
2. `make build-test && make ota BOARD=192.168.1.117`; wait for `app.version` to change and 60 s of uptime.
3. `make test-target TEST=p4/pytest/test_multicast_ra.py MARK=lan_ra TARGET_PYTEST="/home/tehkode/dev/esp32-otbr/.venv/bin/pytest --skip-autoflash y"`
   (with `RA_SPLIT_HOST_IF` set for the split case).
4. Console checks: `br routers` lists every router on the LAN, with `ms-since-rx` under 30 s; the boot log has no
   pass-all-multicast line in single mode on the rig.
5. Optional: the issue 88 device check — LAN host in a multicast-only prefix pings a Thread child's OMR address.
6. Put the build, mode and dataset back; release with a note.
