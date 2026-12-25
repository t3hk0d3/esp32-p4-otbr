# VLAN roles, stage 3 (IPv6 per network): implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** every network (VLAN) gets an IPv6 mode, `slaac` (today's addresses; on the Thread backbone's network also
a DNS server from router advertisements as a fallback), `static` (one configured address) or `off` (no IPv6 at all),
set in the config, the API and the Ethernet page.

**Architecture:** `netcfg`'s pure part gets the `ipv6` key (types, a strict address parser and writer, rules, JSON,
stored text) and three small decisions (what a mode means for an interface, the mode of the VLAN that is not the
backbone, where a DNS server write goes), all host-tested. Its runtime part applies them when an interface is made
and on every start and link-up, drops IPv6 on an `off` network in the existing input hook, and registers lwIP's one
DNS callback. The web UI gets the mode in the network editor, the cards and the review. Roles, mDNS and IPv4 do not
change.

**Tech stack:** ESP-IDF v6.1 (lwIP's RDNSS handling and DNS callback), C, cJSON, Unity host tests on the `linux`
target; Preact + TypeScript, Vitest, Playwright; pytest-embedded with the Docker VLAN rig for the on-board suite.

**Spec:** `docs/superpowers/specs/2026-12-18-vlan-roles-design.md` (approved 2026-12-21): section 6.5, the `ipv6`
parts of sections 4, 5 and 7, the stage 3 lines of section 10, and the spikes in section 9. Read it with this plan.
Where this plan and the spec differ (calls 3, 4, 5 and 7 below), this plan holds and Task 8 brings the spec in line.
The format follows `docs/superpowers/plans/2026-12-21-vlan-roles-stage1.md`.

**Revision:** 2026-12-23, after five adversarial reviews (architecture, security, UX, code quality, detail). The
user approved the six changed calls marked "(review)" below on 2026-12-23.

**Styleguide:** `STYLEGUIDE.md`. In short:
- C: astyle through `make lint`, `snake_case`, prefix `netcfg_`, `esp_err_t` with `ESP_RETURN_ON_ERROR` (parsers
  and predicates return `bool`, as `policy.h` does), one `TAG` per file; host tests in
  `p4/components/netcfg/test_host/`, named in netcfg's local form
  `TEST_CASE("On <situation>: <outcome>", "[netcfg]")`; test-only commands in `p4/main/test_cmds.c`, which CMake
  leaves out of release builds.
- Pure rules and their glue are separate files, as `mdns_rules.c` / `mdns_filter.c` are.
- Web: `snake_case` files, decisions in `logic.ts` / `lib/`, components only render; words from `lib/words.ts`; CSS
  Modules with tokens only; Vitest files mirror `src/` under `p4/web/tests/`, nesting
  `describe(module) > describe(function) > describe(scenario) > it(effect)`; e2e in `p4/web/e2e/`; Biome.
- Target tests in `p4/pytest/test_<feature>.py`; tool tests in `tools/tests/`, a class per scenario.
- Docs: guide or reference, as the styleguide's "Commands and docs" says.
- Commands run as `<command> 2>&1 | tee <scratchpad>/<name>.log`.

This plan's own rule for code on the lwIP thread (the DNS callback, the hooks, the functions that hop there): it
takes no `netcfg` lock and waits for no other task. Logging is allowed.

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
- A change of `ipv6` goes through the trial like any interface change. A config change restarts the board, so a
  rollback also resets the DNS slots and the hooks.
- No flashing and no board, serial port or `clerk` lease inside the tasks: another session holds the board. Task 7's
  on-board tests are written and collected, not run; they run in one batched hardware pass after review and fixes.
- Thread tests on the rig form on channel 26; never 11, 15 or 25. Test router advertisements go to one unicast
  address of the board, never to all nodes, and are sent several times (spec section 9, rig note).
- Commit trailers follow the session's attribution rule; the plan names only the subject lines.

Facts found while reading the code, which the tasks rest on (ESP-IDF v6.1 sources, checked again in the review):

1. esp_netif clears every IPv6 address of an interface on link-down. `ifaces.c` already makes the link-local address
   on every `ETHERNET_EVENT_CONNECTED`; a static address has to be added there too, each time.
2. lwIP treats the /64 of an address without a lifetime (a static one) as on-link for the next hop. But `netcfg`'s
   route hook (`ip6_hooks.c`, `__wrap_lwip_hook_ip6_route`) runs first and sends every packet whose source is not an
   address of the other VLAN out by the backbone. So a `static` network **answers** hosts in its /64 directly (the
   reply's source is the static address), while a connection the board opens itself (RCP proxy target, time, log
   drain, DNS) leaves by the backbone also when the target is in that /64. That is today's isolation rule and it
   stays.
3. lwIP's DHCPv4 client never writes the last DNS slot, and esp_netif keeps that slot when a DHCP client starts or
   stops and when an interface stops. The spec's limit "a lease with three servers takes the last slot too" does
   not occur; the pure function still handles an IPv4 server in the last slot.
4. lwIP ignores the lifetime of an advertised DNS server (only 0 is acted on), accepts a router advertisement from
   any on-link host (link-local source, hop limit 255), and finds the slot of a removal by the server's address
   alone. The callback gets the interface the advertisement came in on.
5. lwIP's resolver goes on to the next slot after a timeout, skipping empty slots, and also after an **error
   reply**, but then only when the very next slot is filled. With slots `[IPv4, IPv4, advertised]` a name the IPv4
   servers deny is asked of the advertised server; with `[IPv4, empty, advertised]` it is not.
6. The resolver's socket is unbound. A query to a global or unique-local server leaves by the backbone (fact 2); a
   query to a link-local server leaves by the interface of its zone.
7. lwIP sends no router solicitation from an interface without a link-local address, and joins no IPv6 group there.
   The autoconfig flag only stops address creation; routers and on-link prefixes are still learned.
8. `netif_add` sets the interface's IPv6 output function again on every interface start. `netcfg`'s Ethernet
   handler is registered for every event id after the stock glue's per-id handlers; `esp_event` keeps that order
   (a later any-id registration gets its own node behind the earlier ones), so on `ETHERNET_EVENT_START` the stock
   glue has already started the untagged interface.
9. `netif_add_ip6_address`, called on the lwIP thread, leaves the address tentative: duplicate address detection
   runs, and esp_netif's own callback posts `IP_EVENT_GOT_IP6` when the address becomes preferred.
   `esp_netif_add_ip6_address` skips that and posts the event at once.
10. `GET /device/network` does not show the board's DNS servers today, and nothing in a build looks a name up on
    request. `interfaces[].ipv6` prints addresses uncompressed; the config prints RFC 5952.
11. `p4/web/src/lib/ipv6.ts` exists: `isIpv6Address` and `prefixProblem`, used by the Mesh tools page. That parser
    trims spaces and accepts a dotted IPv4 tail.
12. Not verified: the prebuilt border router's upstream DNS resolver (`libopenthread_br.a`) appears to read the
    board's DNS slots, IPv6 entries included. If so, Thread devices' upstream queries can go to the advertised
    server when there is no IPv4 one. The hardware pass checks it (After the tasks, 5).

Calls this plan makes where the spec leaves room or the review changed it:

1. **How a mode is applied** (spec section 11): `static` and `off` interfaces are made without esp_netif's
   autoconfig flag. `static`: link-local, then the configured address, on every link-up. `off`: no link-local
   address, every IPv6 packet received there dropped at the top of the existing input hook, and the interface's
   lwIP IPv6 output function replaced by one that sends nothing and returns `ERR_IF` (so a packet aimed at the
   interface by its zone cannot leave either). The replacement is applied on the lwIP thread after every
   `ETHERNET_EVENT_START` and again on every `ETHERNET_EVENT_CONNECTED` (fact 8; applying it twice changes
   nothing). If it fails, an error is logged and the interface stays up: it has no address and its input is
   dropped.
2. **(review) The static address goes through duplicate address detection** (fact 9): it is added on the lwIP
   thread and stays tentative until detection passes. A duplicate is not used: the address is then missing from
   `interfaces[].ipv6`, and the troubleshooting page says so.
3. **(review) Advertised DNS servers are taken from the Thread backbone's network only.** The backbone VLAN is
   always `slaac`, so the rule needs no per-VLAN list. An advertisement or a removal from any other interface is
   dropped. The last slot is emptied when the backbone's link goes down and when the interfaces are destroyed, if it
   holds an advertised server. This replaces the spec's "received on a `slaac` VLAN" and "the last advertisement on
   either one"; it closes the cross-network replace and remove of fact 4 and the route leak of fact 6.
   What remains, and the docs say it: any host on the backbone's network can set the fallback server, and lwIP
   keeps it until the link drops or the board restarts.
4. **(review) The error-reply behaviour of fact 5 is accepted and documented.** The fallback is not only a
   "no answer" fallback when the IPv4 config gives two servers.
5. **A `static` network answers its /64 directly and nothing more** (fact 2). The editor, the docs and the spec
   say so; the spec's sentences on this are corrected in Task 8. The route hook does not change.
6. **(review) Static address rule**: accepted are `2000::/3` and `fc00::/7` with an interface ID (the low 64 bits)
   that is not zero. That also refuses IPv4-mapped, site-local (`fec0::/10`), the discard prefix and the
   subnet-router anycast address. 6to4 and Teredo addresses are inside `2000::/3` and are accepted. At link-up the
   address is not added, with an error log, when another interface of the board already has an address in the same
   /64; the docs say the /64 must not be one used on another network or on the mesh (a prefix that appears there
   later is not caught).
7. **Address text**: hex groups with one optional `::` that stands for one or more zero groups; no zone (`%`), no
   prefix length, no brackets, no dotted IPv4 tail, no spaces. Output is the RFC 5952 form (lower case, the longest
   run of two or more zero groups compressed, the first on a tie). The parser reads its input in place and writes
   `out` only on success.
8. **Field of each `ipv6` error**: `ipv6` not an object (also `null`), no `mode`, or an unknown key:
   `vlans[<i>].ipv6`; a `mode` that is not one of the three texts: `.ipv6.mode`; `static` or `off` on the backbone
   VLAN: `.ipv6.mode`; `addr` missing with `static`, not a text (also `null`), empty, not an address, refused by
   call 6, or present with `slaac` or `off`: `.ipv6.addr`. Order when several apply: the shape errors of
   `netcfg_from_json` first; in `netcfg_validate`, after that VLAN's IPv4 and roles errors, the backbone rule
   before the address rule.
9. **(review) Old shape**: an `ipv6` key inside an old-shape section is refused, with the old row's `ipv6` field
   name (in the form of its `ipv4` name). Stored old-shape text never carries the key, so nothing released breaks.
10. **API output always carries `ipv6`**, also `{"mode":"slaac"}`. **The stored new-shape text leaves it out for a
    `slaac` VLAN.** A PUT without `ipv6` for a VLAN sets it to `slaac` (the PUT is a whole config); `docs/api.md`
    says so.
11. **`GET /device/network` gains `dns_servers`**: an array of 3 entries, an address text or `null` per slot.
    Slots 0 and 1 are the IPv4 servers (lease or static config), slot 2 the advertised one. The page shows them
    (call 17).
12. **A test-build console command `net_lookup <name>`** in `p4/main/test_cmds.c`, so the on-board tests can make
    the board look a name up through lwIP's resolver. It gives up after 20 s.
13. **Logs**: a `slaac` interface logs what it logs today. A `static` or `off` interface adds one line when it is
    made, `netcfg_if: <name>: IPv6 static <addr>` or `netcfg_if: <name>: IPv6 off`. The DNS glue logs at info level
    when the last slot changes, `netcfg_dns: <addr> from router advertisements on <name>` or
    `netcfg_dns: <addr> removed`, at most one line in 60 s.
14. **Web: the request leaves `ipv6` out for an automatic network** and sends the static address in the RFC 5952
    form.
15. **Web: moving the Thread backbone onto a network that is Static or Off is a rule error** on that network (apply
    disabled, the text says how to fix it). **Removing a network sets the one left to Automatic** and keeps the
    typed address in the draft; the review shows the row.
16. **Web: a draft with one network shows no IPv6 control**, only a sentence. With two networks the Thread
    backbone's network shows the control with Static and Off unavailable and the reason as visible text.
17. **Web: the page shows the board's DNS servers**, one read-only row on the running card of the Thread backbone's
    network.
18. **Web: the address field is forgiving, the parser is not.** The page trims spaces and takes off a trailing
    `/64` before it validates; any other prefix length gets its own error. `parseIpv6` itself stays as strict as
    the firmware parser and shares its vectors (Task 1). The existing `isIpv6Address` and `prefixProblem` keep
    their behaviour.
19. **Web: errors stay in the card's error list**, as every error of the page does today, each starting with
    "IPv6 address:". Moving the page's errors to their fields is not part of this stage.
20. **Web: the review warns** when a network goes to Off and when a running automatic network goes to Static. It
    does not block.
21. **Web texts** (the spec fixes only "Automatic (SLAAC + RDNSS)", Static, Off): given in the BDD block. The fixed
    label stays on both networks although only the backbone's network takes the advertised DNS server; the hint
    says which.

## Review focus

Inputs the spec implies but no task's tests would otherwise exercise. Each has a test in its owning task.

1. **Downgrade.** Today's two configs must still be stored byte for byte as today; today's split roles with the
   other VLAN `static` or `off` must go to the new shape; a new-shape text of `slaac` VLANs must have no `ipv6` key.
   Owner: Task 1.
2. **Addresses and bodies as people send them:** upper case, leading zeros, `::` at either end or for one group, a
   zone, `/64`, brackets, a dotted tail, two `::`, seven or nine groups, a five-digit group, an empty text, a text
   of 1000 characters; `ipv6` as a text or `null`, `"mode":"SLAAC"`, `"auto"`, `"link-local"`, an `rdnss` key,
   `addr` with `slaac`. Owner: Task 1 (firmware) and Task 5 (the same vector file in the web parser).
3. **The longest valid config must fit the text limit.** Two tagged VLANs with static IPv4, gateway and DNS, the
   one that may be IPv6 `static` with a full-length address, and every allowed role, must give a text of at most
   `NETCFG_JSON_MAX`. Owner: Task 1.
4. **DNS writes lwIP really makes:** an IPv4 lease on any VLAN (must pass unchanged); an advertisement or a removal
   on the other VLAN, the mesh or the NAT64 interface (dropped); a slot number outside 0..2; a removal while the
   last slot holds an IPv4 server. Owner: Task 2.
5. **Draft states the editor cannot stop:** the backbone moved onto a Static or Off network (which option is
   pressed, and can the user leave); the second network removed while the first is Off; a board answer without
   `ipv6`; a stale address left in the draft while the mode is not Static. Owner: Task 5.

## BDD additions

Spec section 10 is the contract (its stage 3 lines of `netcfg_validate`, `netcfg_from_json`, stored text, the web
UI block, the `netcfg_dns_target_slot` block and "IPv6 on a VLAN (stage 3, on a board)"), as corrected by calls 3
and 9. The blocks below are what this plan adds, changes or names more exactly; tests come from them, one test per
effect. The levels are module, function, scenario, effect. Address vectors are listed here once and live in one
file (Task 1).

```
netcfg config (netcfg_config.h)
    netcfg_ip6_addr_parse
        "fd00:20::5", "2001:db8::", "::1", "::", "1:2:3:4:5:6:7::", "1::3:4:5:6:7:8", "::2:3:4:5:6:7:8"
            - true, the 16 bytes of the address, zone 0
        "FD00:0020:0000:0000:0000:0000:0000:0005"
            - true, the same bytes as "fd00:20::5"
        "", "fd00::5%eth0", "fd00::5/64", "[fd00::5]", "fd00::1.2.3.4", " fd00::5", "fd00::5 ", "fd00::1::2",
        "1:2:3:4:5:6:7", "1:2:3:4:5:6:7:8:9", "1:2:3:4:5:6:7:8::", "1:2:3:4:5:6:7::8", ":::", "fd00:12345::1",
        "fd00:g::1", ":fd00::1", "fd00::1:", a text of 1000 characters
            - false, and `out` is as it was
        text or out NULL
            - false
    netcfg_ip6_addr_text
        the bytes of "FD00:0020:0:0:0:0:0:5"
            - "fd00:20::5"
        all zero / ::1 / 2001:db8::
            - "::" / "::1" / "2001:db8::"
        2001:db8:0:0:1:0:0:1
            - "2001:db8::1:0:0:1" (the first of two equal zero runs)
        2001:0:0:1:0:0:0:1
            - "2001:0:0:1::1" (the longest run)
        2001:db8:0:1:1:1:1:1
            - "2001:db8:0:1:1:1:1:1" (a single zero group stays)
        ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff
            - the 39-character text and its terminator fit NETCFG_IP6_TEXT_MAX
        every accepted vector of netcfg_ip6_addr_parse
            - netcfg_ip6_addr_parse of the written text gives the address back
    netcfg_ip6_mode_name
        each of the three modes / any other value
            - "slaac", "static", "off" / NULL

    netcfg_defaults
        always
            - the one VLAN's ip6 mode is slaac
    netcfg_validate
        static with 2001:db8::1, 3fff::1, 2000::1, fc00::1, fd00::1 or fdff:ffff::1 on the VLAN without backbone
            - ESP_OK
        static with ::, ::1, fe80::1, ff02::1, ::ffff:c0a8:101, fec0::1, 100::1, 1fff::1, 4000::1, fbff::1,
        fe00::1, 2::1 or fc::1
            - ESP_ERR_INVALID_ARG, bad field "vlans[i].ipv6.addr"
        static with 2001:db8:: or fd00:20:: (interface ID zero)
            - ESP_ERR_INVALID_ARG, bad field "vlans[i].ipv6.addr"
        a mode value that is none of the three
            - ESP_ERR_INVALID_ARG, bad field "vlans[i].ipv6.mode"
        static or off on the backbone VLAN, as the first or the second VLAN of the list
            - bad field "vlans[i].ipv6.mode" with that VLAN's index
        static with a refused address on the backbone VLAN
            - bad field "vlans[i].ipv6.mode" (the backbone rule first)
        a VLAN with a bad IPv4 mask and a refused static IPv6 address
            - the IPv4 field is named
        slaac or off with any bytes in addr
            - ESP_OK (the address counts only for static)
    netcfg_from_json
        "ipv6" a text, an array, null, an object without "mode", or with a key other than "mode" and "addr"
            - ESP_ERR_INVALID_ARG, bad field "vlans[i].ipv6"
        "mode" not a text, "SLAAC", "auto", "link-local"
            - bad field "vlans[i].ipv6.mode"
        static without "addr", "addr" a number, null, "", a text that does not parse, "addr" with slaac or off
            - bad field "vlans[i].ipv6.addr"
        static with an address in upper case
            - ESP_OK, the same config as with the lower-case text
        old shape with an "ipv6" key inside a section
            - ESP_ERR_INVALID_ARG, bad field the old row's ipv6 name
    netcfg_from_json_over
        a body without "ipv6" over a base whose VLAN is static or off
            - that VLAN is slaac (only trel is taken from the base)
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
        two off configs whose addr bytes differ
            - equal

netcfg IPv6 rules (netcfg_ip6.h)
    netcfg_ip6_plan
        slaac
            - autoconfig true; static_addr and drop_all false
        static
            - static_addr true; autoconfig and drop_all false
        off, or a value that is none of the three
            - drop_all true; autoconfig and static_addr false
    netcfg_ip6_other_mode
        one VLAN
            - slaac
        two VLANs, the one without thread-backbone first or second, static / off / slaac
            - that VLAN's mode
    netcfg_dns_target_slot
        an IPv4 server in slot 0, 1 or 2, from the backbone or from any other interface
            - returns the slot
        the first server of an advertisement (slot 0) from the backbone, last slot free or IPv6
            - returns 2
        the same, last slot holds an IPv4 server
            - returns -1
        a further server of an advertisement (slot 1 or 2) from the backbone
            - returns -1
        a removal of slot 2 from the backbone, last slot IPv6
            - returns 2
        a removal of slot 2 from the backbone, last slot holds an IPv4 server
            - returns -1
        a removal of slot 0 or 1
            - returns -1
        an IPv6 server or a removal from an interface that is not the backbone
            - returns -1
        a slot below 0 or above 2
            - returns -1
        is_ipv4 and removal both true (does not occur: a removal carries no server)
            - returns -1
    netcfg_dns_servers_cjson (netcfg_priv.h)
        three texts, some empty
            - an array of 3: the text, or null for an empty one

netcfg runtime (netcfg_glue.h, netcfg.h)
    netcfg_dns_glue_init
        first call
            - ESP_OK; from then on lwIP's DNS writes go through netcfg_dns_target_slot
        the callback is already taken
            - an error, and netcfg_start returns it (a build mistake; the tools test guards its cause)
    netcfg_dns_glue_configure
        a backbone interface
            - advertisements received on it fill slot 2; those received elsewhere change nothing
        NULL
            - no advertisement changes a slot
    netcfg_dns_glue_clear_advertised
        slot 2 holds an advertised server
            - slot 2 is empty, slots 0 and 1 as they were
        slot 2 is empty or holds an IPv4 server
            - nothing changes
    netcfg_dns_glue_servers
        any state
            - ESP_OK, one text per slot, IPv4 or IPv6, "" for an empty slot
    netcfg_ip6_hooks_configure
        other given, other_ip6_off true
            - every IPv6 packet received on the other VLAN is dropped before it is classified
        other given, other_ip6_off false / other NULL
            - today's verdicts / no filtering, as today
    netcfg_ip6_hooks_block_output
        an interface
            - ESP_OK; lwIP's IPv6 output on it returns ERR_IF and sends nothing; a second call changes nothing
        NULL
            - ESP_ERR_INVALID_ARG
    netcfg_ifaces_create
        a VLAN that is static or off
            - its interface has no autoconfig flag; one log line names the mode (call 13)
        every config
            - the DNS glue is configured with the backbone's interface, the hooks with netcfg_ip6_other_mode
    netcfg_ifaces_destroy
        always
            - the DNS glue and the hooks are cleared and the advertised server is removed
    link-up of a VLAN (ETHERNET_EVENT_CONNECTED)
        slaac / static
            - link-local address as today / link-local, then the configured address, tentative
        static, another interface has an address in the same /64
            - the address is not added; an error is logged
        off
            - no address; the output block is applied again
    link-down of the backbone VLAN
        slot 2 holds an advertised server
            - slot 2 is empty
    netcfg_state_json (GET /device/network)
        any config
            - "dns_servers" has 3 entries, each an address text or null
            - active and trial carry "ipv6" for every VLAN
    net_lookup <name> (console, test builds only, p4/main/test_cmds.c)
        a name a DNS server of the board answers
            - prints "net_lookup <name>: <address>"
        a name nobody answers within 20 s, or no DNS server set
            - prints "net_lookup <name>: failed (<code>)"

web ui/segmented.tsx
    Segmented
        showLabel
            - the label is visible text and still the group's name
        an option with disabled and a reason on the group
            - the option has aria-disabled, takes focus, is described by the reason, and a click changes nothing
        the whole control disabled
            - every option is natively disabled, as today

web lib/ipv6.ts
    parseIpv6
        every text of the vector file
            - eight groups / null, the verdict the file gives
    formatIpv6
        every writer case of the vector file / an array that has not eight groups
            - the file's text / throws
    cleanIpv6Input
        " fd00:20::5 " / "fd00:20::5/64" / "fd00:20::5/48"
            - "fd00:20::5" / "fd00:20::5" / unchanged
    staticIpv6Problem (takes the cleaned text)
        an empty text
            - "IPv6 address: enter an address, for example fd00:20::5."
        a text that ends in a prefix length other than /64
            - "IPv6 address: only /64 is supported; leave the prefix length out."
        any other text that does not parse
            - "IPv6 address: enter one address in plain form, for example fd00:20::5."
        an address outside 2000::/3 and fc00::/7, or with a zero interface ID
            - "IPv6 address: use a global or unique-local address of the board, for example 2001:db8:20::5 or
              fd00:20::5."
        an accepted address
            - null
    isIpv6Address, prefixProblem
        their existing cases
            - unchanged
web pages/ethernet/logic.ts
    draftFromConfig
        a VLAN without ipv6 / with static and an address / with off
            - ipv6 'slaac', ipv6addr '' / 'static' and the address / 'off', ipv6addr ''
    addNetwork
        always
            - the new network is automatic, ipv6addr ''
    validate
        every network automatic, or the other network static with an accepted address
            - no IPv6 error
        static with a bad address
            - that network's error, the text of staticIpv6Problem
        static or off on the network with thread-backbone
            - that network's error "IPv6: the Thread backbone needs automatic IPv6. Set IPv6 to Automatic here,
              or move the Thread backbone."
        automatic or off with a stale bad text in ipv6addr
            - no error
    ipv6Text
        slaac / static fd00:20::5 / off
            - "Automatic (SLAAC + RDNSS)" / "Static fd00:20::5" / "Off"
    ipv6Choice
        a draft with one network
            - null (no control)
        the network with thread-backbone, two networks
            - Static and Off disabled, reason "The Thread backbone's network always uses automatic IPv6: the
              border router needs router advertisements there."
        the same, its mode already Static or Off
            - value is that mode, Automatic enabled
        the other network
            - all three enabled, no reason
    ipv6Hint
        a draft with one network
            - "IPv6 is automatic. Static or Off is possible on a second network that does not carry the Thread
              backbone."
        slaac on the network with thread-backbone
            - "Addresses come from your router's advertisements, and so does a DNS server that is used when the
              IPv4 one does not answer."
        slaac on the other network
            - "Addresses come from your router's advertisements. A DNS server advertised here is not used."
        static
            - "The prefix length is always /64. The board answers devices in that /64 directly, and others
              through your router when it announces itself on this network. Connections the board starts itself
              leave by the Thread backbone's network. A gateway or DNS server cannot be set."
        off
            - "No IPv6 on this network: the board is reached by IPv4 only here."
    changes
        a network's mode or static address changed
            - one row "<network> IPv6", from and to as ipv6Text
        only ipv6addr changed while the mode is not static
            - no row
        a network added
            - its IPv6 row only when it is not automatic
    requestBody
        automatic / static " FD00:20::0005/64 " / off
            - no ipv6 key / {mode:'static', addr:'fd00:20::5'} / {mode:'off'}
        static with an address that does not parse
            - throws, as for the IPv4 fields
    sameConfig
        the same static address written in two forms
            - true
        modes differ / a draft requestBody throws on
            - false
        off on both, ipv6addr differs
            - true
    removeNetwork
        the network left is Static or Off
            - it becomes automatic; ipv6addr keeps its text
    setBackbone
        onto a Static or Off network
            - the mode stays; validate names the rule
    reviewWarnings
        a network goes to Off
            - "<network> will have no IPv6: the page, Home Assistant and other clients reach the board by IPv4
              only there."
        a running automatic network goes to Static
            - "<network> loses its automatic IPv6 addresses: the board answers at <addr> and at its IPv4
              address there."
        a new network that is Static, or Static to Static
            - no IPv6 warning
    ipv6Fact (the value of the card's "IPv6" row)
        slaac / static / off, with the live addresses
            - "<addresses or 'none yet'> automatic" / "<addresses or 'none yet'> static" / "off"
        static, the configured address not among the live ones (compared as parsed addresses)
            - ends with "(<addr> not in use)"
    dnsServersText
        ["192.168.1.1", null, "fd00:49::1"]
            - "192.168.1.1, then fd00:49::1 (from the router's advertisements)"
        all null / no dns_servers in the answer
            - "none" / null (no row)
    notInUseText
        a new network that is Static or Off
            - ends with ", IPv6 static <addr>." / ", IPv6 off."

on a board (p4/pytest/test_vlan.py, TestIpv6Modes)
    IPv6 on a VLAN (added to or changed in the spec's block)
        mode off on the other VLAN, from link-up for 12 s
            - no IPv6 frame with the board's MAC as source is seen on that VLAN
        mode off, a router advertisement sent to the board's MAC on that VLAN
            - the VLAN still has no IPv6 address
        mode static, an address in 2001:db8::/32 outside every advertised prefix
            - a host in the address's /64 on that VLAN gets an answer from the board without a router
        mode static, a rig host already holds the address
            - interfaces[].ipv6 of that VLAN lists the link-local address only
        mode slaac on the other VLAN, RDNSS advertised there (a link-local and a global server)
            - dns_servers is unchanged
        the backbone, RDNSS advertised with a link-local server / with a server in an on-link prefix
            - dns_servers[2] is that server; net_lookup is answered through it when no IPv4 server is set
        the backbone's server in slot 2, lifetime 0 for it sent on the other VLAN
            - dns_servers[2] is unchanged
        one IPv4 server that answers "no such name", an advertised server that would answer
            - net_lookup fails and the advertised server sees no query (fact 5)
        PUT with ipv6 static and a link-local address
            - 400 invalid_config, detail "vlans[0].ipv6.addr", nothing stored
```

## Tasks

### Task 1: The `ipv6` key in the config model (`netcfg`, pure)

**Files:**
- Create: `p4/components/netcfg/test_host/ip6_vectors.json` (the parser and writer vectors of the BDD block: `text`,
  `ok`, and for accepted ones the eight groups and the canonical text), `tools/ip6_vectors.py` (writes
  `p4/components/netcfg/test_host/main/ip6_vectors.h` from it), `tools/tests/test_ip6_vectors.py` (the checked-in
  header equals what the tool writes)
- Modify: `Makefile` (target `ip6-vectors`, next to `routing-vectors`), `p4/components/netcfg/include/netcfg_config.h`,
  `p4/components/netcfg/config.c`
- Test: `p4/components/netcfg/test_host/main/test_config.c`

**Interfaces:**
- Consumes: stage 1's model (`netcfg_vlan_cfg_t`, `netcfg_config_t`, the field table `vlan_fields_t`,
  `netcfg_backbone_index`).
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
  - `vlan_fields_t` gains `ipv6`, `ipv6_mode`, `ipv6_addr` (the old-shape row sets only `ipv6`).
  - Unchanged signatures with new behaviour: `netcfg_validate`, `netcfg_equal`, `netcfg_diff_only_trel`,
    `netcfg_from_json`, `netcfg_from_json_over`, `netcfg_to_json`, `netcfg_to_stored_json`, `netcfg_defaults`.
  - `ip6_vectors.json`, which Task 5 reads.

Three commits, each a test, fail, implement, pass cycle:

- [ ] **Step 1 (address text):** write the vector file, the tool, its tools test and the Makefile target; write the
  host tests of `netcfg_ip6_addr_parse`, `netcfg_ip6_addr_text` and `netcfg_ip6_mode_name` over the generated
  header. Run `make ip6-vectors`, `make test-host`, `make test-tools`; expected: build errors for the new names.
  Implement the three functions (call 7). Run again; expected: pass. `make lint`; commit
  (`feat(netcfg): IPv6 address text and mode names`).
- [ ] **Step 2 (model and rules):** write the host tests of `netcfg_defaults`, `netcfg_validate`, `netcfg_equal`
  and `netcfg_diff_only_trel`. Run `make test-host`; expected: build errors. Implement the types, the rules (call 6
  and the backbone rule, order as call 8) and the comparison in `vlan_equal` (the address only for `static`). Run
  `make test-host`, `make build`; expected: pass and success. Update the doc comment of `netcfg_validate`;
  `make lint`; commit (`feat(netcfg): IPv6 mode per VLAN in the config model`).
- [ ] **Step 3 (JSON and stored text):** write the host tests of `netcfg_from_json`, `netcfg_from_json_over`,
  `netcfg_to_json`, `netcfg_to_stored_json` and Review focus 1 to 3; spec section 10's stage 3 lines. Change the
  stage 1 case "On a VLAN entry with an unknown key, ipv6 included" so that `ipv6` is no longer its example. The
  two byte-for-byte stored-text cases of stage 1 stay and must keep passing. Run `make test-host`; expected: the
  new cases fail. Implement the `ipv6` entry key (calls 8 and 9) and the two writers (call 10; today's shape only
  with every VLAN `slaac`). Run `make test-host`, `make build`, `make build-test`; expected: pass and success (the
  runtime ignores `ip6` until Task 4, so every VLAN still behaves as `slaac`). Update the doc comment of
  `netcfg_from_json`; `make lint`; commit (`feat(netcfg): IPv6 mode in the config JSON and the stored text`).

### Task 2: What a mode means and where a DNS server goes (`netcfg`, pure)

**Files:**
- Create: `p4/components/netcfg/include/netcfg_ip6.h`, `p4/components/netcfg/ip6_rules.c`,
  `p4/components/netcfg/test_host/main/test_ip6.c`
- Modify: `p4/components/netcfg/CMakeLists.txt` (both source lists), `test_host/main/CMakeLists.txt`,
  `netcfg_priv.h`, `config.c` (or the file that holds `netcfg_config_to_cjson`), `include/netcfg.h` (the list of
  pure headers in its opening comment)

**Interfaces:**
- Consumes: Task 1's `netcfg_ip6_mode_t`, `NETCFG_IP6_TEXT_MAX`; stage 1's `netcfg_pick_vlans`.
- Produces (in `netcfg_ip6.h`):
  - `#define NETCFG_DNS_SLOTS 3`
  - `typedef struct { bool autoconfig, static_addr, drop_all; } netcfg_ip6_plan_t;` (a link-local address is made
    unless `drop_all`).
  - `netcfg_ip6_plan_t netcfg_ip6_plan(netcfg_ip6_mode_t mode);`
  - `netcfg_ip6_mode_t netcfg_ip6_other_mode(const netcfg_config_t *cfg);`
  - `int netcfg_dns_target_slot(bool is_ipv4, bool removal, int slot, bool from_backbone, bool last_slot_ipv4);`
    (the spec's function with `vlan_slaac` renamed, call 3. A removal reaches the callback as a NULL server, which
    has no family; the glue passes `is_ipv4` false for it.)
- Produces (in `netcfg_priv.h`):
  - `cJSON *netcfg_dns_servers_cjson(const char servers[NETCFG_DNS_SLOTS][NETCFG_IP6_TEXT_MAX]);`
- `netcfg_ip6_input_drop` keeps its signature and its 14 existing test calls.

- [ ] **Step 1:** write the host tests: this plan's blocks `netcfg_ip6_plan`, `netcfg_ip6_other_mode`,
  `netcfg_dns_target_slot`, `netcfg_dns_servers_cjson`; Review focus 4.
- [ ] **Step 2:** run `make test-host`; expected: build errors.
- [ ] **Step 3:** implement the four functions.
- [ ] **Step 4:** run `make test-host`, `make build`; expected: pass and success.
- [ ] **Step 5:** run `make lint`; commit (`feat(netcfg): IPv6 mode table and DNS slot decision`).

### Task 3: Build options, the DNS callback and `dns_servers`

**Files:**
- Modify: `p4/sdkconfig.defaults` (the two options, in the lwIP block, with a comment that points to the spec)
- Create: `p4/components/netcfg/dns_glue.c`, `tools/tests/test_ip6_config.py`
- Modify: `p4/components/netcfg/CMakeLists.txt` (target list), `netcfg_glue.h` (also: its `[40]` becomes
  `NETCFG_IP6_TEXT_MAX`), `netcfg.c`, `include/netcfg.h` (the comment of `netcfg_state_json`),
  `p4/main/test_cmds.c`

**Interfaces:**
- Consumes: Task 2's `netcfg_dns_target_slot`, `NETCFG_DNS_SLOTS`, `netcfg_dns_servers_cjson`; Task 1's
  `netcfg_ip6_addr_text`, `NETCFG_IP6_TEXT_MAX`.
- Produces (in `netcfg_glue.h`):
  - `esp_err_t netcfg_dns_glue_init(void);` registers lwIP's DNS callback, once. A static assert ties
    `NETCFG_DNS_SLOTS` to `CONFIG_LWIP_DNS_MAX_SERVERS`.
  - `void netcfg_dns_glue_configure(esp_netif_t *backbone);` the one interface whose advertised server is taken;
    NULL for none. Called before the Ethernet driver starts and after it stops, like `netcfg_ip6_hooks_configure`.
  - `esp_err_t netcfg_dns_glue_clear_advertised(void);` hops to the lwIP thread itself.
  - `esp_err_t netcfg_dns_glue_servers(char out[NETCFG_DNS_SLOTS][NETCFG_IP6_TEXT_MAX]);` the slots as text; hops
    to the lwIP thread itself.
  - `GET /device/network`: `dns_servers` (call 11).
  - Test builds: `net_lookup <name>` (call 12).

- [ ] **Step 1:** write `tools/tests/test_ip6_config.py`: `p4/sdkconfig.defaults` sets both options and
  `CONFIG_LWIP_IPV6_AUTOCONFIG=y`; neither it, `p4/sdkconfig.defaults.test` nor a file under `p4/targets/` sets
  `CONFIG_LWIP_IPV6_DHCP6`, `CONFIG_ESP_NETIF_SET_DNS_PER_DEFAULT_NETIF`, `CONFIG_LWIP_FALLBACK_DNS_SERVER_SUPPORT`
  or `CONFIG_LWIP_DNS_MAX_SERVERS`; the defaults still set `CONFIG_LWIP_PPP_SUPPORT=y` and
  `CONFIG_LWIP_NUM_NETIF_CLIENT_DATA=0`; `net_lookup` is registered in `p4/main/test_cmds.c` and named nowhere
  under `p4/components/`.
- [ ] **Step 2:** run `make test-tools`; expected: the new tests fail.
- [ ] **Step 3:** add the two options. Implement `dns_glue.c`: the callback gives `netcfg_dns_target_slot` what it
  is handed (the server's family, a removal when the server is NULL, the slot, whether the interface is the
  configured backbone, whether the last slot holds an IPv4 server now) and writes the server to the returned slot,
  or nothing; the log lines of call 13 with their rate limit. It only converts and calls; it decides nothing
  itself.
- [ ] **Step 4:** `netcfg_start` calls `netcfg_dns_glue_init` once, before the first `bring_up`, and returns its
  error. `netcfg_state_json` adds `dns_servers` through `netcfg_dns_servers_cjson`. `test_cmds.c` registers
  `net_lookup` with its two output lines.
- [ ] **Step 5:** run `make test-tools`, `make test-host`, `make build`, `make build-test`; expected: pass and
  success. In `p4/build/config/sdkconfig.h` both options are set and `CONFIG_LWIP_IPV6_DHCP6` is not.
- [ ] **Step 6:** run `make lint`; commit (`feat(netcfg): DNS server from router advertisements, after IPv4`).

After this task alone the backbone is not configured yet, so every advertisement is dropped: no behaviour change.

### Task 4: Apply the mode to the interfaces

**Files:**
- Modify: `p4/components/netcfg/ifaces.c`, `ip6_hooks.c`, `netcfg_glue.h`, `p4/main/eth.c` (its log line calls
  every global IPv6 address "slaac"; it names the VLAN's mode instead)

**Interfaces:**
- Consumes: Task 1's `ip6` of a VLAN, Task 2's `netcfg_ip6_plan` and `netcfg_ip6_other_mode`, Task 3's
  `netcfg_dns_glue_configure` and `netcfg_dns_glue_clear_advertised`.
- Produces (in `netcfg_glue.h`):
  - `void netcfg_ip6_hooks_configure(esp_netif_t *other, esp_netif_t *backbone, bool other_ip6_off);`
  - `esp_err_t netcfg_ip6_hooks_block_output(esp_netif_t *netif);` hops to the lwIP thread itself (call 1).
  - `esp_err_t netcfg_ip6_hooks_add_static(esp_netif_t *netif, const esp_ip6_addr_t *addr);` hops to the lwIP
    thread itself; adds the address tentative (call 2) unless another interface has one in the same /64 (call 6),
    then `ESP_ERR_INVALID_STATE`.

The decisions this task applies are host-tested in Tasks 1 and 2 (`netcfg_ip6_plan`, `netcfg_ip6_other_mode`); what
is left here is calling lwIP and esp_netif, which the `linux` target cannot run. Its gate is the build, the review
and the on-board checks of Task 7.

- [ ] **Step 1:** `ifaces.c`, when an interface is made: keep the VLAN's `ip6` and its plan; without
  `plan.autoconfig` the netif is made without `ESP_NETIF_FLAG_IPV6_AUTOCONFIG_ENABLED`; the log line of call 13.
  After all interfaces are made: `netcfg_dns_glue_configure` with the backbone's interface, and
  `netcfg_ip6_hooks_configure` with `netcfg_ip6_other_mode(cfg) == NETCFG_IP6_OFF`. `netcfg_ifaces_destroy` clears
  both and calls `netcfg_dns_glue_clear_advertised`.
- [ ] **Step 2:** `ifaces.c`, in `on_eth_event`: on `ETHERNET_EVENT_START` and on `ETHERNET_EVENT_CONNECTED`,
  `netcfg_ip6_hooks_block_output` with `plan.drop_all` (an error is logged, call 1). On
  `ETHERNET_EVENT_CONNECTED`: the link-local address unless `plan.drop_all`; with `plan.static_addr`,
  `netcfg_ip6_hooks_add_static` after it (a failure is logged, as for the link-local address). On
  `ETHERNET_EVENT_DISCONNECTED` of the backbone's interface: `netcfg_dns_glue_clear_advertised`. Correct the comment
  above `on_eth_event` to say what fact 8 says, and that the START step depends on it.
- [ ] **Step 3:** `ip6_hooks.c`: the input hook drops a packet that arrived on the other VLAN while its IPv6 is
  off, before `classify` and `ip6_route`; implement the two new functions.
- [ ] **Step 4:** run `make build`, `make build-test`, `make test`; expected: success and pass.
- [ ] **Step 5:** run `make lint`; commit (`feat(netcfg): static and off IPv6 on a VLAN`).

### Task 5: Web UI: types, address helper and the Ethernet page logic

**Files:**
- Modify: `p4/web/src/api/types.ts` (`Ipv6Mode`, `VlanConfig.ipv6?: { mode: Ipv6Mode; addr?: string }`,
  `DeviceNetwork.dns_servers?: (string | null)[]`), `p4/web/src/lib/words.ts`, `p4/web/src/lib/ipv6.ts` (it
  exists, fact 11; the two existing exports and their tests stay as they are),
  `p4/web/src/pages/ethernet/logic.ts`
- Test: `p4/web/tests/lib/ipv6.test.ts` (extended; it reads `p4/components/netcfg/test_host/ip6_vectors.json`),
  `p4/web/tests/pages/ethernet/logic.test.ts`, `fixtures.ts` (a `STATIC6_CFG`: issue 83's roles with the first
  VLAN `static fd00:20::5`; an `OFF6_CFG`; `net(...)` and `draft(...)` default to automatic)

**Interfaces:**
- Consumes: the API of Tasks 1 and 3; Task 1's vector file.
- Produces:
  - `lib/words.ts`: `IP6_MODE_WORDS: Record<Ipv6Mode, string>` ("Automatic (SLAAC + RDNSS)", "Static", "Off").
  - `lib/ipv6.ts`: `parseIpv6(text: string): number[] | null` (eight 16-bit groups),
    `formatIpv6(groups: readonly number[]): string`, `cleanIpv6Input(text: string): string`,
    `staticIpv6Problem(cleaned: string): string | null`.
  - `logic.ts`: `VlanDraft` gains `ipv6: Ipv6Mode; ipv6addr: string`;
    `ipv6Text(n: VlanDraft): string`;
    `ipv6Choice(d: Draft, key: number): { value: Ipv6Mode; options: { value: Ipv6Mode; text: string; disabled:
    boolean }[]; reason: string } | null`;
    `ipv6Hint(d: Draft, key: number): string`;
    `ipv6Fact(live: NetworkInterface | null, running: VlanDraft): string`;
    `dnsServersText(net: DeviceNetwork | null): string | null`. Changed behaviour, same signatures:
    `draftFromConfig`, `validate`, `changes`, `requestBody`, `sameConfig`, `removeNetwork`, `reviewWarnings`,
    `notInUseText`, `addNetwork`.

- [ ] **Step 1:** write the Vitest tests of this plan's `web lib/ipv6.ts` and `web pages/ethernet/logic.ts` blocks
  and Review focus 2 and 5. The parser and writer tests loop over the vector file.
- [ ] **Step 2:** run `make web-test`; expected: the new tests fail.
- [ ] **Step 3:** implement. `validate` mirrors the firmware's rules on the cleaned text; the comment at the top of
  `logic.ts` that ties it to `netcfg_validate` stays true.
- [ ] **Step 4:** run `make web-test` and `make web-lint`; expected: pass (drafts are built only in `logic.ts` and
  the fixtures, so the editor still type-checks).
- [ ] **Step 5:** commit (`feat(web): IPv6 mode in the Ethernet page logic`).

### Task 6: Web UI: the editor, the cards and the review

**Files:**
- Modify: `p4/web/src/ui/segmented.tsx`, `segmented.module.css` (props `showLabel?: boolean` and
  `reason?: string`; an option's `disabled` becomes `aria-disabled` with the reason as its description; the
  control's own `disabled` stays native), `p4/web/src/pages/ethernet/network_editor.tsx`,
  `network_editor.module.css`, `network_cards.tsx`
- Test: `p4/web/tests/ui/segmented.test.tsx` (new or extended), `p4/web/tests/pages/ethernet/ethernet_page.test.tsx`,
  `network_state.test.ts`
- Modify: `p4/web/e2e/ethernet.spec.ts`, `p4/web/e2e/docs_shots.spec.ts`,
  `tools/docs_preview/recording.json` (`/device/network`: `ipv6` in `active`, `dns_servers`)

**Interfaces:**
- Consumes: Task 5's logic and words; `ui/field.tsx`, `ui/row.tsx`.
- Produces: `Segmented`'s two new props. The editor's fixed hint ("IPv6 addresses come from your router's
  advertisements; there is nothing to set.") goes away.

Names in the editor: the IPv4 group's label changes from "IPv4 address" to "IPv4", the new group is "IPv6", both
shown (`showLabel`); the new field is "IPv6 address" with the placeholder `fd00:20::5`. The card then has two
buttons named "Static": the selectors `getByRole('button', { name: 'Static' })` at
`ethernet_page.test.tsx:34, 195, 522, 532` and `docs_shots.spec.ts:409` are scoped to the "IPv4" group.

- [ ] **Step 1:** write the Vitest tests: the `Segmented` block; with one network the editor shows no IPv6 control
  and the one-network hint; with two it shows the group "IPv6" with the three choices and `ipv6Hint`; Static shows
  the field "IPv6 address"; on the network with the Thread backbone Static and Off are `aria-disabled`, reachable
  by Tab, and described by the visible reason; the card's "IPv6" row carries `ipv6Fact`; the backbone's running
  card has the row "DNS servers" with `dnsServersText`, and no row without `dns_servers`; a bad static address
  shows its error in the card's list and disables apply; `" fd00:20::5/64 "` is accepted; the review lists the
  IPv6 row and both warnings; apply sends `requestBody`; a change of IPv6 alone opens the review and goes through
  the trial.
- [ ] **Step 2:** run `make web-test`; expected: the new tests fail.
- [ ] **Step 3:** implement, from `ui/` primitives and tokens; the review card needs no change beyond what
  `changes` and `reviewWarnings` already give it. Fix the five scoped selectors.
- [ ] **Step 4:** run `make web-test`, `make web-lint`, `make web-build`, `make web-size`; expected: pass.
- [ ] **Step 5:** extend `e2e/ethernet.spec.ts` (both widths), in the issue 83 flow: set the first network to
  Static with `fd00:20::5`, see the IPv6 row in the review and `ipv6` in the PUT body; type `fe80::1` and see the
  error and apply disabled; set it to Off and see the warning in the review; the network with the Thread backbone
  has Static and Off unavailable with the reason; move the Thread backbone onto the Static network and see the
  rule error; remove a network and see the one left automatic; no sideways scroll at 375 px with the editor open
  and the three choices wrapped. Move the recording to the new answer.
- [ ] **Step 6:** run `make web-e2e` and `make test-tools`; expected: pass.
- [ ] **Step 7:** commit (`feat(web): IPv6 mode in the network editor`).

### Task 7: On-board tests (written, not run)

**Files:**
- Modify: `p4/pytest/ra_sender.py` (optional arguments after `DEST PREFIX`: `--rdnss <address>`,
  `--rdnss-lifetime <seconds>`, `--no-prefix`; without them it sends what it sends today)
- Create: `p4/pytest/dns_responder.py` (a container script: answers every A and AAAA query for one given name with
  one given address, or with "no such name" when started with `--deny`, and prints each query it receives)
- Modify: `p4/pytest/test_vlan.py`: the helpers below, a class `TestIpv6Modes` (marker `vlan_switch`) and its
  fixtures

**Interfaces:**
- Consumes: the API of Tasks 1, 3 and 4; the rig of `test_vlan.py` (`docker_run`, `roles_config`, `to_split_trial`,
  `SNIFF_SNIPPET`, the macvlan networks); `net_lookup` of Task 3.
- Produces: the stage 3 on-board checks.

- [ ] **Step 1:** helpers. `net_show_settled(send, timeout=60, ip6_off=())` waits for a link-local address only on
  interfaces not named in `ip6_off`; `hostname_of(state)` reads the backbone's interface, not the first;
  `link_local` raises its `AssertionError` when the interface has no link-local address; the existing callers keep
  working. New: `board_mac(state)` from the backbone's link-local address; `same_addr(a, b)` compares two address
  texts as parsed addresses (fact 10).
- [ ] **Step 2:** fixtures: a board with VLAN A (`admin`, `thread-mgmt`) and VLAN B (`thread-backbone`) whose VLAN
  A has a given `ipv6`, with given IPv4 settings on both, put into a trial, confirmed from A, and the saved config
  restored afterwards; a helper that sends the test advertisement from a rig container on a side, three times: to
  the board's link-local address, or, for a VLAN that is `off`, to the board's would-be link-local address after
  adding a permanent neighbour entry for it with the board's MAC in the container; a helper that starts the DNS
  responder on a side.
- [ ] **Step 3:** one test per effect of spec section 10's "IPv6 on a VLAN (stage 3, on a board)" block as call 3
  changes it, and of this plan's block. How each condition is made on the rig:
  - The advertised server is on VLAN B (the backbone). Two kinds: the responder's link-local address, and an
    address in a prefix the same advertisement carries as on-link.
  - "the lease's server does not answer": both VLANs with static IPv4, VLAN B's `dns` set to a rig address nobody
    uses.
  - "no IPv4 DNS server": both VLANs with static IPv4 without `dns`.
  - "an IPv4 server that answers no such name": both static, VLAN B's `dns` a second responder started with
    `--deny`.
  - Every lookup test first asserts the whole `dns_servers` array, uses a name of its own that does not end in
    `.local`, and waits up to 25 s for `net_lookup`.
  - "a name lookup uses the lease's server": the advertised responder sees no query for the name.
  - prefix delegation on the backbone: skipped with its reason unless `ot br pd state` says `running`.
  - a PUT that changes only `ipv6` and is not confirmed: uses `CONFIRM_WINDOW_S`, as the existing revert test.
  - addresses are compared with `same_addr`.
- [ ] **Step 4:** run `uvx ruff check p4/pytest` and `make lint`; then
  `.venv/bin/pytest --collect-only -m vlan_switch p4/pytest/test_vlan.py`; expected: the new tests are listed,
  none run.
- [ ] **Step 5:** commit (`test(netcfg): on-board checks for IPv6 per VLAN`).

### Task 8: Docs

**Files:**
- Modify: `docs/networking.md`: a part "IPv6 on a network" under "Networks and roles": the three modes in plain
  words and when to use each; the Thread backbone's network is always automatic; Static answers its /64 directly,
  has no gateway or DNS setting, and connections the board starts leave by the backbone's network; the /64 must
  not be one used on another network or the mesh; the DNS server from the router is taken on the backbone's network
  only, is a fallback after the IPv4 servers, is also asked when two IPv4 servers both deny a name, can be set by
  any device on that network, and stays until the link drops or the board restarts; downgrade: a config with
  Static or Off is not readable by v0.8.0, which then starts with its defaults (one untagged network, IPv6 on).
  Also the alt text near line 59.
- Modify: `docs/api.md` (`/device/network`: the `ipv6` key, its rules and error fields, that `addr` is refused
  with `slaac` and `off`, that a PUT without `ipv6` sets `slaac`, that an old-shape body with `ipv6` is refused,
  `dns_servers` and what each slot is, the stored-shape note for a downgrade), `docs/web-ui.md` (lines 23 and 79:
  the Ethernet page's IPv6 choice and DNS row), `docs/troubleshooting.md` (no IPv6 DNS server: the router must
  advertise RDNSS on the backbone's network, with the `curl` call that shows `dns_servers`; a static address that
  is not listed on the card: another device has it, or its /64 is in use elsewhere on the board; a static address
  not reachable from another network; the page not opening by IPv6 on a network that is Off), `docs/glossary.md`
  (SLAAC, RDNSS), `docs/development.md` (`net_lookup` under "Test-build commands", `make ip6-vectors`, the stage 3
  on-board check list and the internals: the slot layout and facts 2 to 9 of this plan), `CHANGELOG.md`
  (unreleased: the feature; the one behaviour change for every board, a router-advertised DNS server on the
  backbone's network as a fallback; the downgrade note)
- Modify: `docs/superpowers/specs/2026-12-18-vlan-roles-design.md`, each change with the date and "stage 3 plan
  review": section 2 (the "fallback" fact gets fact 5; the on-link fact near line 114 gets fact 2); section 5
  (`from_backbone` in the signature of `netcfg_dns_target_slot`); section 6.5 (the table's DNS column, the static
  sentence, the DNS bullets and the "two `slaac` VLANs" sentence, as calls 2, 3 and 5); section 9 (the RDNSS
  limits: no three-server case, backbone only, who can set the server; the static sentence near line 558); section
  10 (the `netcfg_dns_target_slot` block and the on-board block, as this plan's BDD; the old-shape `ipv6` line, as
  call 9)
- Regenerate: the Ethernet screenshots that show the editor or a card (`make docs-screenshots`)

**Interfaces:**
- Consumes: Tasks 1 to 7.
- Produces: docs only.

- [ ] **Step 1:** write the guide and reference changes above; guides without source paths or test names; SLAAC
  and RDNSS linked to the glossary at their first use on a page.
- [ ] **Step 2:** change the spec as listed.
- [ ] **Step 3:** regenerate the screenshots; check their `alt` texts still say what the reader should notice.
- [ ] **Step 4:** run `make lint`, `make docs` and `make test-tools`; expected: pass, no new warnings.
- [ ] **Step 5:** commit (`docs: IPv6 per network`).

## After the tasks

1. Whole-branch review, then fixes.
2. The hardware pass, only with the user's go-ahead and once the board is free (the stage 1 pass holds it now), on
   p4-otbr-a leased through the clerk: re-read `app.version` before every on-board action, OTA the test build, then
   `make test-target TEST=p4/pytest/test_vlan.py MARK=vlan_switch` (the stage 1 classes again, for the anti-goal,
   and `TestIpv6Modes`), `test_multicast_ra.py`, `test_names.py`, `test_routing.py`, and the browser checks of the
   editor (the three modes, the unavailable choices by keyboard, the review, the trial, Keep, the DNS row). Restore
   the board's network config afterwards.
3. First boot of the build with the board's stored config, before any test: the border router runs as before
   (infrastructure interface on the backbone, prefix delegation as before) and `dns_servers` starts with the
   server it had before.
4. Downgrade checks on the same board: today's split config with both networks automatic, stored by the test build,
   then OTA v0.8.0: the split config is still in use. Then the same with the other network Off: v0.8.0 starts with
   its defaults, as the docs say.
5. Fact 12, by hand: with no IPv4 DNS server and an advertised one, a Thread device's lookup of an internet name
   through the border router. Record whether the advertised server gets the query, and put the answer in
   `docs/networking.md` and the PR.
6. Not covered by the rig, to say in the PR: a link drop and return on a `static` or `off` network (the address
   must come back, `off` must stay off, slot 2 must empty on the backbone) unless the switch port can be bounced
   during the pass; a lease with two IPv4 servers that both deny a name (fact 5's other half); a connection the
   board starts to a host in the static /64 (fact 2); lookups over more than 30 minutes; a router that stops
   advertising its DNS server.
7. With stage 2: on a network with `thread-mgmt` whose IPv6 is `off`, mDNS is IPv4 only (spec section 6.5), and a
   static address that is still tentative must not start mDNS over IPv6 early. Those checks belong to whichever of
   the two stages lands second.
