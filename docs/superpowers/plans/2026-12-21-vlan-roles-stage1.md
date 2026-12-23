# VLAN roles, stage 1: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the network config becomes a list of at most two VLANs, each with a set of roles (`admin`,
`thread-mgmt`, `thread-backbone`, `rcp-proxy`, `usb-ip`, `zigbee`), and every per-interface decision (HTTP policy,
isolation, names, accessors) follows from the roles; issue 83's setup (Home Assistant's REST access on a VLAN without
the Thread backbone) becomes one config.

**Architecture:** `netcfg`'s pure part gets the new model (types, JSON in the new and the old shape, stored text,
validation, names, policy by role) with host tests; its runtime part (`ifaces.c`, `netcfg.c`, `ip6_hooks.c`) keeps
its mechanisms and asks the roles instead of the mode and side. The components that read today's mode or the
`mgmt` netif move to role-based accessors. The web UI (`p4/web`) gets the new API shape, a shared role helper, the
rebuilt Ethernet page (network cards and the role matrix) and the pages that assumed split mode. mDNS and IPv6 do not
change in this stage.

**Tech stack:** ESP-IDF v6.1, C, cJSON, Unity host tests on the `linux` target; Preact + TypeScript, Vitest,
Playwright; pytest-embedded for the on-board suite.

**Spec:** `docs/superpowers/specs/2026-12-18-vlan-roles-design.md` (approved 2026-12-21), sections 1 to 8 and the
stage 1 parts of section 10. Read it with this plan; the mockup is
`docs/superpowers/specs/2026-12-18-vlan-roles-mockup.html`.

**Styleguide:** `STYLEGUIDE.md`. In short:
- C: astyle through `make lint`, `snake_case`, prefix `netcfg_` (and each component's own), `esp_err_t` with
  `ESP_RETURN_ON_ERROR`, one `TAG` per file; host tests in `<component>/test_host/`, named
  `TEST_CASE("<scenario>: <effect>", "[<component>]")` (netcfg's existing cases say `On <situation>: <outcome>`;
  new cases follow that local form), and in `test_host_c5/` wherever the component has one (netcfg has none).
- Web: `snake_case` files, pure decisions in `logic.ts` / `lib/`, components only render; words from
  `lib/words.ts`; CSS Modules with tokens only; Vitest files mirror `src/` under `p4/web/tests/`, nesting
  `describe(module) > describe(function) > describe(scenario) > it(effect)`; e2e in `p4/web/e2e/<area>.spec.ts`;
  Biome.
- Target tests in `p4/pytest/test_<feature>.py`; tool tests in `tools/tests/`, a class per scenario.
- Docs: guide or reference, as the styleguide's "Commands and docs" says.
- Commands run as `<command> 2>&1 | tee <scratchpad>/<name>.log`.

## Global constraints

- `NETCFG_VLANS_MAX` is 2. `CONFIG_MDNS_MAX_INTERFACES` (2, `p4/sdkconfig.defaults`) and `NETCFG_MAX_IFACES`
  (`netcfg_vlan.h`) must equal it.
- Role names on the wire, exactly: `admin`, `thread-mgmt`, `thread-backbone`, `rcp-proxy`, `usb-ip`, `zigbee`. Matrix
  order in the web UI: the same order.
- New JSON shape (stored, `GET` `active`/`trial`, `PUT`): `{ "vlans": [ { "vlan": 0 | 1..4094, "ipv4": {...as
  today...}, "roles": [...] } ], "trel": true | false }`. No `ipv6` key in this stage; an `ipv6` key is refused
  (unknown key) until stage 3.
- Rules (spec section 4): 1 to 2 VLANs; exactly one `thread-backbone`; at least one `admin`; every VLAN at least one
  role; one VLAN has all six roles; IDs distinct, at most one untagged; static IPv4 rules as today.
- New `bad_field` names: `vlans`, `vlans[<i>]`, `vlans[<i>].vlan`, `vlans[<i>].roles`, `vlans[<i>].ipv4`,
  `vlans[<i>].ipv4.addr`, `.mask`, `.gw`, `.dns`, `json`, `trel`. A body or stored text in today's shape (it has
  `mode`, no `vlans`) reports today's names (`mode`, `single`, `mgmt`, `thread_bb`, `vlan`, `ipv4`, `ipv4.addr`, ...).
- Old shape mapping: `single` is one VLAN with all six roles. `split` is `mgmt` with `admin`, `rcp-proxy`, `usb-ip`,
  `zigbee`, then `thread_bb` with `thread-mgmt`, `thread-backbone`, `rcp-proxy`.
- Stored text: today's shape when today's shape can express the config (one VLAN; two VLANs with exactly the split
  roles of the line above, in either list order), the new shape otherwise. API output is always the new shape.
- Interface names: one VLAN `eth`; two: `thread_bb` for the backbone VLAN, `mgmt` for the other. `dhcp_iface` says
  `single` for the only VLAN. USB/IP `interface`: `single`, `mgmt`, `thread_bb`, `both` or `none`.
- `GET /device/network`: `mode` stays, `single` for one VLAN, `split` for two. `interfaces[]` entries gain `roles`.
- `http_advert_available` (and the `_http._tcp` advert) only when the backbone VLAN has `admin`.
- mDNS: unchanged, on the backbone VLAN only, every record (`_meshcop._udp` included).
- No behaviour change for a board that keeps its stored config: today's two configs give today's answers for every
  service, name and log line.
- The one breaking API change: `active` / `trial` in the new shape (release notes).
- No flashing inside tasks. Task 7's on-board tests are written, not run; they run in one batched hardware pass after
  review and fixes, with the board leased through the clerk and `app.version` re-read before every on-board action.
- Thread tests on the rig form on channel 26; never 11, 15 or 25.
- Commit trailers follow the session's attribution rule; the plan names only the subject lines.

Calls this plan makes where the spec leaves room (the spec's "left to the builder" and finer points):

- `netcfg_equal` compares VLANs as a set (same count, each VLAN of one config identical to one of the other), so a
  stored split text read back equals a config whose list had the backbone first.
- A body without `mode` and without `vlans` fails with `vlans` (today: `mode`).
- Old-shape input reports today's field names: parse errors as today; a rule broken after the mapping reports its new
  name with the `vlans[<i>].` prefix removed (equal IDs give `vlan`, two static addresses in one subnet `ipv4.addr`,
  as today).
- Equal IDs and two untagged VLANs name the second VLAN's `vlan`; two static addresses in one subnet name the second
  VLAN's `ipv4.addr`; a broken count, backbone or admin rule names `vlans`.
- `bad_field` strings stay static: a table of field names per index, guarded by a static assert on
  `NETCFG_VLANS_MAX == 2`.
- USB/IP `interface` with two VLANs: `mgmt` or `thread_bb` when one VLAN has `usb-ip`, `both`, `none`. Computed by a
  pure `netcfg` function from the running config.
- `netnames_set_mode` becomes `netnames_set_http_advert_allowed(bool allowed)`; `app_main` passes "the backbone VLAN
  has `admin`".
- A log line per VLAN at start: `netcfg: <name> vlan <tag|untagged> roles <comma list>`; the existing
  `netcfg: mode <single|split>[ (trial)]` line stays as it is.
- Web: in-use warnings in the review use `status.zigbee_channel` for Zigbee (as the Overview's `zigbeeRuns`); for
  USB/IP and the RCP proxy the review warns whenever the last network loses the role ("if you use ...").
- Web: removing the second network leaves one network that carries every role, and the review shows it.
- Web: an `interfaces[]` entry without `roles` (an older board answering a cached page) is read by its name:
  `eth` all roles, `mgmt` and `thread_bb` today's split roles.

## Review focus

Inputs the spec implies but no task's tests would otherwise exercise. Each has a test in its owning task.

1. **Downgrade.** Stored text written by this build for today's two configs must be byte-for-byte what today's writer
   writes, so released firmware reads it. Owner: Task 1 (stored text compared with literals taken from today's
   `netcfg_to_json` output before the change).
2. **Bodies as scripts send them:** `vlans` as an object, an empty array, three entries, an entry that is not an
   object; `roles` missing, not an array, with a number, a repeated or unknown role, `"Admin"`; `vlan` as `"20"`;
   both `mode` and `vlans`. Each answers with the field of the Global constraints. Owner: Task 1.
3. **The backbone VLAN first in the list.** Names, `netcfg_other_netif`/`netcfg_admin_netif`, stored text and the
   USB/IP name must not depend on the order. Owner: Task 1 (pure) and Task 3 (accessor decision function).
4. **Old-shape errors keep today's `detail`:** split with equal IDs (`vlan`), two static addresses in one subnet
   (`ipv4.addr`), a missing `thread_bb` (`thread_bb`). Owner: Task 1.
5. **A page host that is not an address** (`otbr.local`, `[fe80::1%25en1]:80`, `192.168.1.7:8080`) when the web UI
   picks the address for Home Assistant or ZHA. Owner: Task 4.

## BDD additions

Spec section 10 is the contract (its stage 1 blocks: `netcfg_validate`, `netcfg_from_json`, `netcfg_to_json`,
stored text, `netcfg_vlan_name`, `netcfg_other_netif`/`netcfg_admin_netif`, the policy functions, the isolation
functions, the HTTP and Zigbee blocks, `PUT`/`GET`/confirm). The blocks below are what this plan adds or names more
exactly; tests come from them, one test per effect.

```
netcfg_from_json (old shape)
    split with equal VLAN IDs
        - ESP_ERR_INVALID_ARG, bad field "vlan"
    split with two static addresses in one subnet
        - ESP_ERR_INVALID_ARG, bad field "ipv4.addr"
    split without thread_bb
        - ESP_ERR_INVALID_ARG, bad field "thread_bb"
    neither "mode" nor "vlans"
        - ESP_ERR_INVALID_ARG, bad field "vlans"
netcfg_from_json (new shape)
    "vlans" an object, empty, or three entries
        - ESP_ERR_INVALID_ARG, bad field "vlans"
    an entry that is not an object
        - bad field "vlans[i]"
    "vlan" a string, "roles" missing or not an array, a role not a string or not one of the six (case matters)
        - bad field "vlans[i].vlan" / "vlans[i].roles"
    an unknown key in an entry ("ipv6" included)
        - bad field "vlans[i]"
    trel absent
        - the base's trel (true without a base), as today

netcfg_to_stored_json
    one VLAN, untagged DHCP, trel true
        - equals today's writer's text for single mode, byte for byte
    two VLANs with the split roles, static and tagged, in list order mgmt first and backbone first
        - equals today's writer's text for split mode (mgmt section first), byte for byte
    two VLANs in issue 83's roles
        - the new shape; netcfg_from_json of it equals the config

netcfg_equal
    the same two VLANs in the other order
        - true
    one role different
        - false

netcfg_vlan_name
    two VLANs, backbone first in the list
        - "thread_bb" for index 0, "mgmt" for index 1

netcfg_role_iface_name (USB/IP interface)
    one VLAN
        - "single"
    two VLANs, usb-ip on the other VLAN only / the backbone only / both / none
        - "mgmt" / "thread_bb" / "both" / "none", in either list order

netcfg_pick_vlans (the accessor decision behind netcfg_other_netif and netcfg_admin_netif)
    one VLAN
        - other -1, admin 0, backbone 0
    two VLANs, backbone first, admin on the backbone only
        - other 1, admin 0, backbone 0
    two VLANs, both with admin, either order
        - admin is the one without thread-backbone

netcfg_policy_allows
    VLAN with zigbee only
        - allows ZIGBEE; refuses DEVICE_API

netnames (http advert)
    advert allowed false, http_advert setting on
        - no _http._tcp service; http_advert_available false
    advert allowed true
        - as single mode today
    never set
        - http_advert_available true, as today before the mode is known

web lib/network_roles.ts
    rolesOf
        interface with roles
            - its roles
        interface without roles named eth / mgmt / thread_bb
            - all six / the split mgmt roles / the split thread_bb roles
    vlanLabel
        0 / 20
            - "Untagged" / "VLAN 20"
    pageVlan
        page host an IPv4 or IPv6 literal of an interface (with or without port, brackets, zone)
            - that interface
        page host a name, one interface with admin
            - that interface
        page host a name, two with admin, or an unknown address
            - null
    addressForRole
        the page's VLAN has the role
            - the page host as given
        another VLAN has the role and an IPv4 address
            - that address, with the page host's port
        no VLAN has the role, or none with an IPv4 address
            - null

web pages/ethernet/logic.ts
    draftFromConfig
        new shape with two VLANs
            - two VLAN drafts with their roles, in list order
        null or a config without vlans
            - one untagged DHCP VLAN with all roles
    validate
        no VLAN with admin
            - global "No network carries Admin."
        a VLAN without roles
            - that VLAN's error "This network carries nothing. Give it a role or remove it."
        two untagged, or equal IDs
            - the second VLAN's tagging error, as today's editor words it
    addNetwork
        one network
            - a second, tagged, DHCP, no roles; the first keeps its roles
    removeNetwork
        two networks
            - one network that carries every role
    setBackbone / toggleRole
        the radio moved to the other network
            - exactly one network has thread-backbone
    changes
        roles moved
            - one row per role whose networks changed: "<role>", from and to as network labels or "off"
        a VLAN added
            - row "Networks" and the new VLAN's address row
    requestBody
        any valid draft
            - the new shape, roles in matrix order, trel kept
    reachText
        after apply
            - names an address of a network with Admin
    reviewWarnings
        thread-backbone on another network than now
            - the backbone warning of the mockup
        the last network with zigbee loses it while status.zigbee_channel is set
            - a Zigbee warning; apply stays enabled
        the last network with usb-ip or rcp-proxy loses it
            - an "if you use ..." warning
```

## Tasks

Before Task 1: the branch is `feat/esp32-p4-otbr-issue-83-625f07` in this worktree, at `origin/master` 5a68d2a5.
Commit the spec, the mockup and this plan there (`docs: VLAN roles, design and stage 1 plan`).

### Task 1: The config model (`netcfg`, pure)

**Files:**
- Modify: `p4/components/netcfg/include/netcfg_config.h`, `p4/components/netcfg/config.c`,
  `p4/components/netcfg/trial.c`, `p4/components/netcfg/include/netcfg_vlan.h` (`NETCFG_MAX_IFACES` defined from
  `NETCFG_VLANS_MAX`)
- Modify: `p4/components/netcfg/test_host/main/test_config.c`, `test_trial.c` (their config helpers)
- Modify (mechanical, to keep `make build` green): `p4/components/netcfg/ifaces.c`, `netcfg.c` (every read of
  `mode`, `single`, `mgmt`, `thread_bb` of a `netcfg_config_t`)
- Modify: `tools/tests/test_mdns_config.py`

**Interfaces:**
- Consumes: nothing.
- Produces (in `netcfg_config.h`, host-safe):
  - `NETCFG_VLANS_MAX` 2.
  - `typedef uint8_t netcfg_roles_t;` bits `NETCFG_ROLE_ADMIN`, `NETCFG_ROLE_THREAD_MGMT`,
    `NETCFG_ROLE_THREAD_BACKBONE`, `NETCFG_ROLE_RCP_PROXY`, `NETCFG_ROLE_USB_IP`, `NETCFG_ROLE_ZIGBEE`, and
    `NETCFG_ROLES_ALL`.
  - `netcfg_vlan_cfg_t`: `uint16_t vlan; bool dhcp; esp_ip4_addr_t addr, mask, gw, dns; netcfg_roles_t roles;`
    (replaces `netcfg_iface_cfg_t`).
  - `netcfg_config_t`: `netcfg_vlan_cfg_t vlans[NETCFG_VLANS_MAX]; size_t count; bool trel;` (the `mode` field and
    the three sections go; `netcfg_mode_t` stays in this task only for `netcfg_running_mode` and `netnames`, Task 3
    removes it).
  - Unchanged signatures: `netcfg_defaults`, `netcfg_validate`, `netcfg_equal`, `netcfg_diff_only_trel`,
    `netcfg_from_json`, `netcfg_from_json_over`, `netcfg_to_json` (new shape).
  - New: `char *netcfg_to_stored_json(const netcfg_config_t *cfg);`
    `int netcfg_backbone_index(const netcfg_config_t *cfg);`
    `const char *netcfg_vlan_name(const netcfg_config_t *cfg, size_t index);`
    `const char *netcfg_role_iface_name(const netcfg_config_t *cfg, netcfg_roles_t role);`
    `const char *netcfg_role_name(netcfg_roles_t one_role);` (the wire name).

- [ ] **Step 1:** before changing anything, capture today's stored texts: write a throwaway host test that prints
  `netcfg_to_json` of (a) the defaults, (b) a split config with VLAN 20 static `10.0.20.5/24` gw `10.0.20.1` dns
  `10.0.20.1` and VLAN 49 DHCP, trel false. Run `make test-host`, copy the two strings into `test_config.c` as
  constants, delete the throwaway test.
- [ ] **Step 2:** write the host tests: spec section 10 blocks `netcfg_validate` (stage 1 lines), `netcfg_from_json`
  (stage 1 lines), `netcfg_to_json`, stored text, `netcfg_vlan_name`; this plan's blocks `netcfg_from_json (old
  shape)`, `netcfg_from_json (new shape)`, `netcfg_to_stored_json`, `netcfg_equal`, `netcfg_vlan_name`,
  `netcfg_role_iface_name`; Review focus 1 to 4. Adapt the helpers of `test_config.c` and `test_trial.c` to build
  configs with `vlans`.
- [ ] **Step 3:** run `make test-host`; expected: the new tests fail (build errors for the new names).
- [ ] **Step 4:** implement the types and `config.c`: parse the new shape and the old shape (the old one through the
  mapping of the Global constraints, its rule errors renamed by removing the `vlans[<i>].` prefix); writer of the new
  shape; `netcfg_to_stored_json` (today's writer kept as the old-shape branch); the name and role functions.
- [ ] **Step 5:** `trial.c` writes `netcfg_to_stored_json` at its three writes (apply, confirm, set_trel).
- [ ] **Step 6:** adapt `ifaces.c` and `netcfg.c` mechanically: build one netif per VLAN, named by
  `netcfg_vlan_name`, key and route priority by name (`eth` and `thread_bb`: `ETH_DEF`/`ETH_BB` at 50, `mgmt`:
  `ETH_MGMT` at 40, as today); "split" there means `count == 2`; `netcfg_running_mode()` returns the mode derived
  from the count. Side, policy and accessors stay as they are (Task 2 and 3 change them).
- [ ] **Step 7:** `tools/tests/test_mdns_config.py`: a test that `CONFIG_MDNS_MAX_INTERFACES` in
  `p4/sdkconfig.defaults` equals `NETCFG_VLANS_MAX` read from `netcfg_config.h`.
- [ ] **Step 8:** run `make test-host`, `make test-tools`, `make build`, `make build-test`; expected: pass and
  success.
- [ ] **Step 9:** run `make lint`; commit (`feat(netcfg): VLAN list with roles, old shape accepted`).

### Task 2: Policy and isolation by role (`netcfg`)

**Files:**
- Modify: `p4/components/netcfg/include/netcfg_policy.h`, `policy.c`, `include/netcfg_isolation.h`, `isolation.c`,
  `include/netcfg_mdns.h`, `mdns_rules.c`
- Modify: `p4/components/netcfg/netcfg_glue.h`, `ifaces.c`, `netcfg.c`, `ip6_hooks.c`
- Modify: `p4/components/zigbee/ws.c` (asks `NETCFG_SVC_ZIGBEE`)
- Modify: `p4/components/netcfg/test_host/main/test_policy.c`, `test_isolation.c`, `test_mdns.c`

**Interfaces:**
- Consumes: Task 1's `netcfg_roles_t`, `netcfg_backbone_index`, `netcfg_vlan_name`.
- Produces:
  - `netcfg_service_t` gains `NETCFG_SVC_ZIGBEE` (last). `netcfg_side_t` goes away.
  - `bool netcfg_policy_allows(netcfg_roles_t vlan_roles, netcfg_service_t svc);`
  - `bool netcfg_policy_conn_allowed(bool one_vlan, bool found, netcfg_roles_t vlan_roles, bool on_mesh,
    netcfg_service_t svc);`
  - `bool netcfg_confirm_allowed(netcfg_roles_t vlan_roles);`
  - `bool netcfg_mdns_allowed(netcfg_roles_t vlan_roles);` (true when the roles include `thread-backbone`; the only
    VLAN of a one-VLAN config has it, so stage 1 keeps today's placement)
  - Isolation: same functions and logic; parameters `input_is_mgmt`, `route_is_mgmt`, `src_is_mgmt`,
    `original_is_mgmt` become `..._off_backbone`; enum values named `MGMT` become `OTHER`
    (`NETCFG_DEST_OF_OTHER_ONLY`, `NETCFG_ROUTE_OTHER`); `netcfg_ip6_hooks_configure(esp_netif_t *other,
    esp_netif_t *backbone)`.
  - Glue: `netcfg_ifaces_socket_roles(int fd, netcfg_roles_t *roles, bool *on_mesh)`,
    `netcfg_ifaces_peer_roles(const struct sockaddr *peer, netcfg_roles_t *roles, bool *on_mesh)`,
    `netcfg_ifaces_request_roles(httpd_req_t *req, netcfg_roles_t *roles)` (replace the `_side` functions; a mesh
    address gives the backbone VLAN's roles), `size_t netcfg_ifaces_vlan_count(void)` (replaces
    `netcfg_ifaces_mode`).

- [ ] **Step 1:** write the host tests: spec section 10 blocks `netcfg_policy_allows`, `netcfg_policy_conn_allowed`,
  `netcfg_confirm_allowed`, the isolation block; this plan's `netcfg_policy_allows` line; `netcfg_mdns_allowed` for
  one VLAN, the backbone VLAN and the other VLAN. The existing table tests become "the roles of today's mgmt and
  thread_bb give today's answers for every service" (one test per service and side, values copied from today's
  `assert_row` calls). `net show` needs no change: it prints the state JSON, which carries the new shape and the
  roles after Task 3.
- [ ] **Step 2:** run `make test-host`; expected: build errors for the new signatures.
- [ ] **Step 3:** implement the pure functions (spec section 4, "Policy by role").
- [ ] **Step 4:** run `make test-host`; expected: pass.
- [ ] **Step 5:** runtime: `ifaces.c` stores roles per interface instead of a side; the three lookups return roles;
  mDNS registration asks `netcfg_mdns_allowed`; `netcfg.c` `netcfg_request_allowed` (one VLAN: allowed without a
  lookup, as single mode today), `conn_verdict`, `lookup_allowed`, `netcfg_confirm` ask the role functions;
  `ip6_hooks.c` keeps its two netifs as `other` and `backbone`; `ws.c` asks `NETCFG_SVC_ZIGBEE`. The 403 body, the
  log lines and `Connection: close` stay.
- [ ] **Step 6:** run `make build`, `make build-test`, `make test`; expected: success and pass (the vendored host
  stub in `esp_ot_br_server/tests/host_platform.h` keeps its four services; adding one at the end changes nothing
  there).
- [ ] **Step 7:** run `make lint`; commit (`feat(netcfg): policy and isolation by role`).

### Task 3: Accessors, names and the components that read them

**Files:**
- Modify: `p4/components/netcfg/include/netcfg.h`, `ifaces.c`, `netcfg.c`, `include/netcfg_config.h` (remove
  `netcfg_mode_t`), `config.c` (`netcfg_pick_vlans`)
- Modify: `p4/main/app_main.c`, `p4/components/routing/task.c`, `p4/components/timesync/dhcp_wrap.c`,
  `timesync/timesync.c`, `p4/components/device_api/device_api.c`, `p4/components/usbip/usbip.c`,
  `p4/components/netnames/netnames.c`, `netnames/include/netnames.h`
- Modify: `p4/components/netcfg/test_host/main/test_config.c`, `p4/components/netnames/test_host/main/` (the mode
  tests)

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces:
  - `void netcfg_pick_vlans(const netcfg_config_t *cfg, int *backbone, int *other, int *admin);` (pure; indexes,
    −1 for none).
  - Runtime: `size_t netcfg_vlan_count(void);` `esp_netif_t *netcfg_backbone_netif(void);` (unchanged)
    `esp_netif_t *netcfg_other_netif(void);` (NULL with one VLAN) `esp_netif_t *netcfg_admin_netif(void);`
    `netcfg_roles_t netcfg_backbone_roles(void);` `netcfg_mgmt_netif` and `netcfg_running_mode` go away.
  - `void netnames_set_http_advert_allowed(bool allowed);` replaces `netnames_set_mode`.
  - `GET /device/network`: `mode` derived from the count; `active`/`trial` through `netcfg_to_json`; each
    `interfaces[]` entry gains `roles` (array of wire names, matrix order).

- [ ] **Step 1:** write the host tests: this plan's `netcfg_pick_vlans` block and Review focus 3 for it; spec
  section 10's `netcfg_other_netif, netcfg_admin_netif` block through `netcfg_pick_vlans`; this plan's `netnames
  (http advert)` block in netnames' host tests (replacing its mode tests).
- [ ] **Step 2:** run `make test-host`; expected: build errors.
- [ ] **Step 3:** implement `netcfg_pick_vlans`, the runtime accessors on top of it, `netcfg_vlan_count`, the state
  JSON changes, and the per-VLAN start log line (Global constraints). Remove `netcfg_mode_t`,
  `netcfg_mgmt_netif`, `netcfg_running_mode`.
- [ ] **Step 4:** move the callers (spec section 6.4):
  - `app_main.c`: `netnames_set_http_advert_allowed(netcfg_backbone_roles() & NETCFG_ROLE_ADMIN)`.
  - `routing/task.c`: the management prefixes come from `netcfg_other_netif()` when it is not NULL.
  - `timesync`: candidates are `netcfg_other_netif()` (skipped when NULL) and `netcfg_backbone_netif()`;
    `timesync_iface_of` gives SINGLE for one VLAN, MGMT for the other netif, THREAD_BB for the backbone (names
    unchanged).
  - `device_api.c`: `mgmt_netif()` uses `netcfg_admin_netif()`; the names reply's `split` is
    `netcfg_vlan_count() > 1`.
  - `usbip.c`: `iface` is `netcfg_role_iface_name(&running, NETCFG_ROLE_USB_IP)` of `netcfg_get_running`.
  - `netnames.c`: `_http._tcp` and `http_advert_available` follow the allowed flag (this plan's block).
- [ ] **Step 5:** run `make test-host`, `make build`, `make build-test`, `make test`; expected: pass and success.
  Grep `p4/` for `netcfg_mgmt_netif`, `netcfg_running_mode`, `NETCFG_MODE_`, `NETCFG_SIDE_`; expected: no hits
  outside `docs/` and the specs.
- [ ] **Step 6:** run `make lint`; commit (`feat(netcfg): role-based accessors; routing, timesync, usbip, names`).

### Task 4: Web UI: API shape, role helper and the pages outside Ethernet

**Files:**
- Modify: `p4/web/src/api/types.ts` (`DeviceNetwork.active`/`trial` as `NetworkConfig | null`, new
  `NetworkConfig`, `VlanConfig`, `Role`; `NetworkInterface.roles?: Role[]`; `DeviceUsbip.interface` values)
- Create: `p4/web/src/lib/network_roles.ts`; modify `p4/web/src/lib/words.ts` (role words)
- Modify: `p4/web/src/pages/network/logic.ts` (`haFacts`), `p4/web/src/pages/overview/logic.ts` (`haView`,
  `zigbeePanel`), `p4/web/src/pages/overview/overview_page.tsx`, `p4/web/src/pages/zigbee/logic.ts` (`zhaPath`),
  `zigbee_page.tsx`, `p4/web/src/pages/usbip/logic.ts` (`interfaceName`), `p4/web/src/pages/ethernet/time_logic.ts`,
  `names_section.tsx`, `p4/web/src/shell/nav.ts` (search words `vlan`, `roles`)
- Test: `p4/web/tests/lib/network_roles.test.ts` (new) and the mirrors of every modified logic file; their
  fixtures (`tests/pages/network/fixtures.ts`, `tests/pages/overview/fixtures.ts`, `tests/pages/usbip/fixtures.ts`)
  move to the new shape and gain an issue 83 network

**Interfaces:**
- Consumes: the API of Task 3.
- Produces:
  - `lib/words.ts`: `ROLE_WORDS: Record<Role, { name: string; hint: string }>` with the mockup's texts (Admin "web
    UI, device API"; Thread management "REST API, border agent"; Thread backbone "routing, TREL, discovery"; RCP
    proxy; USB/IP; Zigbee "ZHA connection").
  - `lib/network_roles.ts`: `ROLES: readonly Role[]` (matrix order); `rolesOf(i: NetworkInterface): Role[]`;
    `vlanLabel(vlan: number): string`; `withRole(net: DeviceNetwork | null, role: Role): NetworkInterface[]`;
    `pageVlan(net: DeviceNetwork | null, pageHost: string): NetworkInterface | null`;
    `addressForRole(net: DeviceNetwork | null, role: Role, pageHost: string): string | null`.

- [ ] **Step 1:** write the Vitest tests: this plan's `web lib/network_roles.ts` block (Review focus 5 included);
  `haFacts`/`haView` for one VLAN (as today), today's split roles (as today) and issue 83's roles (the facts name
  the VLAN with thread-mgmt, its tag and its IPv4 source); the ZHA address for the three configs and for no VLAN
  with zigbee (no address, the note "No network carries Zigbee. Give one the Zigbee role on the Ethernet page.");
  `interfaceName` for `single`, `mgmt`, `thread_bb`, `both`, `none`; the time source line labels a VLAN by
  `vlanLabel` of the interface the `dhcp_iface` names, falling back to today's words; the names section text for two
  networks without the advert.
- [ ] **Step 2:** run `make web-test`; expected: the new tests fail.
- [ ] **Step 3:** implement. `zigbeePanel` and the Zigbee page take the address from `addressForRole(...,
  'zigbee', location.host)`; the Overview passes the network it already loads; the Zigbee page reads the `network`
  signal of `state/board.ts`. The words for `both`/`none` are "both networks" / "no network (none carries USB/IP)".
- [ ] **Step 4:** run `make web-test`, `make web-lint`, `make web-build`, `make web-size`; expected: pass (the role
  helper is in the entry chunk; the Zigbee lazy chunk stays one script).
- [ ] **Step 5:** commit (`feat(web): network roles in the API types and the pages that read them`).

### Task 5: Web UI: Ethernet page logic

**Files:**
- Modify: `p4/web/src/pages/ethernet/logic.ts`
- Test: `p4/web/tests/pages/ethernet/logic.test.ts`, `fixtures.ts` (new shape: `NETWORK` one VLAN,
  `SPLIT_ROLES_CFG`, `ISSUE83_CFG`, a trial fixture; `draft(...)` builds the new draft)

**Interfaces:**
- Consumes: Task 4's `Role`, `ROLES`, `vlanLabel`, `ROLE_WORDS`.
- Produces (in `logic.ts`; the IPv4 helpers `ipv4Valid`, `maskValid`, `prefixToMask`, `maskToPrefix`, `parseCidr`,
  `trelView`, `trelPeerView` stay):
  - `type VlanDraft = { key: number; tagged: boolean; vlan: string; dhcp: boolean; cidr: string; gw: string; dns:
    string; roles: readonly Role[] }`; `type Draft = { vlans: VlanDraft[]; trel: boolean }`.
  - `type Validation = { vlans: string[][]; global: string[]; count: number }`.
  - `draftFromConfig(cfg: NetworkConfig | null | undefined): Draft`, `validate(d: Draft): Validation`,
    `changes(cur: Draft, d: Draft): ChangeRow[]`, `trelOnly(cur: Draft, d: Draft): boolean`,
    `requestBody(d: Draft): NetworkConfig`, `reachText(d: Draft): string`, `taggedVlans(d: Draft): string[]`,
    `addNetwork(d: Draft): Draft`, `removeNetwork(d: Draft, key: number): Draft`,
    `toggleRole(d: Draft, key: number, role: Role): Draft`, `setBackbone(d: Draft, key: number): Draft`,
    `reviewWarnings(cur: Draft, d: Draft, zigbeeRuns: boolean): string[]`.
  - Gone: `IfaceId`, `Mode`, `IDS`, `IFACE_NAMES`, `API_NAMES`, `SETUP_NAMES`, `networkConfig`, `ifaceIds`.

- [ ] **Step 1:** write the Vitest tests of this plan's `web pages/ethernet/logic.ts` block; the per-VLAN IPv4 and
  tagging messages keep today's texts (copy them from today's tests).
- [ ] **Step 2:** run `make web-test`; expected: the new tests fail.
- [ ] **Step 3:** implement. `validate` mirrors the firmware rules of the Global constraints (the API's meaning in
  plain words, spec section 7).
- [ ] **Step 4:** run `make web-test`; expected: `logic.test.ts` passes (the page and state tests may fail until Task
  6; `make web-lint` may report the page's old imports).
- [ ] **Step 5:** commit (`feat(web): Ethernet page logic for networks and roles`).

### Task 6: Web UI: the Ethernet page

**Files:**
- Modify: `p4/web/src/pages/ethernet/network_state.ts`, `ethernet_page.tsx`, `review_card.tsx`,
  `ethernet_page.module.css`
- Delete: `p4/web/src/pages/ethernet/setup_section.tsx`, `interface_card.tsx`
- Create: `p4/web/src/pages/ethernet/network_cards.tsx`, `network_editor.tsx`, `role_matrix.tsx` (and their CSS
  Modules)
- Test: `p4/web/tests/pages/ethernet/network_state.test.ts`, `ethernet_page.test.tsx`, `harness.tsx`
- Create: `p4/web/e2e/ethernet.spec.ts`; modify `p4/web/e2e/rescue.spec.ts` (region name), `e2e/docs_shots.spec.ts`
  (`SPLIT`, `splitOnTrial`, `editSplit` replaced by an issue 83 setup), `tools/docs_preview/recording.json`
  (`/device/network` in the new shape with `roles`)

**Interfaces:**
- Consumes: Task 5's logic; Task 4's helpers and words.
- Produces: `network_state.ts` exports `resetEthernet`, `fillDraftOnce`, `edit`, `addNetwork`, `removeNetwork(key)`,
  `toggleEditing(key)`, `toggleRole(key, role)`, `setBackbone(key)`, `discard`, `openReview`, `backToEditing`,
  `setAck`, `apply`, `setTrel` (`pickMode` goes; `eth.editing` is keyed by `VlanDraft.key`). The section is titled
  "Networks" (was "Setup and interfaces").

- [ ] **Step 1:** write the Vitest tests: spec section 7 as page behaviour (one network: one card "Carries
  everything", no matrix, "Add network"; two networks: two cards, Remove on the second, "Add network" disabled with
  the reason; the matrix with Thread backbone as radios and the other five as checkboxes; a broken rule shown in
  words and apply disabled; the review rows and warnings; apply sends `requestBody`; a TREL-only change skips the
  trial as today), and the state functions' effects on the draft and on `editing`.
- [ ] **Step 2:** run `make web-test`; expected: the new tests fail.
- [ ] **Step 3:** implement the cards, the editor (tagging and IPv4 as today's editor; a new network starts tagged
  with no roles), the matrix (raw `<input type="radio">` and `<input type="checkbox">` as the review's tick is
  today, labelled by `ROLE_WORDS`), the review (today's table, tagged-VLAN tick and trial text, plus the warnings).
  Layout after the mockup, built from `ui/` primitives and tokens.
- [ ] **Step 4:** run `make web-test`, `make web-lint`, `make web-build`, `make web-size`; expected: pass.
- [ ] **Step 5:** write `e2e/ethernet.spec.ts` against the preview with `page.route` stubs: add a network, give it
  Thread backbone, untick a role, see a rule error and apply disabled, fix it, open the review, apply and check the
  PUT body; update the region name in `rescue.spec.ts`; move `recording.json` and `docs_shots.spec.ts` to the new
  shape (same image file names).
- [ ] **Step 6:** run `make web-e2e`; expected: pass.
- [ ] **Step 7:** commit (`feat(web): Ethernet page with network cards and the role matrix`).

### Task 7: On-board tests (written, not run)

**Files:**
- Modify: `p4/pytest/test_vlan.py`, `test_multicast_ra.py`, `test_trel.py`, `test_logging.py`, `test_names.py`,
  `test_routing.py` (only where they read `active`/`trial` sections or `active["mode"]`)

**Interfaces:**
- Consumes: the API of Tasks 1 to 3 and the rig of `test_vlan.py` (`VLAN_MGMT`, `VLAN_THREAD`, `HOST_IF_*`, the
  macvlan networks).
- Produces: the stage 1 on-board checks.

- [ ] **Step 1:** in `test_vlan.py`, keep every existing test and its old-shape `PUT` (they are the compatibility
  checks); change only the reads of `active["mode"]`, `trial["mode"]` and `active["single"]` to the new shape
  (`state["mode"]` stays). Same for the other five files.
- [ ] **Step 2:** add `TestRolesIssue83` with a fixture that puts VLAN A (`VLAN_MGMT`: `admin`, `thread-mgmt`) and
  VLAN B (`VLAN_THREAD`: `thread-backbone`) in the new shape into a trial, confirms from A and restores the saved
  config afterwards. One test per effect of spec section 10's "HTTP on a board with VLAN A ... and VLAN B" block
  (a REST write is a `PUT /node/dataset/pending` with an invalid body: anything but 403 counts as allowed), plus:
  `GET /device/network` lists both interfaces with their roles and `mode` "split"; confirm from B answers 403
  `wrong_interface` (during a trial); the boot log has `mDNS active on thread_bb` only; `GET /device/names` has
  `http_advert_available` false. The Zigbee WebSocket tests are skipped unless a radio runs in `ziggurat` mode.
- [ ] **Step 3:** add to `TestConfirmOrRevert`: a new-shape body that breaks a rule answers 400 with `detail`
  `vlans[1].roles` and stores nothing.
- [ ] **Step 4:** run `uvx ruff check p4/pytest` and `make lint`; then
  `pytest --collect-only -m vlan_switch p4/pytest/test_vlan.py`; expected: the tests are listed, none run.
- [ ] **Step 5:** commit (`test(netcfg): on-board checks for VLAN roles`).

### Task 8: Docs

**Files:**
- Modify: `docs/networking.md` (the split section becomes "Networks and roles": one network, today's split as a
  two-network config, issue 83's setup; the role table in plain words), `docs/api.md` (`/device/network`: the new
  shape, roles, rules, the new error fields, `interfaces[].roles`, `mode` derived, the old shape still accepted;
  USB/IP `interface` values; `http_advert_available`), `docs/home-assistant.md` (set Home Assistant up on a network
  with Thread management), `docs/usbip.md`, `docs/troubleshooting.md` (a 403 on a network: its roles),
  `docs/web-ui.md`, `docs/glossary.md` (role), `docs/development.md` (stage 1 on-board check list),
  `CHANGELOG.md` (unreleased: the feature and the breaking `active`/`trial` change)
- Modify: `tools/docs_diagrams.py` (`split-mode.svg` labels say which roles each network carries) and regenerate
- Modify: `docs/superpowers/specs/2026-10-30-esp32-p4-otbr-design.md` section 5.13 (one paragraph pointing to the
  roles design)
- Regenerate: the Ethernet screenshots (`make docs-screenshots IMAGE=ethernet*.png` and `home/ethernet.webp`)

**Interfaces:**
- Consumes: Tasks 1 to 6.
- Produces: docs only.

- [ ] **Step 1:** write the guide and reference changes above; guides without source paths or test names.
- [ ] **Step 2:** regenerate the diagram and the screenshots.
- [ ] **Step 3:** run `make lint`, `make docs` and `make test-tools`; expected: pass, no new warnings.
- [ ] **Step 4:** commit (`docs: networks and roles`).

## After the tasks

1. Whole-branch review, then fixes.
2. The hardware pass, only with the user's go-ahead, on one board leased through the clerk (p4-otbr-a has the VLAN
   rig): re-read `app.version`, OTA the test build, then
   `make test-target TEST=p4/pytest/test_vlan.py` with `-m vlan_switch` (the old-shape classes and
   `TestRolesIssue83`), `test_names.py`, `test_usbip.py`, `test_trel.py`, `test_routing.py`, and the browser checks
   of the Ethernet page (matrix, review, trial, Keep). Restore the board's network config afterwards.
3. Downgrade check on the same board: with today's split config stored by the test build, OTA v0.8.0 and see the
   split config still in use.
4. Not covered by the rig, to say in the PR: a Zigbee WebSocket on a VLAN without `zigbee` unless a radio runs in
   `ziggurat` mode during the pass; a real Home Assistant on the `thread-mgmt` VLAN.
