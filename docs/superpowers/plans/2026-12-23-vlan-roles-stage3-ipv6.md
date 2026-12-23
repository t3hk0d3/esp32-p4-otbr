# VLAN roles, stage 3 (IPv6 per network): implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** every network (VLAN) gets an IPv6 mode, `slaac` (today's addresses plus a DNS server from router
advertisements as a fallback), `static` (one configured address) or `off` (no IPv6 at all), set in the config, the
API and the Ethernet page.

**Architecture:** `netcfg`'s pure part gets the `ipv6` key (types, a strict address parser and writer, rules, JSON,
stored text) and two small decision tables (what a mode means for an interface, where a DNS server write goes), all
host-tested. Its runtime part applies the table when an interface is made and on every link-up, drops IPv6 on an `off`
network in the existing input hook, and registers lwIP's one DNS callback. The web UI gets the mode in the network
editor, the cards and the review. Roles, mDNS and IPv4 do not change.

**Tech stack:** ESP-IDF v6.1 (lwIP's RDNSS handling and DNS callback), C, cJSON, Unity host tests on the `linux`
target; Preact + TypeScript, Vitest, Playwright; pytest-embedded with the Docker VLAN rig for the on-board suite.

**Spec:** `docs/superpowers/specs/2026-12-18-vlan-roles-design.md` (approved 2026-12-21): section 6.5, the `ipv6`
parts of sections 4, 5 and 7, the stage 3 lines of section 10, and the spikes in section 9. Read it with this plan.
The format follows `docs/superpowers/plans/2026-12-21-vlan-roles-stage1.md`.

**Styleguide:** `STYLEGUIDE.md`. In short:
- C: astyle through `make lint`, `snake_case`, prefix `netcfg_`, `esp_err_t` with `ESP_RETURN_ON_ERROR`, one `TAG`
  per file; host tests in `p4/components/netcfg/test_host/`, named in netcfg's local form
  `TEST_CASE("On <situation>: <outcome>", "[netcfg]")`; test-only code under `#ifdef OTBR_TEST_BUILD`.
- Code on the lwIP thread (the DNS callback, the hooks) takes no lock and calls nothing that waits.
- Web: `snake_case` files, decisions in `logic.ts` / `lib/`, components only render; words from `lib/words.ts`; CSS
  Modules with tokens only; Vitest files mirror `src/` under `p4/web/tests/`, nesting
  `describe(module) > describe(function) > describe(scenario) > it(effect)`; e2e in `p4/web/e2e/`; Biome.
- Target tests in `p4/pytest/test_<feature>.py`; tool tests in `tools/tests/`, a class per scenario.
- Docs: guide or reference, as the styleguide's "Commands and docs" says.
- Commands run as `<command> 2>&1 | tee <scratchpad>/<name>.log`.

## Global constraints

- Branch: `feat/vlan-roles-stage3-ipv6-b4ad39`, cut from the stage 1 branch (PR #91, not merged). Stage 3's PR is
  stacked on it. Stage 2 (mDNS per VLAN) runs in another session and also edits `ifaces.c`; whichever lands second
  rebases.
- Modes on the wire, exactly: `slaac`, `static`, `off`. Shape:
  `"ipv6": { "mode": "slaac" | "off" } | { "mode": "static", "addr": "<IPv6 address>" }`, optional per VLAN; without
  it the VLAN is `slaac`.
- Rules (spec section 4): a `static` address is a global or unique-local unicast address; the VLAN with
  `thread-backbone` is `slaac` (so a one-VLAN config is always `slaac`).
- New `bad_field` names: `vlans[<i>].ipv6`, `vlans[<i>].ipv6.mode`, `vlans[<i>].ipv6.addr`.
- Build options added to `p4/sdkconfig.defaults`: `CONFIG_LWIP_IPV6_RDNSS_MAX_DNS_SERVERS=2`,
  `CONFIG_LWIP_DNS_SETSERVER_WITH_NETIF=y`. Nothing else in the lwIP block changes: no DHCPv6, PPP stays on
  (`struct netif` keeps its layout; neither new option touches it).
- DNS slots: 3 (`CONFIG_LWIP_DNS_MAX_SERVERS`, its default). The advertised server goes into the last slot (2).
- No behaviour change for a board that keeps its stored config, with the one addition the spec names: a
  router-advertised DNS server as a fallback after the IPv4 ones.
- Stored text: today's shape (which released firmware reads) only when it can express the config: one VLAN, or two
  with exactly today's split roles, and every `ipv6` at `slaac`. Otherwise the new shape.
- A change of `ipv6` goes through the trial like any interface change.
- No flashing and no board, serial port or `clerk` lease inside the tasks: another session holds the board. Task 7's
  on-board tests are written and collected, not run; they run in one batched hardware pass after review and fixes.
- Thread tests on the rig form on channel 26; never 11, 15 or 25. Test router advertisements go to the board's
  link-local address, never to all nodes, and are sent several times (spec section 9, rig note).
- Commit trailers follow the session's attribution rule; the plan names only the subject lines.

Facts found while reading the code, which the tasks rest on (ESP-IDF v6.1 sources):

- esp_netif clears every IPv6 address of an interface on link-down. `ifaces.c` already makes the link-local address
  on every `ETHERNET_EVENT_CONNECTED`; a static address has to be added there too, each time.
- lwIP treats the /64 of an address without a lifetime (a static one) as on-link (`ip6_route`). The spec says a
  static address reaches its own prefix directly only when a router advertises the prefix. On this lwIP it reaches
  its /64 directly in any case.
- lwIP's DHCPv4 client never writes the last DNS slot (it skips the fallback index), and esp_netif keeps that slot
  when a DHCP client starts or stops. The spec's limit "a lease with three servers takes the last slot too" does not
  occur; the pure function still handles an IPv4 server in the last slot, as the spec's contract says.
- lwIP sends no router solicitation from an interface without a link-local address, and joins no IPv6 group there.
- `GET /device/network` does not show the board's DNS servers today, and nothing in a build looks a name up on
  request.

Calls this plan makes where the spec leaves room:

1. **How a mode is applied** (spec section 11): `static` and `off` interfaces are made without esp_netif's
   autoconfig flag. `static`: link-local, then the configured address through `esp_netif_add_ip6_address`, on every
   link-up. `off`: no link-local address, every received IPv6 packet dropped in the existing input hook, and the
   interface's lwIP IPv6 output function replaced by one that sends nothing (so a packet aimed at the interface by
   its zone cannot leave either).
2. **The static address has no duplicate address detection** (esp_netif adds it as preferred at once).
3. **The on-link fact above is kept, not undone**: a `static` network reaches its address's /64 directly. The docs
   and the editor say "/64". Task 8 corrects the two sentences of the spec that say otherwise.
4. **Static address rule**: accepted are `2000::/3` and `fc00::/7`, nothing else. That also refuses IPv4-mapped,
   site-local (`fec0::/10`) and the discard prefix, which the spec's list does not name.
5. **Address text**: hex groups with one optional `::`; no zone (`%`), no prefix length, no brackets, no dotted IPv4
   tail, no spaces. Output is the RFC 5952 form (lower case, longest zero run compressed, the first on a tie).
6. **Field of each `ipv6` error**: not an object, no `mode`, or an unknown key: `vlans[<i>].ipv6`; a `mode` that is
   not one of the three: `.ipv6.mode`; `static` or `off` on the backbone VLAN: `.ipv6.mode`; `addr` missing with
   `static`, not a text, not an address, refused by rule 4, or present with `slaac` or `off`: `.ipv6.addr`.
7. **Old shape**: an `ipv6` key inside an old-shape section is ignored, as every unknown key there is today; every
   VLAN of the old shape is `slaac`.
8. **API output always carries `ipv6`**, also `{"mode":"slaac"}`. **The stored new-shape text leaves it out for a
   `slaac` VLAN**, so a build of stage 1 alone still reads every config it can express.
9. **`GET /device/network` gains `dns_servers`**: an array of 3 entries, an address text or `null` per slot. The
   on-board tests need to see the slots, and it answers "which DNS server does the board use" for people. The web UI
   does not show it in this stage.
10. **A test-build console command `net lookup <name>`** (under `OTBR_TEST_BUILD`), so the on-board tests can make
    the board look a name up through lwIP's resolver.
11. **Logs**: a `slaac` interface logs what it logs today. A `static` or `off` interface adds one line,
    `netcfg_if: <name>: IPv6 static <addr>` or `netcfg_if: <name>: IPv6 off`. The DNS glue logs one line when the
    last slot changes: `netcfg_dns: <addr> from router advertisements on <name>` or `netcfg_dns: <addr> removed`.
12. **Web: the request leaves `ipv6` out for an automatic network** and sends the static address in the RFC 5952
    form. A page that meets a board with stage 1 firmware then still applies everything but `static` and `off`.
13. **Web: moving the Thread backbone onto a network that is Static or Off is a rule error** on that network (apply
    disabled, the text says how to fix it). **Removing a network sets the one left to Automatic**, as it already
    gives it every role; the review shows the row.
14. **Web: the review warns when a network goes to Off** (the page is then reached by IPv4 only there). It does not
    block.
15. **Web texts** (the spec fixes only "Automatic (SLAAC + RDNSS)", Static, Off): given in Task 5.

## Review focus

Inputs the spec implies but no task's tests would otherwise exercise. Each has a test in its owning task.

1. **Downgrade.** Today's two configs must still be stored byte for byte as today; today's split roles with the
   other VLAN `static` or `off` must go to the new shape; a new-shape text of `slaac` VLANs must have no `ipv6` key.
   Owner: Task 1.
2. **Addresses and bodies as people send them:** upper case, leading zeros, `::` at either end, a zone, `/64`,
   brackets, a dotted tail, two `::`, seven or nine groups, a five-digit group, an empty text; `ipv6` as a text,
   `"mode":"SLAAC"`, `"auto"`, `"link-local"`, an `rdnss` key, `addr` with `slaac`. Owner: Task 1 (firmware) and
   Task 5 (the same vectors in the web parser).
3. **The longest valid config must fit the text limit.** Two tagged static VLANs with gateway, DNS, a full-length
   static IPv6 address and every allowed role must give a text of at most `NETCFG_JSON_MAX`, or a valid config could
   be accepted and then not read back. Owner: Task 1.
4. **DNS writes lwIP really makes:** an IPv4 lease on a VLAN whose IPv6 is `off` (must pass: IPv4 is unchanged
   there); an advertisement on the mesh or NAT64 interface; a slot number outside 0..2; a removal while the last
   slot holds an IPv4 server. Owner: Task 2.
5. **Draft states the editor cannot stop:** the backbone radio moved onto a Static or Off network; the second
   network removed while the first is Off; a board answer without `ipv6`. Owner: Task 5.

## BDD additions

Spec section 10 is the contract (its stage 3 lines of `netcfg_validate`, `netcfg_from_json`, stored text, the web
UI block, the `netcfg_dns_target_slot` block and "IPv6 on a VLAN (stage 3, on a board)"). The blocks below are what
this plan adds or names more exactly; tests come from them, one test per effect. The levels are module, function,
scenario, effect.

```
netcfg config (netcfg_config.h)
    netcfg_ip6_addr_parse
        "fd00:20::5", "2001:db8::", "::1"
            - true, the 16 bytes of the address, zone 0
        "FD00:0020:0000:0000:0000:0000:0000:0005"
            - true, the same bytes as "fd00:20::5"
        "", "fd00::5%eth0", "fd00::5/64", "[fd00::5]", "fd00::1.2.3.4", " fd00::5", "fd00::1::2", "1:2:3:4:5:6:7",
        "1:2:3:4:5:6:7:8:9", "fd00:12345::1", "fd00:g::1", ":fd00::1", "fd00::1:"
            - false
    netcfg_ip6_addr_text
        the bytes of "FD00:0020:0:0:0:0:0:5"
            - "fd00:20::5"
        2001:db8:0:0:1:0:0:1
            - "2001:db8::1:0:0:1" (the first of two equal zero runs)
        2001:db8:0:1:1:1:1:1
            - "2001:db8:0:1:1:1:1:1" (a single zero group stays)
        any address
            - netcfg_ip6_addr_parse of the text gives the address back
    netcfg_ip6_mode_name
        each of the three modes / any other value
            - "slaac", "static", "off" / NULL

    netcfg_validate
        static with 2001:db8::1, 3fff::1, fc00::1 or fd00::1 on the VLAN without thread-backbone
            - ESP_OK
        static with ::, ::1, fe80::1, ff02::1, ::ffff:c0a8:101, fec0::1 or 100::1
            - ESP_ERR_INVALID_ARG, bad field "vlans[i].ipv6.addr"
        a mode value that is none of the three
            - ESP_ERR_INVALID_ARG, bad field "vlans[i].ipv6.mode"
        static or off on the backbone VLAN, as the first or the second VLAN of the list
            - bad field names that VLAN's index
    netcfg_from_json
        "ipv6" a text, an array, an object without "mode", or with a key other than "mode" and "addr"
            - ESP_ERR_INVALID_ARG, bad field "vlans[i].ipv6"
        "mode" not a text, "SLAAC", "auto", "link-local"
            - bad field "vlans[i].ipv6.mode"
        static without "addr", "addr" a number, a text that does not parse, "addr" with slaac or off
            - bad field "vlans[i].ipv6.addr"
        static with an address in upper case
            - ESP_OK, the same config as with the lower-case text
        old shape with an "ipv6" key inside a section
            - ESP_OK, that VLAN is slaac
    netcfg_to_json
        a slaac VLAN / a static VLAN / an off VLAN
            - "ipv6":{"mode":"slaac"} / {"mode":"static","addr":"<RFC 5952 text>"} / {"mode":"off"}
        any valid config
            - netcfg_from_json of the text equals the config
        the longest valid config
            - the text is at most NETCFG_JSON_MAX characters
    netcfg_to_stored_json
        today's split roles, both slaac
            - today's split text, byte for byte (unchanged from stage 1)
        today's split roles, the other VLAN static or off
            - the new shape; netcfg_from_json of it equals the config
        issue 83's roles, both slaac
            - the new shape without any "ipv6" key
    netcfg_equal, netcfg_diff_only_trel
        two configs that differ in a VLAN's mode, or in a static address
            - not equal; diff_only_trel false, also when trel differs too
        two static configs with the same address
            - equal

netcfg IPv6 rules (netcfg_ip6.h, netcfg_isolation.h)
    netcfg_ip6_plan
        slaac
            - autoconfig, link_local and rdnss true; static_addr and drop_all false
        static
            - link_local and static_addr true; autoconfig, rdnss and drop_all false
        off
            - drop_all true; everything else false
    netcfg_dns_target_slot
        an IPv4 server in slot 0, 1 or 2 from a VLAN in any mode, or from an interface that is no VLAN
            - returns the slot
        a slot below 0 or above 2
            - returns -1
        a removal of the last slot from a slaac VLAN while that slot holds an IPv4 server
            - returns -1
    netcfg_ip6_input_drop
        input on a VLAN whose IPv6 is off, any destination kind
            - true
        input not on such a VLAN
            - today's verdict for every row of the existing table

netcfg runtime (netcfg.h)
    netcfg_state_json (GET /device/network)
        any config
            - "dns_servers" has 3 entries, each an address text or null
            - active and trial carry "ipv6" for every VLAN
    net lookup <name> (console, test builds only)
        a name a DNS server of the board answers
            - prints "net: lookup <name>: <address>"
        a name nobody answers, or no DNS server set
            - prints "net: lookup <name>: failed (<code>)"
        a release build
            - the command is not there: "usage: net show | net reset"

web lib/ipv6.ts
    parseIpv6
        the accepted and refused texts of netcfg_ip6_addr_parse
            - eight groups / null, the same verdict for every text
    formatIpv6
        the three cases of netcfg_ip6_addr_text
            - the same texts
    staticIpv6Problem
        a text that does not parse
            - "Enter one IPv6 address without a prefix length, for example fd00:20::5."
        an address outside 2000::/3 and fc00::/7
            - "Use a global or unique-local address (it starts with 2, 3, fc or fd)."
        a global or unique-local address
            - null
web pages/ethernet/logic.ts
    draftFromConfig
        a VLAN without ipv6 / with static and an address / with off
            - ip6 'slaac', ip6addr '' / 'static' and the address / 'off'
    validate
        static with a bad address
            - that network's error, the text of staticIpv6Problem
        static or off on the network with thread-backbone
            - that network's error "The Thread backbone needs automatic IPv6: set IPv6 to Automatic here, or move
              the Thread backbone."
    ip6Text
        slaac / static fd00:20::5 / off
            - "Automatic (SLAAC + RDNSS)" / "Static fd00:20::5" / "Off"
    ip6Choice
        the network with thread-backbone
            - Static and Off disabled, reason "The network with the Thread backbone always uses automatic IPv6:
              the border router needs router advertisements there."
        any other network
            - all three enabled, no reason
    ip6Hint
        static
            - "The board treats the address's /64 as this network and reaches other networks through a router
              that advertises itself here. There is no IPv6 gateway or DNS setting."
        off
            - "No IPv6 on this network: the board is reached by IPv4 only here."
        slaac
            - "Addresses and a fallback DNS server come from your router's advertisements."
    changes
        a network's mode or static address changed
            - one row "<network> IPv6", from and to as ip6Text
        a network added
            - its IPv6 row only when it is not automatic
    requestBody
        automatic / static "FD00:20::0005" / off
            - no ipv6 key / {mode:'static', addr:'fd00:20::5'} / {mode:'off'}
    sameConfig
        the same static address written in two forms
            - true
    removeNetwork
        the network left is Static or Off
            - it becomes automatic, its address field emptied
    setBackbone
        onto a Static or Off network
            - the mode stays; validate names the rule
    reviewWarnings
        a network goes to Off
            - "<network> will have no IPv6: open the page by its IPv4 address there."
    ipv6Fact (the card's IPv6 row label)
        slaac / static / off
            - "IPv6 (automatic)" / "IPv6 (static)" / "IPv6 (off)"
    notInUseText
        a new network that is Static or Off
            - ends with ", IPv6 <ip6Text in lower case>."

on a board (p4/pytest/test_vlan.py, TestIpv6Modes)
    IPv6 on a VLAN (added to the spec's block)
        mode off on the other VLAN, from link-up for 12 s
            - no IPv6 frame with the board's MAC as source is seen on that VLAN
        mode static, an address in 2001:db8::/32 outside every advertised prefix
            - a host in the address's /64 on that VLAN reaches the board without a router
        mode slaac, RDNSS advertised
            - GET /device/network lists the lease's server first and the advertised server last in dns_servers
        PUT with ipv6 static and a link-local address
            - 400 invalid_config, detail "vlans[0].ipv6.addr", nothing stored
```

## Tasks

### Task 1: The `ipv6` key in the config model (`netcfg`, pure)

**Files:**
- Modify: `p4/components/netcfg/include/netcfg_config.h`, `p4/components/netcfg/config.c`
- Test: `p4/components/netcfg/test_host/main/test_config.c`

**Interfaces:**
- Consumes: stage 1's model (`netcfg_vlan_cfg_t`, `netcfg_config_t`, the field table `vlan_fields_t`).
- Produces (in `netcfg_config.h`, host-safe):
  - `typedef enum { NETCFG_IP6_SLAAC = 0, NETCFG_IP6_STATIC, NETCFG_IP6_OFF } netcfg_ip6_mode_t;` (`SLAAC` is 0, so
    a zeroed VLAN is `slaac`).
  - `typedef struct { netcfg_ip6_mode_t mode; esp_ip6_addr_t addr; } netcfg_ip6_cfg_t;` (`addr` in network byte
    order, zone 0; meaningful only for `static`).
  - `netcfg_vlan_cfg_t` gains `netcfg_ip6_cfg_t ip6;`.
  - `#define NETCFG_IP6_TEXT_MAX 40`
  - `bool netcfg_ip6_addr_parse(const char *text, esp_ip6_addr_t *out);`
  - `void netcfg_ip6_addr_text(const esp_ip6_addr_t *addr, char buf[NETCFG_IP6_TEXT_MAX]);`
  - `const char *netcfg_ip6_mode_name(netcfg_ip6_mode_t mode);`
  - Unchanged signatures with new behaviour: `netcfg_validate`, `netcfg_equal`, `netcfg_diff_only_trel`,
    `netcfg_from_json`, `netcfg_from_json_over`, `netcfg_to_json`, `netcfg_to_stored_json`, `netcfg_defaults`.

- [ ] **Step 1:** write the host tests: spec section 10's stage 3 lines of `netcfg_validate`, `netcfg_from_json`
  and stored text; this plan's blocks `netcfg_ip6_addr_parse`, `netcfg_ip6_addr_text`, `netcfg_ip6_mode_name`,
  `netcfg_validate`, `netcfg_from_json`, `netcfg_to_json`, `netcfg_to_stored_json`, `netcfg_equal`; Review focus 1
  to 3. Change the stage 1 case "On a VLAN entry with an unknown key, ipv6 included" so that `ipv6` is no longer its
  example. The two byte-for-byte stored-text cases of stage 1 stay as they are and must keep passing.
- [ ] **Step 2:** run `make test-host`; expected: build errors for the new names.
- [ ] **Step 3:** implement the types, the parser and the writer (call 5), `netcfg_ip6_mode_name`, the three field
  names in `vlan_fields_t` (NULL in the old-shape row), the `ipv6` entry key (calls 6 and 7), the rules (call 4 and
  the backbone rule), the comparison in `vlan_equal` (the address only for `static`), and the two writers (call 8;
  today's shape only with every VLAN `slaac`).
- [ ] **Step 4:** run `make test-host`, `make build`, `make build-test`; expected: pass and success (the runtime
  ignores `ip6` until Task 4, so every VLAN still behaves as `slaac`).
- [ ] **Step 5:** update the doc comments of `netcfg_validate` and `netcfg_from_json` with the new field names; run
  `make lint`; commit (`feat(netcfg): IPv6 mode per VLAN in the config model`).

### Task 2: What a mode means and where a DNS server goes (`netcfg`, pure)

**Files:**
- Create: `p4/components/netcfg/include/netcfg_ip6.h`, `p4/components/netcfg/ip6_rules.c`,
  `p4/components/netcfg/test_host/main/test_ip6.c`
- Modify: `p4/components/netcfg/CMakeLists.txt` (both source lists), `test_host/main/CMakeLists.txt`,
  `include/netcfg_isolation.h`, `isolation.c`, `ip6_hooks.c` (the one call, passing `false`),
  `test_host/main/test_isolation.c`, `include/netcfg.h` (the list of pure headers in its opening comment)

**Interfaces:**
- Consumes: Task 1's `netcfg_ip6_mode_t`.
- Produces:
  - `#define NETCFG_DNS_SLOTS 3`
  - `typedef struct { bool autoconfig, link_local, static_addr, drop_all, rdnss; } netcfg_ip6_plan_t;`
  - `netcfg_ip6_plan_t netcfg_ip6_plan(netcfg_ip6_mode_t mode);` (the table of spec section 6.5; an unknown mode
    gives the plan of `off`).
  - `int netcfg_dns_target_slot(bool is_ipv4, bool removal, int slot, bool vlan_slaac, bool last_slot_ipv4);`
    (spec section 5; a removal is never IPv4).
  - `bool netcfg_ip6_input_drop(bool input_off_backbone, bool input_ip6_off, netcfg_dest_kind_t dest,
    bool route_off_backbone);` (one parameter added).

- [ ] **Step 1:** write the host tests: spec section 10's `netcfg_dns_target_slot` block; this plan's blocks
  `netcfg_ip6_plan`, `netcfg_dns_target_slot`, `netcfg_ip6_input_drop`; Review focus 4. The existing isolation
  cases pass `false` for the new parameter and keep their expected verdicts.
- [ ] **Step 2:** run `make test-host`; expected: build errors.
- [ ] **Step 3:** implement the three functions.
- [ ] **Step 4:** run `make test-host`, `make build`; expected: pass and success.
- [ ] **Step 5:** run `make lint`; commit (`feat(netcfg): IPv6 mode table and DNS slot decision`).

### Task 3: Build options, the DNS callback and `dns_servers`

**Files:**
- Modify: `p4/sdkconfig.defaults` (the two options, in the lwIP block, with a comment that points to the spec)
- Create: `p4/components/netcfg/dns_glue.c`, `tools/tests/test_ip6_config.py`
- Modify: `p4/components/netcfg/CMakeLists.txt` (target list), `netcfg_glue.h`, `netcfg.c`, `console.c`,
  `include/netcfg.h` (the comment of `netcfg_state_json`)

**Interfaces:**
- Consumes: Task 2's `netcfg_dns_target_slot`, `NETCFG_DNS_SLOTS`; Task 1's `netcfg_ip6_addr_text`,
  `NETCFG_IP6_TEXT_MAX`.
- Produces (in `netcfg_glue.h`):
  - `esp_err_t netcfg_dns_glue_init(void);` registers lwIP's DNS callback, once. A static assert ties
    `NETCFG_DNS_SLOTS` to `CONFIG_LWIP_DNS_MAX_SERVERS`.
  - `void netcfg_dns_glue_configure(esp_netif_t *const slaac_vlans[NETCFG_MAX_IFACES], size_t count);` the
    interfaces whose advertised servers are taken; `count` 0 clears. Called before the Ethernet driver starts and
    after it stops, like `netcfg_ip6_hooks_configure`.
  - `void netcfg_dns_glue_servers(char out[NETCFG_DNS_SLOTS][NETCFG_IP6_TEXT_MAX]);` the slots as text (IPv4 or
    IPv6), an empty text for an empty slot; reads them on the lwIP thread.
  - `GET /device/network`: `dns_servers` (call 9).
  - Test builds: `net lookup <name>` prints `net: lookup <name>: <address>` or
    `net: lookup <name>: failed (<code>)`.

- [ ] **Step 1:** write `tools/tests/test_ip6_config.py`: `p4/sdkconfig.defaults` sets both options; sets neither
  `CONFIG_LWIP_IPV6_DHCP6` nor `CONFIG_ESP_NETIF_SET_DNS_PER_DEFAULT_NETIF`; still sets `CONFIG_LWIP_PPP_SUPPORT=y`
  and `CONFIG_LWIP_NUM_NETIF_CLIENT_DATA=0`; `CONFIG_LWIP_DNS_MAX_SERVERS`, when set there or in a file under
  `p4/targets/`, equals `NETCFG_DNS_SLOTS` read from `netcfg_ip6.h`.
- [ ] **Step 2:** run `make test-tools`; expected: the new tests fail.
- [ ] **Step 3:** add the two options. Implement `dns_glue.c`: the callback asks `netcfg_dns_target_slot` with what
  it is given (an IPv4 server, a removal when the server is NULL, the slot, whether the interface is one of the
  configured ones, whether the last slot holds an IPv4 server now) and writes the server to the returned slot, or
  nothing; the log lines of call 11 only when the last slot's content changes. No lock, no waiting call.
- [ ] **Step 4:** `netcfg_start` calls `netcfg_dns_glue_init` once, before the first `bring_up` (a failure is
  logged and the start goes on: without the callback lwIP writes as it does by default). `netcfg_state_json` adds
  `dns_servers`. `console.c` gains `net lookup` in test builds; the help text of release builds stays.
- [ ] **Step 5:** run `make test-tools`, `make test-host`, `make build`, `make build-test`; expected: pass and
  success. In `p4/build/config/sdkconfig.h` both options are set and `CONFIG_LWIP_IPV6_DHCP6` is not.
- [ ] **Step 6:** run `make lint`; commit (`feat(netcfg): DNS servers from router advertisements, after IPv4`).

### Task 4: Apply the mode to the interfaces

**Files:**
- Modify: `p4/components/netcfg/ifaces.c`, `ip6_hooks.c`, `netcfg_glue.h`

**Interfaces:**
- Consumes: Task 1's `ip6` of a VLAN, Task 2's `netcfg_ip6_plan` and the new parameter of
  `netcfg_ip6_input_drop`, Task 3's `netcfg_dns_glue_configure`.
- Produces (in `netcfg_glue.h`):
  - `void netcfg_ip6_hooks_configure(esp_netif_t *other, esp_netif_t *backbone, bool other_ip6_off);`
  - `esp_err_t netcfg_ip6_hooks_block_output(esp_netif_t *netif);` replaces the interface's lwIP IPv6 output
    function with one that sends nothing and reports "no route"; runs on the lwIP thread.

This task has no host test of its own: the decisions it applies are tested in Tasks 1 and 2, and its effects are
the on-board checks of Task 7. Its gate is the build and the review.

- [ ] **Step 1:** `ifaces.c`, when an interface is made: keep the VLAN's `ip6` and its plan; without
  `plan.autoconfig` the netif is made without `ESP_NETIF_FLAG_IPV6_AUTOCONFIG_ENABLED`; the log line of call 11 for
  `static` and `off`. After all interfaces are made: `netcfg_dns_glue_configure` with those whose plan has `rdnss`,
  and `netcfg_ip6_hooks_configure` with "the other VLAN's plan has `drop_all`". `netcfg_ifaces_destroy` clears both.
- [ ] **Step 2:** `ifaces.c`, on `ETHERNET_EVENT_CONNECTED`: the link-local address only with `plan.link_local`;
  with `plan.static_addr` the configured address after it (a failure is a warning, as for the link-local address).
  On `ETHERNET_EVENT_START`, after the netif is started: `netcfg_ip6_hooks_block_output` with `plan.drop_all`.
- [ ] **Step 3:** `ip6_hooks.c`: the input hook passes "the packet arrived on the other VLAN and its IPv6 is off" to
  `netcfg_ip6_input_drop`; implement `netcfg_ip6_hooks_block_output`.
- [ ] **Step 4:** run `make build`, `make build-test`, `make test`; expected: success and pass.
- [ ] **Step 5:** run `make lint`; commit (`feat(netcfg): static and off IPv6 on a VLAN`).

### Task 5: Web UI: types, address helper and the Ethernet page logic

**Files:**
- Modify: `p4/web/src/api/types.ts` (`Ipv6Mode`, `VlanConfig.ipv6?: { mode: Ipv6Mode; addr?: string }`,
  `DeviceNetwork.dns_servers?: (string | null)[]`), `p4/web/src/lib/words.ts`,
  `p4/web/src/pages/ethernet/logic.ts`
- Create: `p4/web/src/lib/ipv6.ts`
- Test: `p4/web/tests/lib/ipv6.test.ts` (new), `p4/web/tests/pages/ethernet/logic.test.ts`, `fixtures.ts` (a
  `STATIC6_CFG`: issue 83's roles with the first VLAN `static fd00:20::5`; an `OFF6_CFG`; `net(...)` and `draft(...)`
  default to automatic)

**Interfaces:**
- Consumes: the API of Tasks 1 and 3.
- Produces:
  - `lib/words.ts`: `IP6_MODE_WORDS: Record<Ipv6Mode, string>` ("Automatic (SLAAC + RDNSS)", "Static", "Off").
  - `lib/ipv6.ts`: `parseIpv6(text: string): number[] | null` (eight 16-bit groups),
    `formatIpv6(groups: readonly number[]): string`, `staticIpv6Problem(text: string): string | null`.
  - `logic.ts`: `VlanDraft` gains `ip6: Ipv6Mode; ip6addr: string`;
    `ip6Text(n: VlanDraft): string`;
    `ip6Choice(n: VlanDraft): { options: { value: Ipv6Mode; text: string; disabled: boolean }[]; reason: string }`;
    `ip6Hint(n: VlanDraft): string`; `ipv6Fact(running: VlanDraft): string`. Changed behaviour, same signatures:
    `draftFromConfig`, `validate`, `changes`, `requestBody`, `sameConfig`, `removeNetwork`, `reviewWarnings`,
    `notInUseText`, `addNetwork` (a new network is automatic).

- [ ] **Step 1:** write the Vitest tests of this plan's `web lib/ipv6.ts` and `web pages/ethernet/logic.ts` blocks
  and Review focus 2 and 5. The address vectors are the ones of Task 1's host tests, text for text.
- [ ] **Step 2:** run `make web-test`; expected: the new tests fail.
- [ ] **Step 3:** implement. `validate` mirrors the firmware's rules; the comment at the top of `logic.ts` that ties
  it to `netcfg_validate` stays true.
- [ ] **Step 4:** run `make web-test`; expected: `ipv6.test.ts` and `logic.test.ts` pass (`make web-lint` may
  report the editor until Task 6).
- [ ] **Step 5:** commit (`feat(web): IPv6 mode in the Ethernet page logic`).

### Task 6: Web UI: the editor, the cards and the review

**Files:**
- Modify: `p4/web/src/pages/ethernet/network_editor.tsx`, `network_editor.module.css`, `network_cards.tsx`
- Test: `p4/web/tests/pages/ethernet/ethernet_page.test.tsx`, `network_state.test.ts`
- Modify: `p4/web/e2e/ethernet.spec.ts`, `p4/web/e2e/docs_shots.spec.ts` (only if a selector moves),
  `tools/docs_preview/recording.json` (`/device/network`: `ipv6` in `active`, `dns_servers`)

**Interfaces:**
- Consumes: Task 5's logic and words; `ui/segmented.tsx` (its options already take `disabled`), `ui/field.tsx`.
- Produces: no new exports. The editor's fixed hint ("IPv6 addresses come from your router's advertisements; there
  is nothing to set.") goes away.

- [ ] **Step 1:** write the Vitest tests: the editor shows a group "IPv6 address" with the three choices; Static
  shows one field "IPv6 address" and `ip6Hint`; on the network with the Thread backbone Static and Off are disabled
  and the reason is shown and tied to the group (`aria-describedby`); the card's IPv6 row carries `ipv6Fact` and, for
  Off, no address list; a bad static address shows its error and disables apply; the review lists the IPv6 row and
  the Off warning; apply sends `requestBody`; a change of IPv6 alone opens the review and goes through the trial.
- [ ] **Step 2:** run `make web-test`; expected: the new tests fail.
- [ ] **Step 3:** implement, from `ui/` primitives and tokens; the review card needs no change beyond what
  `changes` and `reviewWarnings` already give it.
- [ ] **Step 4:** run `make web-test`, `make web-lint`, `make web-build`, `make web-size`; expected: pass.
- [ ] **Step 5:** extend `e2e/ethernet.spec.ts` (both widths): in the issue 83 flow, set the first network to
  Static with `fd00:20::5`, see the IPv6 row in the review and `ipv6` in the PUT body; the network with the Thread
  backbone has Static and Off disabled with the reason; no sideways scroll at 375 px with the editor open. Move the
  recording to the new answer.
- [ ] **Step 6:** run `make web-e2e` and `make test-tools`; expected: pass.
- [ ] **Step 7:** commit (`feat(web): IPv6 mode in the network editor`).

### Task 7: On-board tests (written, not run)

**Files:**
- Modify: `p4/pytest/ra_sender.py` (optional arguments after `DEST PREFIX`: `--rdnss <address>`,
  `--rdnss-lifetime <seconds>`, `--no-prefix`; without them it sends what it sends today)
- Create: `p4/pytest/dns_responder.py` (a container script: answers every A and AAAA query for one given name with
  one given address and prints each query it receives)
- Modify: `p4/pytest/test_vlan.py` (a class `TestIpv6Modes`, marker `vlan_switch`, and its fixtures)

**Interfaces:**
- Consumes: the API of Tasks 1, 3 and 4; the rig of `test_vlan.py` (`docker_run`, `roles_config`, `to_split_trial`,
  `SNIFF_SNIPPET`, `link_local`, the macvlan networks); `net lookup` of Task 3.
- Produces: the stage 3 on-board checks.

- [ ] **Step 1:** fixtures: a board with VLAN A (`admin`, `thread-mgmt`) and VLAN B (`thread-backbone`) whose VLAN
  A has a given `ipv6` and IPv4 setting, put into a trial, confirmed from A, and the saved config restored
  afterwards; a helper that sends the test advertisement from a rig container to the board's link-local address on
  a side, three times; a helper that starts the DNS responder on a side.
- [ ] **Step 2:** one test per effect of spec section 10's "IPv6 on a VLAN (stage 3, on a board)" block and of this
  plan's addition to it. How each condition is made on the rig:
  - "the lease's server does not answer": VLAN A with static IPv4 and `dns` set to a rig address nobody uses (the
    same slot a lease writes).
  - "no IPv4 DNS server": VLAN A with static IPv4 without `dns`.
  - "a name lookup uses the lease's server": the responder is the advertised server and sees no query for the name.
  - "answered through the advertised server": `net lookup` prints the responder's address for the name.
  - prefix delegation on the backbone: skipped with its reason unless `ot br pd state` says `running`.
  - a PUT that changes only `ipv6` and is not confirmed: uses `CONFIRM_WINDOW_S`, as the existing revert test.
- [ ] **Step 3:** run `uvx ruff check p4/pytest` and `make lint`; then
  `pytest --collect-only -m vlan_switch p4/pytest/test_vlan.py`; expected: the new tests are listed, none run.
- [ ] **Step 4:** commit (`test(netcfg): on-board checks for IPv6 per VLAN`).

### Task 8: Docs

**Files:**
- Modify: `docs/networking.md` (a part "IPv6 on a network" under "Networks and roles": the three modes in plain
  words, when to use each, that the Thread backbone's network is always automatic, what Static does and does not
  give, that DNS from the router is a fallback after the IPv4 servers), `docs/api.md` (`/device/network`: the `ipv6`
  key, its rules and error fields, `dns_servers`, the stored-shape note for a downgrade), `docs/web-ui.md` (the
  editor), `docs/troubleshooting.md` (no IPv6 DNS server: the router must advertise RDNSS; a static address that is
  not reachable from another network; the page not opening by IPv6 on a network that is Off), `docs/glossary.md`
  (SLAAC, RDNSS), `docs/development.md` (the stage 3 on-board check list and the internals: the slot layout, lwIP's
  limits from spec section 9, the facts of this plan), `CHANGELOG.md` (unreleased: the feature; the one behaviour
  change for every board, a router-advertised DNS server as a fallback)
- Modify: `docs/superpowers/specs/2026-12-18-vlan-roles-design.md`: the on-link sentences of sections 2 and 6.5
  (call 3) and the "lease with three servers" limit of section 9, each with the date
- Regenerate: the Ethernet screenshots that show the editor or a card (`make docs-screenshots`)

**Interfaces:**
- Consumes: Tasks 1 to 6.
- Produces: docs only.

- [ ] **Step 1:** write the guide and reference changes above; guides without source paths or test names; SLAAC
  and RDNSS linked to the glossary at their first use on a page.
- [ ] **Step 2:** regenerate the screenshots; check their `alt` texts still say what the reader should notice.
- [ ] **Step 3:** run `make lint`, `make docs` and `make test-tools`; expected: pass, no new warnings.
- [ ] **Step 4:** commit (`docs: IPv6 per network`).

## After the tasks

1. Whole-branch review, then fixes.
2. The hardware pass, only with the user's go-ahead and once the board is free (the stage 1 pass holds it now), on
   p4-otbr-a leased through the clerk: re-read `app.version` before every on-board action, OTA the test build, then
   `make test-target TEST=p4/pytest/test_vlan.py MARK=vlan_switch` (the stage 1 classes again, for the anti-goal,
   and `TestIpv6Modes`), `test_multicast_ra.py`, `test_names.py`, `test_routing.py`, and the browser checks of the
   editor (the three modes, the disabled choices, the review, the trial, Keep). Restore the board's network config
   afterwards.
3. First boot of the build with the board's stored config, before any test: the border router runs as before
   (infrastructure interface on the backbone, prefix delegation as before) and `dns_servers` starts with the
   server it had before.
4. Downgrade check on the same board: today's split config with both networks automatic, stored by the test build,
   then OTA v0.8.0: the split config is still in use.
5. Not covered by the rig, to say in the PR: a link drop and return on a `static` or `off` network (the address
   must come back, `off` must stay off) unless the switch port can be bounced during the pass; lookups over more
   than 30 minutes; a router that stops advertising its DNS server (lwIP keeps it until a reboot, spec section 9).
6. With stage 2: on a network with `thread-mgmt` whose IPv6 is `off`, mDNS is IPv4 only (spec section 6.5). That
   check belongs to whichever of the two stages lands second.
