# VLAN roles: design

Date: 2026-12-18, IPv6 per VLAN added 2026-12-19, DNS from router advertisements instead of DHCPv6 2026-12-20,
IPv6 modes off / static / SLAAC with RDNSS 2026-12-21.
Status: approved by the user 2026-12-21. Issue: t3hk0d3/esp32-p4-otbr#83.

## 1. Purpose and scope

In split mode the board has two fixed interfaces with a fixed service table: `mgmt` (web UI, device API, Thread REST
read) and `thread_bb` (Thread REST read and write, mDNS, TREL, routing). Issue 83 asks for the Thread REST API and the
`_meshcop._udp` announcement on the management VLAN: Home Assistant only needs REST, the Matter server only needs
the backbone, and the Thread devices then stay on a VLAN Home Assistant is not on.

The fixed table cannot say that. This design replaces the two modes with a list of VLANs, each with a set of roles.

**Goals**

- The network config is a list of VLANs. Each VLAN has an ID (or untagged), IPv4 settings, IPv6 settings and a set
  of roles: `admin`, `thread-mgmt`, `thread-backbone`, `rcp-proxy`, `usb-ip`, `zigbee`.
- IPv6 can be set per VLAN (asked by the user, 2026-12-19; modes chosen 2026-12-21): `slaac` (addresses and DNS
  servers from router advertisements, RDNSS; the user chose RDNSS over DHCPv6 on 2026-12-20, section 3), `static`
  (one configured address), or `off` (no IPv6 on the VLAN; not on the VLAN with `thread-backbone`). Section 6.5.
- Every per-interface decision (HTTP policy, isolation, mDNS, trial confirm) follows from the roles, not from a mode.
- Issue 83's setup is one config: a VLAN with `admin` and `thread-mgmt`, a VLAN with `thread-backbone`.
- A VLAN with only `thread-backbone` serves no HTTP, no RCP proxy and no USB/IP. The Thread REST API has no
  authentication, so this is the first config in which devices on the Thread VLAN cannot change the Thread network
  over HTTP. The border agent's commissioning port stays open there (the user, 2026-12-21): a commissioner that holds
  the PSKc can still change the network, and phone commissioners on the Thread VLAN keep working.
- Stored configs and `PUT /device/network` bodies in today's shape keep working and behave exactly as today.
- The number of VLANs is one constant. It ships as 2.

**Non-goals**

- More than two VLANs. Section 9 lists what must be settled before the constant is raised.
- Filtering the border agent's commissioning port by role (the user, 2026-12-21).
- Authentication (`docs/superpowers/specs/2026-12-03-auth-design.md`, on hold).
- Which lease provides DNS and NTP servers. It stays as it is ("whichever lease names them").
- Closing the IPv4 weak-host gap of spec 5.13.
- A role of its own for metrics. They stay under `admin`.
- DHCPv6 on a VLAN, stateful or stateless. lwIP in IDF v6.1 has no stateful client; its stateless client collides
  with OpenThread's prefix delegation on a board (section 9), so DNS servers come from router advertisements
  instead (user, 2026-12-20). Spikes 3 and 4 showed it can run while prefix delegation is off; it can be added later
  as a further mode without a change to the stored config (section 9).
- A static IPv6 gateway or DNS server; DNS servers from router advertisements on a `static` VLAN.

**Anti-goals**

- Any behaviour change for a board that keeps its stored config (one addition in stage 3: a router-advertised DNS
  server as a fallback after the IPv4 ones, section 6.5).
- Thread device records (the SRP advertising proxy) or `_trel._udp` visible on a VLAN without `thread-backbone`.
- A config that can be stored but leaves no way to reach the web UI or to confirm a trial.
- Routing or forwarding through a VLAN without `thread-backbone`.

## 2. Facts this design rests on (checked in this tree and in `espressif/mdns` 1.14.1)

- `netcfg_policy_allows(mode, side, svc)` (`p4/components/netcfg/policy.c`) is the whole HTTP policy. Single mode
  allows everything. Split: `mgmt` allows GUI, DEVICE_API, REST_READ, RCP_PROXY, USBIP; the Thread side allows
  REST_READ, REST_WRITE, RCP_PROXY. Connections on the mesh are refused in every mode.
- `netcfg_mdns_allowed(mode, side)` (`mdns_rules.c`): in split mode only `thread_bb` is registered with the mDNS
  library; `mgmt` never is. `CONFIG_MDNS_MAX_INTERFACES=2`.
- The mDNS library publishes the hostname and every service on every registered interface. Its public API has no
  per-interface service control (`mdns.h`: only `mdns_register_netif`, `mdns_unregister_netif`,
  `mdns_netif_action`). Registering a second VLAN as it is would announce `_trel._udp` and every delegated host and
  service of the SRP advertising proxy there. That is what the reporter's hack does.
- Inside the library most outgoing packets are built as a `mdns_tx_packet_t` that knows its interface (`tcpip_if`)
  and holds its answers as a list with a pointer to the service (questions carry the name as strings), and are
  serialised in `mdns_priv_dispatch_tx_packet` (`mdns_send.c`). That function is also called from inside
  `mdns_send.c`, so `-Wl,--wrap` does not catch every call. One sender bypasses it: `mdns_priv_send_bye_subtype`
  builds its own packet and writes it on every interface.
- The raw write `mdns_priv_if_write(tcpip_if, protocol, ...)` is the one point every outgoing packet passes. It is
  called only across files (`mdns_send.c` to `mdns_networking_lwip.c`), so `--wrap` catches every packet there, as
  bytes.
- A received A or AAAA record for the board's own hostname with an address the library does not know as its own on
  that interface is a conflict: the library probes again and renames the host (`mdns_receive.c`). The existing
  own-announcement rule only looks at the datagram's source address.
- The project already interposes on the library without a source change (`--wrap=udp_recv`, `mdns_filter.c`,
  PATCHES.md 13) and already builds generated, patched copies of other components (`tools/ot_radio_port.cmake`,
  `tools/cache_arbitration_patch.cmake`).
- Home Assistant's OTBR integration is set up by URL and works without mDNS. Its Thread panel lists border routers
  from `_meshcop._udp` and reads only the record, it does not connect to the border agent port.
- The config is stored in NVS as the JSON text of `netcfg_to_json` (namespace `otbr_net`, keys `active`, `trial`)
  and loaded with `netcfg_from_json`. A loader that accepts today's shape therefore needs no migration step.
- The isolation hooks decide with booleans (`input_is_mgmt`, `route_is_mgmt`, `src_is_mgmt`; `netcfg_isolation.h`).
- Interface names are visible outside `netcfg`. `interfaces[].name` in `GET /device/network`, the netif description
  and the logs say `eth`, `mgmt` or `thread_bb` (`ifaces.c`; the web UI and `test_routing.py` read `eth`).
  `dhcp_iface` in `GET /device/time` and `iface` in the USB/IP status say `single`, `mgmt` or `thread_bb`.
- An HTTP request addressed to an address of the OpenThread netif (the mesh) counts as arriving on `thread_bb`
  (`ifaces.c`, spec 5.13 rule 3). Only non-HTTP sockets on the mesh are refused in every mode.
- Released firmware requires `mode` in the stored text; on a text without it, it boots with the defaults (single,
  untagged, DHCP). A `trel` change alone rewrites the stored text.
- Roles of today's interfaces are read outside `netcfg` in a few places: `netcfg_backbone_netif()` (`app_main.c`,
  `routing/task.c`, `timesync`), `netcfg_mgmt_netif()` (`device_api.c`, `routing/task.c`, `timesync`),
  `netcfg_running_mode()` (`netnames.c`, `device_api.c`, `usbip.c`, `app_main.c`).
- IPv6 today: every interface gets a link-local address from `netcfg` (`ifaces.c`) and its other addresses from
  router advertisements (`CONFIG_LWIP_IPV6_AUTOCONFIG=y`). Nothing is set per interface;
  `CONFIG_LWIP_IPV6_DHCP6` is off and `CONFIG_LWIP_IPV6_RDNSS_MAX_DNS_SERVERS` is 0.
- lwIP (IDF v6.1) has a per-interface switch for address autoconfiguration (`ip6_autoconfig_enabled`, set from
  `ESP_NETIF_FLAG_IPV6_AUTOCONFIG_ENABLED`). It only stops addresses being made from advertised prefixes; routers
  and on-link prefixes are still learned from router advertisements.
- lwIP's RDNSS handling (`nd6.c`, on when `CONFIG_LWIP_IPV6_RDNSS_MAX_DNS_SERVERS` is above 0; the value only
  switches it on, the slot count is `CONFIG_LWIP_DNS_MAX_SERVERS`, 3) takes the servers of every router
  advertisement on every interface, with no per-interface switch. It writes them into the global DNS list from
  slot 0 for each advertisement, the slots an IPv4 lease also writes. A server advertised with lifetime 0 is
  removed (lwIP looks the address up and clears the slot that holds it); any other lifetime is ignored, so a server
  stays until it is overwritten or removed.
- lwIP's resolver asks the first non-empty slot and moves on to the next non-empty slot when a server does not
  answer (`dns.c`), so a server in a later slot is a fallback. It also moves on after an error reply, but then only
  when the very next slot is filled: with `[IPv4, IPv4, advertised]` a name the IPv4 servers deny is asked of the
  advertised server, with `[IPv4, empty, advertised]` it is not (2026-12-23, stage 3 plan review).
- With `CONFIG_LWIP_DNS_SETSERVER_WITH_NETIF=y` every DNS write from lwIP's own modules (DHCPv4 lease, RDNSS) goes
  through one callback that also gets the interface and the slot (`dns_setserver_callback`, one registration only).
  The callback replaces the write (`dns_setserver_with_netif`), so it may drop it or put the server into another
  slot. esp_netif
  registers one only with `CONFIG_ESP_NETIF_SET_DNS_PER_DEFAULT_NETIF` (off here). A static DNS server set through
  `esp_netif_set_dns_info` (`ifaces.c`) does not pass it.
- lwIP treats the /64 of an address without a lifetime (a static one) as on-link for the next hop. But `netcfg`'s
  IPv6 route hook runs first and sends every packet whose source is not an address of the other VLAN out by the
  backbone (2026-12-23, stage 3 plan review).
- OpenThread's DHCPv6 prefix delegation client (a routing feature, `otBorderRoutingDhcp6PdSetEnabled`) holds UDP
  port 546 on the backbone while it is enabled; `ot br pd disable` frees the port.
- `CONFIG_LWIP_IPV6_DHCP6=y` adds a slot to `client_data[]` in `struct netif`, so every later field moves 4 bytes.
  The prebuilt `libopenthread_br.a` reads `num` (the interface index) at a fixed offset (534) and then reads
  `hwaddr_len` (6): index 7. That is the existing rule of `sdkconfig.defaults` (no option that changes
  `struct netif`). With `CONFIG_LWIP_PPP_SUPPORT` off as well, esp_netif gives up its own client-data slot (it then
  keeps its handle in `netif->state`) and `struct netif` is the same as today, field for field (564 bytes, checked
  with the compiler). The library's only netif of its own (NAT64, `nt4`) is added with `state` NULL and never set,
  so esp_netif skips it. Nothing in the firmware uses PPP; it was on only for the layout.

Not checked: whether the border agent's UDP port answers on a VLAN without `thread-backbone` (section 9). Checked
on a board (section 9): lwIP's DHCPv6 client cannot share port 546 with prefix delegation; RDNSS with a filter in
the callback works per interface next to prefix delegation; with PPP off the DHCPv6 build option no longer stops
the border router, and lwIP's client works while prefix delegation is disabled.

## 3. Approaches

1. **One flag on the management interface** ("REST on mgmt"), mDNS unchanged. Smallest. Home Assistant gets REST, but
   its Thread panel never lists the board, and the next request of this kind needs another flag.
2. **Keep `mgmt` and `thread_bb`, add role flags to each.** Same expressive power as a list while there are two
   VLANs, no schema change. It names the slots after roles they no longer have, and a third VLAN breaks the schema.
3. **A list of VLANs with roles** (chosen by the user, 2026-12-15). One schema for one, two or more VLANs; today's
   two modes become two of its configs. It costs a new JSON shape, which is softened by still accepting the old one
   as input.

Chosen: 3, with the cap at 2 and the old shape accepted, so the first release changes nothing for existing boards.

For keeping records off the wrong VLAN (section 6.3) there are three ways:

- **M1, filter the structured packet.** A generated, patched copy of the mDNS component calls a hook where a packet
  is serialised; the hook removes questions and answers the packet's VLAN may not carry. Exact, but a source patch
  of a managed component, at two places (the dispatcher and the subtype goodbye), and new for this project.
- **M2, filter the bytes.** `--wrap=mdns_priv_if_write`, no source change, one point for every packet; the wrapper
  parses the DNS packet and writes it again without the records that are not allowed. Needs a DNS packet reader and
  writer that handle name compression. The reader is needed anyway for the reflector rule of section 6.3.
- **M3, a second small responder** for VLANs without `thread-backbone`, which are then never registered with the
  library. Duplicates probing, announcing and answering.

Preferred: M2, with M1 as the fallback if rewriting packets turns out to be fragile. A spike settles this before the
stage 2 plan is written (section 8). The spike (2026-12-23, section 9) chose M2.

For IPv6 DNS servers on a VLAN (section 6.5) there were three ways, after the user asked for stateless DHCPv6:

- **lwIP's stateless DHCPv6 client.** No code of our own, but on a board it cannot share UDP port 546 with
  OpenThread's prefix delegation (either one loses). Its build option alone stopped the border router at boot
  (`struct netif` layout); with PPP off as well it does not (spike 3, section 9), so it can run while prefix
  delegation is disabled: on a board without Thread, or with another routing method.
- **A small information-request client of our own** that shares port 546 with prefix delegation by interface. Keeps
  DHCPv6, costs a DHCPv6 client and a port-sharing scheme with OpenThread's socket.
- **DNS servers from router advertisements (RDNSS)**, lwIP's handling with a per-VLAN filter in the DNS callback. No
  port, no DHCPv6; works only where a router advertises RDNSS (the rig's LAN router does).

Chosen: RDNSS (user, 2026-12-20, after the spike showed the DHCPv6 collision; a second spike showed the filter
working on a board). On 2026-12-21 the user set the modes: `off`, `static`, and `slaac`, where RDNSS is part of
`slaac` rather than a separate switch. Router-advertised servers go after the IPv4 ones (spike 4 showed a server
from another source pushing out the IPv4 lease's server; section 6.5).

## 4. Model

**Roles**

| Role | What the VLAN carries |
|---|---|
| `admin` | web UI and static files, `/device/*`, metrics, the console and log WebSockets, Thread REST reads (the pages need them), trial confirm |
| `thread-mgmt` | managing the Thread network: the Thread REST API, reads and writes (Home Assistant), and the `_meshcop._udp` announcement (stage 2) |
| `thread-backbone` | the OpenThread backbone: router advertisements and ND, DHCPv6-PD, NAT64 egress, multicast forwarding, TREL, the SRP advertising proxy, BGP and the routing features, the IPv4 default route |
| `rcp-proxy` | the RCP proxy: its TCP listen clients, UDP sources and connect targets |
| `usb-ip` | the USB/IP server (TCP 3240) |
| `zigbee` | the Zigbee coordinator's WebSocket for ZHA (`ws://<board>/zigbee`) |

`rcp-proxy`, `usb-ip` and `zigbee` only say where the service may be reached. Whether it runs is still its own
setting (for Zigbee: a radio in `ziggurat` mode).

**Rules** (a config that breaks one is refused with the field named)

- 1 to `NETCFG_VLANS_MAX` (2) VLANs.
- Exactly one VLAN has `thread-backbone`.
- At least one VLAN has `admin`.
- Every VLAN has at least one role.
- A config with one VLAN has all six roles. (This keeps today's single mode, where nothing is checked, as the only
  one-VLAN config.)
- VLAN IDs are 1..4094 and distinct; at most one VLAN is untagged. Static IPv4 rules as today.
- IPv6 mode is `slaac`, `static` or `off`. `static` needs one address that is a global or unique-local unicast
  address.
- The VLAN with `thread-backbone` has IPv6 mode `slaac`. `off` there would stop the border router (the user,
  2026-12-21: "off" is not offered where Thread is used). `static` there is the author's call: the border router's
  own addresses, TREL and NAT64 on the backbone were only ever run with advertised addresses; it can be relaxed
  after an on-board check. A one-VLAN config is therefore always `slaac`.

`rcp-proxy`, `usb-ip` and `zigbee` may be on both VLANs, on one, or (with two VLANs) on none.

**Today's modes as configs**

| Today | VLANs and roles |
|---|---|
| single | one VLAN: all six |
| split | `mgmt`: `admin`, `rcp-proxy`, `usb-ip`, `zigbee`; `thread_bb`: `thread-mgmt`, `thread-backbone`, `rcp-proxy` |
| issue 83 | first VLAN: `admin`, `thread-mgmt` (and `rcp-proxy`, `usb-ip`, `zigbee` if wanted); second VLAN: `thread-backbone` |

**Policy by role** (replaces the mode and side table)

| Service (`netcfg_service_t`) | Allowed on a VLAN that has |
|---|---|
| GUI, DEVICE_API | `admin` |
| REST_READ | `admin` or `thread-mgmt` |
| REST_WRITE | `thread-mgmt` |
| RCP_PROXY | `rcp-proxy` |
| USBIP | `usb-ip` |
| ZIGBEE (new: the `/zigbee` WebSocket, gated as DEVICE_API today) | `zigbee` |
| trial confirm | `admin` |

The mesh, as today: an HTTP request addressed to a mesh address gets the roles of the backbone VLAN; a non-HTTP
connection on the mesh (RCP proxy, USB/IP) is refused. So with today's two configs Thread devices reach what they
reach today, and in issue 83's config (the backbone VLAN without `thread-mgmt`) they get 403. A request whose
interface is not found is allowed only in a one-VLAN config, as today.

Every combination the rules allow is valid, also a backbone VLAN with `admin` next to a VLAN with only `thread-mgmt`.

**Interface names.** A name is derived, not stored: the only VLAN is `eth`; with two, the backbone VLAN is
`thread_bb` and the other one `mgmt`, whatever its roles. `dhcp_iface` and the USB/IP `iface` keep saying `single`
for the only VLAN. Every place that shows a name today keeps its value. (Author's call: `mgmt` is then the name of
"the other VLAN", also when it has no `admin`. A third VLAN needs a naming rule, section 9.)

## 5. Config and API contract

**Shape** (stored in NVS, returned by `GET /device/network` as `active` and `trial`, accepted by `PUT`):

```
{ "vlans": [ { "vlan": 0 | 1..4094,
               "ipv4": { "dhcp": true } | { "dhcp": false, "addr", "mask", "gw", "dns" },
               "ipv6": { "mode": "slaac" | "off" } | { "mode": "static", "addr" },
               "roles": [ "admin" | "thread-mgmt" | "thread-backbone" | "rcp-proxy" | "usb-ip" | "zigbee", ... ] } ],
  "trel": true | false }
```

- The JSON key is `roles`, not `services`: `netcfg_service_t` already names what a request asks for (GUI,
  REST_WRITE, ...), and one word for both would mislead. (Author's call.)
- The order of `vlans` is kept and has no meaning. `roles` is a set: order is ignored, a repeated or unknown role is
  refused.
- `ipv6` is optional. Without it the VLAN is `slaac`: today's addresses, plus, on the VLAN with `thread-backbone`, a
  router-advertised DNS server as a fallback after the IPv4 ones (section 6.5; 2026-12-23, stage 3 plan review). A
  static address has no prefix length (Author's call: lwIP has none per address, so a field for it would promise
  something the board does not do).
- **Static address rule:** `2000::/3` or `fc00::/7`, with an interface ID (the low 64 bits) that is not zero. That also
  refuses IPv4-mapped and site-local addresses, the discard prefix and the subnet-router anycast address. 6to4 and
  Teredo addresses are inside `2000::/3` and are accepted (2026-12-24, stage 3 plan review).
- **Address text:** hex groups with at most one `::`, which stands for one or more zero groups; no zone (`%`), prefix
  length, brackets, dotted IPv4 tail or spaces. Output is the RFC 5952 form: lower case, the longest run of two or
  more zero groups compressed, the first one on a tie. The page is more forgiving: it trims spaces and takes off a
  trailing `/64` before it checks the text (2026-12-24, stage 3 plan review).
- **Old shape as input.** A body or a stored text with `mode` and without `vlans` is read as today and mapped by the
  table in section 4, every VLAN with the default `ipv6`. A body with both `mode` and `vlans` is refused. API output is always the new shape.
- **Stored text.** A config that today's shape can express (one VLAN; or two with exactly today's split roles; in
  both cases every `ipv6` at its default) is stored in today's shape, any other in the new shape. A downgrade to released firmware therefore keeps the network
  config of every board that does not use the new roles; a board that does falls back to the defaults after a
  downgrade (release note). (Author's call: the alternative, always storing the new shape, is simpler but locks a
  downgraded board on a tagged-only port out until `net reset` on the console.)
- `GET /device/network`: `mode` stays, derived (`single` for one VLAN, `split` for more); `active` and `trial` are in
  the new shape (a reader of `active.mgmt` breaks: this is the one breaking change, to be named in the release
  notes); each entry of `interfaces` gains `roles`.
- `GET /device/network` gains `dns_servers`: the board's DNS servers, 3 entries in the order they are asked, each an
  address text or `null`. Slots 0 and 1 are the IPv4 servers (lease or static config), slot 2 the advertised one
  (section 6.5) (2026-12-24, stage 3 plan review).
- `PUT /device/network`: 400 `invalid_config` with `detail` naming the field, new values such as `vlans`,
  `vlans[1].roles`, `vlans[1].vlan`, `vlans[1].ipv6.addr`. A change of roles or of `ipv6` goes through the trial
  like any interface change. A body that
  differs only in `trel` is applied at once, as today.
- `POST /device/network/confirm`: accepted on a VLAN with `admin`; 403 `wrong_interface` elsewhere.
- `GET /device/names`: `mode` stays, derived as above. `http_advert_available` is true when the backbone VLAN has
  `admin` (the only place the advert is published, section 6.3), which replaces "false in split mode" and gives the
  same answer for today's two configs.
- Console: `net show` prints the list with roles; `net reset` is unchanged (one untagged VLAN, DHCP, all roles).
- Console of the test build only: `net_lookup <name>` looks the name up through lwIP's resolver and prints
  `net_lookup <name>: <address>` or `net_lookup <name>: failed (<lwIP error>)`. It gives up after 20 s. The on-board
  tests use it (2026-12-24, stage 3 plan review).

**C contract** (`netcfg_config.h`, `netcfg_policy.h`; names per `STYLEGUIDE.md`, prefix `netcfg_`):

- `netcfg_roles_t`: a bit set of `NETCFG_ROLE_ADMIN`, `NETCFG_ROLE_THREAD_MGMT`, `NETCFG_ROLE_THREAD_BACKBONE`,
  `NETCFG_ROLE_RCP_PROXY`, `NETCFG_ROLE_USB_IP`, `NETCFG_ROLE_ZIGBEE`.
- `netcfg_service_t` gains `NETCFG_SVC_ZIGBEE`.
- `netcfg_vlan_cfg_t`: today's `netcfg_iface_cfg_t` plus `roles` and `ip6`.
- `netcfg_ip6_mode_t`: `NETCFG_IP6_SLAAC`, `NETCFG_IP6_STATIC`, `NETCFG_IP6_OFF`. `netcfg_ip6_cfg_t`: `mode`,
  `addr`.
- `int netcfg_dns_target_slot(bool is_ipv4, bool removal, int slot, bool from_backbone, bool last_slot_ipv4)`: the
  pure decision of the DNS callback (section 6.5). Returns the slot to write, or -1 to drop the write. `slot` is
  lwIP's slot (for RDNSS the server's position in the advertisement, for a removal the slot that holds it);
  `from_backbone` says that the write comes from the interface of the VLAN with `thread-backbone`;
  `last_slot_ipv4` says whether the last slot holds an IPv4 server now (2026-12-23, stage 3 plan review).
- `netcfg_config_t`: `vlans[NETCFG_VLANS_MAX]`, `count`, `trel`. `netcfg_mode_t` and `netcfg_side_t` go away;
  `netcfg_running_mode()` is replaced by `netcfg_vlan_count()` and the lookups below.
- `bool netcfg_policy_allows(netcfg_roles_t vlan_roles, netcfg_service_t svc)`.
- `bool netcfg_policy_conn_allowed(bool one_vlan, bool found, netcfg_roles_t vlan_roles, bool on_mesh, netcfg_service_t svc)`.
- `bool netcfg_confirm_allowed(netcfg_roles_t vlan_roles)`.
- `const char *netcfg_vlan_name(const netcfg_config_t *cfg, size_t index)`.
- `netcfg_backbone_netif()` stays. `netcfg_mgmt_netif()` is replaced by two lookups, because its callers mean two
  different things: `netcfg_other_netif()`, the VLAN without `thread-backbone` (NULL with one VLAN; for `timesync`
  and `routing`), and `netcfg_admin_netif()`, the VLAN with `admin`, and when both have it the one without
  `thread-backbone` (for `device_api`). Neither depends on the order of `vlans`.
- The isolation functions keep their logic; their `mgmt` parameters are renamed to say "a VLAN without
  `thread-backbone`".

## 6. Runtime

### 6.1 HTTP and sockets

`netcfg_request_allowed`, `netcfg_socket_allowed` and the peer checks find the VLAN of the request as today (local
address, or the route to the peer) and ask the policy with that VLAN's roles. The 403 body and the log lines stay.

### 6.2 Isolation

Every rule of spec 5.13 that says `mgmt` now says "a VLAN without `thread-backbone`":

- no packet is forwarded into or out of it; it carries only traffic to and from the board itself;
- a packet with one of its addresses as source leaves through it; no other source ever does;
- TREL's UDP port is dropped on it.

The default interface is the backbone VLAN. With one VLAN nothing is installed, as today.

### 6.3 mDNS per VLAN (stage 2)

mDNS runs on a VLAN that has `thread-backbone` or `thread-mgmt`. A VLAN with neither (only `admin`, `rcp-proxy`,
`usb-ip` or `zigbee`) is never registered, exactly like `mgmt` today, so a board with today's split config behaves the same
after stage 2.

| Record | Carried on a VLAN that has |
|---|---|
| hostname A and AAAA (the VLAN's own addresses) | `thread-backbone` or `thread-mgmt` |
| `_meshcop._udp` | `thread-mgmt` |
| web UI advert `_http._tcp` (when the setting is on) | `thread-backbone` and `admin` |
| everything else: `_trel._udp`, delegated hosts and services of the SRP advertising proxy, any future service | `thread-backbone` |

Unknown records fall under "everything else", so a new service is backbone-only until this table says otherwise.

`_meshcop._udp` belongs to `thread-mgmt` alone (the user's decision, 2026-12-18). A backbone VLAN without
`thread-mgmt` does not announce it: in issue 83's config the border agent is announced only where Home Assistant
is, and nothing on the Thread VLAN finds it by mDNS. Today's two configs have both roles on the same VLAN, so they
announce it where they do today.

On a VLAN without `thread-backbone` the board only answers and announces:

- outgoing: a question or answer for a record the VLAN may not carry is removed from the packet; a packet left empty
  is not sent. This covers announcements, answers, probes, goodbyes and the queries of browsers (TREL peer
  discovery, the mesh scan);
- incoming: queries are handled, responses are dropped before the library sees them (in the existing `udp_recv`
  filter), so nothing is ever learned from such a VLAN: no TREL peers, no scan results, no cache entries.

Consequence, accepted: on a VLAN without `thread-backbone` a name conflict with another host is not noticed.

**Reflectors.** The board now announces its hostname on two VLANs with different addresses. A gateway that reflects
mDNS between them can deliver one VLAN's record on the other, either with the board's source address (the existing
own-announcement rule drops it) or re-sent from the gateway's own address (nothing drops it today, and the library
would rename the host). New rule: a received A or AAAA record for the board's own hostname whose address belongs to
another VLAN of the board is not a conflict and is ignored. The board must never rename itself because of a
reflector between two of its VLANs. The rule holds for every section of every packet, queries included: the rig's
gateway also re-sends the board's name probes (a question with the proposed addresses as authority records), and
those silenced the backbone VLAN in the spike (section 9).

The decisions are pure functions in `netcfg` (which record class, which roles; whose address); the mechanism is M2
or M1 of section 3.

Not in this design: hostname answers or the web UI advert on a VLAN with only `admin`. They would remove the "open the
page by its address in split mode" limitation, but they change what today's split boards send, so they need their
own decision.

### 6.4 Other components

- `br_core`, `routing`: take the backbone VLAN as today. `routing/task.c` also reads the management netif (to leave
  its prefixes out); it uses `netcfg_other_netif()`.
- `timesync`: its lease candidates are all VLANs, as today (`netcfg_backbone_netif()` and `netcfg_other_netif()`).
- `usbip`: listens as today, accepted on VLANs with `usb-ip`. Its status `iface` keeps today's values for today's
  configs (`single`, `mgmt`); what it says with `usb-ip` on both VLANs or on none is left to the builder.
- `rcp_proxy`: its checks (`netcfg_socket_allowed`, `netcfg_peer_allowed`, `netcfg_peer_check`) are unchanged
  callers; a listener or target on a VLAN without `rcp-proxy` is refused with today's log line.
- `zigbee`: the WebSocket handshake (`zigbee/ws.c`) asks for `NETCFG_SVC_ZIGBEE` instead of the device API. The
  web UI's ZHA address (the Overview panel's "URL for ZHA", the Zigbee page) must be one of a VLAN with `zigbee`;
  when no VLAN has the role it says so instead of showing an address that answers 403 (section 7).
- `netnames`: `http_advert_available` as in section 5.
- `device_api.c` (the address it reports from the management netif): `netcfg_admin_netif()`.

### 6.5 IPv6 per VLAN (stage 3)

| Mode | Addresses of the VLAN | Router advertisements | DNS servers from them |
|---|---|---|---|
| `slaac` (default) | link-local, and one per advertised prefix (as today) | processed | on the VLAN with `thread-backbone` only, after the IPv4 ones (2026-12-23, stage 3 plan review) |
| `static` | link-local and the configured address; advertised prefixes give no address | processed | no |
| `off` | none, not even link-local | ignored | no |

- **`slaac` and `static`.** Routers and on-link prefixes are learned from router advertisements. A `static` VLAN
  therefore still reaches other networks when a router advertises there. It answers hosts in its own /64 directly,
  with or without a router; a connection the board opens itself leaves by the backbone, also to a host in that /64
  (section 2). mDNS and neighbour discovery use the link-local address, as today (2026-12-23, stage 3 plan review).
- **`static`, duplicate address detection.** The address is added on every link-up and stays tentative until
  detection passes. An address another host already has is not used and is then missing from `interfaces[].ipv6`. The
  address is not added either, with an error in the log, when another interface of the board has an address in its /64
  at that moment (2026-12-24, stage 3 plan review).
- **`off`.** The VLAN has no IPv6 address, every IPv6 packet received on it is dropped (router advertisements
  included, so it learns no router, prefix or DNS server), and no IPv6 packet leaves through it. IPv4 is unchanged.
  On a VLAN that runs mDNS (stage 2, `thread-mgmt`) mDNS is IPv4 only there. Only a VLAN without `thread-backbone`
  can be `off` (section 4).
- **DNS servers.** The build gains `CONFIG_LWIP_IPV6_RDNSS_MAX_DNS_SERVERS=2` (any value above 0 switches lwIP's
  handling on) and `CONFIG_LWIP_DNS_SETSERVER_WITH_NETIF=y`. `netcfg` registers the one DNS callback at start,
  before the first interface comes up, and writes what `netcfg_dns_target_slot` says:
  - an IPv4 server (the DHCP lease) goes into its slot unchanged, as today;
  - the first server of a router advertisement received on the VLAN with `thread-backbone` goes into the last slot
    (slot 2 of 3), unless that slot holds an IPv4 server; further servers of the advertisement are dropped;
  - a removal (lifetime 0) from that VLAN clears the last slot only; a removal of any other slot is dropped;
  - anything from another interface is dropped;
  - the last slot is emptied when the backbone's link goes down and when the interfaces are destroyed, if it holds an
    advertised server (2026-12-23, stage 3 plan review).

  The IPv4 servers therefore stay first, and the router-advertised server is a fallback that lwIP's resolver asks
  when they do not answer or when there are none, and also after both of two IPv4 servers deny a name (section 2).
  Any host on the backbone's network can set it, and it stays until the link drops or the board restarts. A server
  advertised or removed on the other VLAN never touches it (2026-12-23, stage 3 plan review). OpenThread's resolver,
  which forwards the lookups of Thread devices, works differently: it asks every server it is given at once and the
  first answer wins (seen on p4-otbr-a, 2026-12-24). So `netcfg` wraps the function it reads the slots with
  (`esp_netif_get_dns_info`) and answers "empty" for an advertised server in the last slot while there is an IPv4
  server (`netcfg_dns_hidden_fallback`). Thread devices therefore get no fallback when the IPv4 servers do not
  answer (2026-12-24, stage 3 PR review). (Author's call: the slot layout. It keeps today's DNS behaviour for a
  board that keeps its stored config, apart from the added fallback, and avoids what spikes 1 and 4 saw, a second
  source pushing out the IPv4 lease's server.) The callback runs in lwIP's thread and looks up the VLAN by interface
  without a lock (Author's call: a per-interface flag set when the interface is created, which a change of `ipv6`
  does anyway through the trial restart).
- **Roles by the peer's address** (USB/IP, RCP proxy). lwIP's route lookup without a source answers "backbone" for a
  host in the other VLAN's /64. For the client of an accepted TCP connection `netcfg` therefore first asks whether that
  /64 is only the other VLAN's (`netcfg_client_allowed`). Not for a UDP source, which any host of the backbone's
  network can forge, nor for a connect target: the board's packets to both leave by the backbone, whose roles decide.
  So the RCP proxy over UDP does not work over IPv6 there. A client further away, behind a router, is judged by
  the backbone's roles too (2026-12-24, stage 3 PR review).
- **Known limit: lwIP's router table.** It has 3 entries for all interfaces, any router advertisement takes a free one,
  and with none free the whole advertisement of a further router is ignored (`nd6.c`), prefixes and DNS server
  included. A host on a `slaac` or `static` VLAN without `thread-backbone` can so keep out a backbone router that comes
  later, after a boot or a link change. A limit per VLAN would break homes with several border routers that advertise,
  so there is none; `off` closes it for that VLAN (2026-12-24, stage 3 PR review).
- A change of `ipv6` restarts into a trial like any interface change (Author's call: the interface flag is set when
  the interface is created, and a static address or `off` that cuts off the admin's browser must be revertible).
- `GET /device/network`: `interfaces[]` keeps listing the addresses the VLAN really has; the mode is in `active`, and
  the DNS slots are in `dns_servers` (section 5) (2026-12-24, stage 3 plan review).

## 7. Web UI

The web UI is `p4/web` (the redesign, merged 2026-12-18; TSX, conventions in `STYLEGUIDE.md`). Stage 1 builds the
role matrix there and adapts every page that assumes today's two modes (the user, 2026-12-21). The top of the
Ethernet page (`p4/web/src/pages/ethernet/`: `setup_section.tsx`, `interface_card.tsx`, `review_card.tsx`,
`logic.ts`, `network_state.ts`) is rebuilt around the list; the direction was agreed on a sketch on 2026-12-18 (the
role matrix). The setup choice between single and split goes away. The sections below (TREL, mDNS, hostname, time)
and the trial banner stay, adapted to the new shape.

**Other pages that read the network config** (stage 1):

- `api/types.ts`: `DeviceNetwork.active` and `trial` in the new shape, `interfaces[].roles`.
- The Home Assistant section (`pages/network/logic.ts`, `haFacts`): the address to give Home Assistant is one of a
  VLAN with `thread-mgmt`, not the backbone VLAN's.
- The ZHA address (`pages/overview/logic.ts`, "URL for ZHA"; the Zigbee page): an address of a VLAN with `zigbee`,
  or a note that no network carries Zigbee (section 6.4).
- The split-mode texts of the names section (`names_section.tsx`) and the interface names of the time section
  (`time_logic.ts`).
- Any other page that branches on `mode` or on the names `mgmt` / `thread_bb` (the builder greps `p4/web/src`).

**Networks.** One card per VLAN: its tag ("Untagged" or "VLAN 20"), link state, IPv4 with its source, IPv6, and a
one-line summary of what it carries. Each card has Edit; the second one also Remove. "Add network" is offered while
there is one network, and is disabled with the reason at the cap.

**Network editor.** Tagging (untagged or tagged with a VLAN ID) and IPv4 (DHCP, or static with address and prefix
length, gateway, DNS), as today's editor. From stage 3 also IPv6: "Automatic (SLAAC + RDNSS)", Static (one address
field) or Off. On the network with the Thread backbone only Automatic can be chosen, and the editor says why. It also
says why a choice is not possible (the other network is untagged, the ID is taken). A new network starts with no roles.

**Live rows of a card (stage 3).** The IPv6 row has one address per line, each selectable by itself, then the mode
("automatic", "static" or "off") on its own line, and "none yet" in place of the addresses when there are none. A
configured address that the board does not have follows on a line of its own, "(<address> not in use)". The card of the
network with the Thread backbone also has a "DNS servers" row: the filled slots of `dns_servers` in order, the
advertised one marked "(from the router's advertisements)", or "none" (2026-12-24, stage 3 plan review).

**What each network carries.** One matrix under the cards: the six roles are rows, the networks are columns.

```
                                              Untagged   VLAN 20
Admin               web UI, device API           [x]       [ ]
Thread management   REST API, border agent       [x]       [ ]
Thread backbone     routing, TREL, discovery     ( )       (o)
RCP proxy                                        [ ]       [ ]
USB/IP                                           [x]       [ ]
Zigbee              ZHA connection               [x]       [ ]
```

- Thread backbone is a radio button, so exactly one network has it. The other five are checkboxes.
- With one network there is no matrix: the card says it carries everything.
- The rules are checked as the user edits, with the API's meaning in plain words: no network carries Admin; a
  network carries nothing. While a rule is broken, apply is disabled.
- When the last network with Zigbee, USB/IP or the RCP proxy loses the role while that service is in use, the page
  says so in the review (it does not block).

**Apply.** A bar counts the changes that are not applied and has Discard and "Review and apply". The review is
today's: a table of each setting now and after apply, the tick that the switch port carries the tagged VLANs, and
the trial text, which names the address of a network with Admin to open afterwards. It adds one warning when the
Thread backbone moves to another network.

The agreed sketch is `docs/superpowers/specs/2026-12-18-vlan-roles-mockup.html` (four states; the matrix is live).
It is ported to `p4/web`'s own components and styles, not copied. Tests: Vitest for the page logic, the e2e suite
(`p4/web/e2e/`) for the matrix and the review, and `docs_shots.spec.ts` regenerates the Ethernet screenshots in
`docs/images/`.

## 8. Stages

Each stage is its own plan, PR and on-board pass.

1. **Roles.** Schema, old-shape input, policy by role, isolation by role, names, API, console, the `p4/web` pages of
   section 7, docs. mDNS stays where it is today: on the backbone VLAN only, with every record (`_meshcop._udp` too, whatever
   the roles; stage 2 moves it). After this stage issue 83's REST half works: Home Assistant is set up by URL on a
   VLAN with `thread-mgmt`.
2. **mDNS per VLAN.** A spike first (M2 or M1; does the border agent port answer off the backbone; how the rig's
   gateway reflects), then section 6.3. After this stage Home Assistant's Thread panel lists the board from a VLAN
   with `thread-mgmt`.

3. **IPv6 per VLAN.** Section 6.5: the `ipv6` key, its rules, the build options and the DNS callback, the editor
   fields. It does not depend on stage 2. (Author's call to keep it out of stage 1: the key is
   optional, so adding it later changes nothing for a stage 1 config, and stage 1 stays an on-board pass about
   roles only.)

The anti-goal "no behaviour change for a board that keeps its stored config" holds for every stage, with one
addition in stage 3: a router-advertised DNS server as a fallback after the IPv4 ones (section 6.5).

`CONFIG_MDNS_MAX_INTERFACES` stays 2; it must equal `NETCFG_VLANS_MAX` (a test guards it, next to
`tools/tests/test_mdns_config.py`).

## 9. Open points and risks

- **Border agent off the backbone.** `_meshcop._udp` on a `thread-mgmt` VLAN points at a port that may only answer
  on the backbone. Home Assistant does not use the port; a phone commissioner on that VLAN would. Stage 2's spike measures
  it. If it does not answer, the record is still announced and the docs say what works there. On a backbone VLAN
  without `thread-mgmt` the port is not filtered (section 1); the docs say that the role keeps HTTP management off
  the Thread VLAN, not commissioning.
- **Rewriting mDNS packets** (M2) must keep every packet valid, also with compressed names that point into a removed
  record. Fallback M1, which is a source patch of a managed component and new for this project.
- **mDNS spike** (on p4-otbr-a, 2026-12-23; throwaway branch `spike/vlan-mdns-per-vlan` on top of stage 1; VLAN 10
  with `admin` and `thread-mgmt`, VLAN 20 with `thread-backbone`; a listener in a container on each VLAN asking for
  the hostname, `_meshcop._udp`, `_trel._udp`, `_http._tcp` and the service list every 3 s).
  - *M2 works.* `--wrap=mdns_priv_if_write` saw every outgoing packet. Rewritten with all names written out in full
    (no compression), every packet the listeners got from the board parsed (about 200 in 90 s on VLAN 10, none
    malformed). VLAN 10 carried the hostname with VLAN 10's addresses, `_meshcop._udp` and its entry in the service
    list, nothing else; question-only packets of the board's own browsers were left empty and not sent. Packets grow
    without compression (198 to 250 bytes, 386 to 564).
  - *The wrapper runs with the library's lock held.* Calling `mdns_hostname_get` from it deadlocked the mDNS task;
    the OpenThread lock got stuck behind it and the supervisor rebooted the board every 160 s. The wrapper may call
    no public function of the library; the spike read the hostname through the lock-free
    `mdns_priv_get_global_hostname`.
  - *The rig's gateway reflects everything both ways* between VLAN 10 and 20, queries and answers, re-sent from its
    own address on the other VLAN (`fdaa:10::`, `2a06:9801:c7:aa20::1`), never from the board's. With both VLANs
    registered and no further rule, the backbone VLAN stopped sending 15 s after boot and stayed silent (no rename,
    interfaces still enabled). Dropping reflected answers alone did not help; dropping reflected queries too did:
    both VLANs then answered for the whole run and the hostname stayed. So the reflector rule must cover the
    board's reflected name probes (section 6.3). The spike dropped whole packets; the design removes the record.
  - *A reflector undoes the filter from outside:* the gateway re-sent the backbone VLAN's `_trel._udp` and hostname
    records onto VLAN 10. The board cannot prevent that; the docs say so.
  - *The border agent answers only on the backbone VLAN.* A DTLS ClientHello to its port (49154) got a reply on
    VLAN 20 and none on VLAN 10. `_meshcop._udp` on a `thread-mgmt` VLAN without the backbone therefore lists the
    board (Home Assistant's Thread panel) but a commissioner on that VLAN cannot connect. As decided above: the
    record is still announced and the docs say what works there.
  - Not measured: a backbone VLAN without `thread-mgmt` (the filter then removes `_meshcop._udp` there), goodbyes,
    packets near the size limit, a run longer than a few minutes.
- **Old-shape `PUT` after roles were changed** resets the roles to today's table. That is what the body says, and it
  goes through the trial, but a script written for today's API silently undoes a roles change.
- **Why not DHCPv6** (spike 1 on p4-otbr-a, 2026-12-20, split mode, backbone on VLAN 49, lwIP's client started from
  a throwaway console command). lwIP's stateless client and OpenThread's prefix delegation client both want UDP port
  546, and the second one fails silently: with OpenThread first, lwIP's client sends from a random port and never
  sees a reply; with lwIP first, prefix delegation never gets a prefix. Which VLAN lwIP's client runs on does not
  matter. Besides, `CONFIG_LWIP_IPV6_DHCP6=y` alone (client never started) booted both spike builds with
  OpenThread's infrastructure interface on index 7 (no such interface) and not running, until `ot br init 3 1` by
  hand; the same tree without the option booted normally (cause found in spike 3). On its own the
  client worked on both VLANs, sent a new request on every router advertisement with the "other configuration"
  flag, and sent no client identifier.
- **DHCPv6 ABI spike** (spike 3 on p4-otbr-a, 2026-12-20, same setup, build `20261220T193800Z-7f6a942-dirty`:
  `CONFIG_LWIP_IPV6_DHCP6=y`, `CONFIG_LWIP_PPP_SUPPORT` off, spike 1's console command). Cause of spike 1's index 7:
  the `struct netif` layout (section 2). On the board: infrastructure interface 3 and running, border router
  running, router, prefix delegation running; the NAT64 interface's name reads `nt4` (garbage in spike 1, the same
  shifted offset). `ot br pd disable` freed port 546; lwIP's client on the untagged VLAN then sent from 546 and took
  the server (`fd00:53::61`). Client off, `ot br pd enable`: prefix delegation bound 546 on the backbone again and
  ran. Web UI, REST API and IPv4 worked with PPP off.
- **DHCPv6 on-board pass** (spike 4 on nano-db-a, 2026-12-21: NANO-WIFI6-DB, P4 v3.2, C5 radio, single mode
  untagged; the spike 3 changes rebased on master 5a68d2a5, build `20261221T015829Z-5a68d2a-dirty`; the offset probe
  gives the same 564-byte `struct netif` for this target and for the default one). On-board suite, 16 files without
  the jumper, peer, radio firmware and OTA tests: 137 passed, 15 failed, 8 errors, none from the build options. The
  failures: `test_zigbee` addresses the radio as `builtin-c6` (404 on a C5 board), `test_console` expects a Thread
  role after earlier tests erased NVS, and `test_ha_compat` / `test_network_page` see the restored dataset with its
  channel TLV moved. mDNS tests (`test_names`, `test_br_boot`) passed. Radio channel `off` and a reboot, so
  OpenThread never started (`NO_RADIO`, no Thread or NAT64 interface, nothing on port 546): lwIP's client on `en1`
  sent INFORMATION-REQUESTs from 546 and took `fd00:53::61`, and mDNS answered the board's name with its IPv4 and
  IPv6 addresses. The DHCPv6 server landed in `dns[0]` and replaced the DHCPv4 server (192.168.5.20), the same as in
  spike 1: the design has to place DHCPv6 servers after the IPv4 ones. Radio back on Thread: a 30-minute idle run
  with no reboot or failed poll, internal heap steady (about 146 KB free, lowest 131.6 KB), router, prefix
  delegation running. Not checked: a run longer than 30 minutes, the board's own name lookups with only an IPv6 DNS
  server, the split-mode and Thread-peer tests (p4-otbr-a was busy).
- **RDNSS spike** (spike 2 on p4-otbr-a, 2026-12-20, same setup; the two build options of section 6.5 and a
  throwaway callback that logs and filters by interface index). The border router booted normally (infrastructure
  interface 3, running, prefix delegation running). Advertisements sent to the board's link-local address only: on
  the untagged VLAN the server was written to slot 0; on VLAN 49 with the filter set to deny, every write was
  dropped and the list stayed as it was; allowed, two servers went to slots 0 and 1; lifetime 0 removed one. With
  prefix delegation on VLAN 49 and RDNSS advertisements at the same time, a /56 was delegated and published as the
  OMR prefix, and the server was written. During the run the callback saw no write from the mesh or NAT64 interfaces.
- **RDNSS limits** (lwIP): advertised lifetimes are ignored except 0, so a router that stops advertising leaves its
  server in place until the link drops, the board restarts or another advertisement overwrites it; only one advertised
  server is kept (the last slot), and only one advertised on the backbone's network is taken; any on-link host there
  can set it. There is no case of a lease with three IPv4 servers: lwIP's DHCPv4 client never writes the last slot.
  A backbone router that does not advertise RDNSS gives no IPv6 DNS server at all (2026-12-23, stage 3 plan review). Accepted for stage 3; a real choice is part of the DNS and NTP question
  below. Checked on a board on 2026-12-24: the slot layout of section 6.5, lookups when only the advertised
  server is set, and `off`.
- **DHCPv6 later.** If wanted, it fits as a fourth mode (stateless, on a VLAN while prefix delegation is off) with
  the build changes of spikes 3 and 4 (DHCPv6 on, PPP off, the offset probe on every lwIP option change) and its
  servers placed like the advertised ones.
- **Rig note for the tests:** the first advertisement a fresh macvlan container sends can be lost while its own
  link-local address is still tentative; send several. Send them to the board's link-local address, never to all
  nodes: spike 1 once answered another host on the LAN with a test DNS server.
- **A static address** answers hosts in its /64 directly, with or without a router; other networks reach it only
  through a router that advertises on that VLAN. No static gateway exists to make up for a VLAN with no router
  advertisements at all (non-goal). The /64 must not be one used on another network: the check at link-up does not see
  the backbone's advertised prefix yet (2026-12-23, stage 3 plan review).
- **Before `NETCFG_VLANS_MAX` goes to 3:** a naming rule for further VLANs; which lease gives DNS and NTP servers;
  the mDNS interface cap and the sizes in `mdns_filter.c`; the identical link-local address on three netifs seen on
  a board; the Docker VLAN rig and `test_vlan.py`; internal RAM per netif measured.

## 10. Behaviour (BDD skeleton)

Tests come from this, one per effect: the pure parts in `p4/components/netcfg/test_host/`, HTTP and hardware effects
in the pytest suites (`test_vlan.py`). Stage 2 parts are marked.

```
netcfg_validate
    one VLAN with all six roles
        - returns ESP_OK
    one VLAN missing any role
        - returns ESP_ERR_INVALID_ARG, bad field "vlans[0].roles"
    two VLANs, exactly one thread-backbone, at least one admin, none empty
        - returns ESP_OK
    two VLANs, rcp-proxy, usb-ip or zigbee on both, on one, or on none
        - returns ESP_OK
    no VLAN, or more than NETCFG_VLANS_MAX
        - returns ESP_ERR_INVALID_ARG, bad field "vlans"
    no thread-backbone, or two
        - returns ESP_ERR_INVALID_ARG, bad field "vlans"
    no VLAN with admin
        - returns ESP_ERR_INVALID_ARG, bad field "vlans"
    a VLAN without roles
        - returns ESP_ERR_INVALID_ARG, bad field names that VLAN's roles
    two untagged VLANs, equal IDs, an ID outside 1..4094, a bad static IPv4 field
        - returns ESP_ERR_INVALID_ARG, bad field names that VLAN's field
    (stage 3) IPv6 slaac on any VLAN; static or off on a VLAN without thread-backbone
        - returns ESP_OK
    (stage 3) IPv6 static or off on the VLAN with thread-backbone, also in a one-VLAN config
        - returns ESP_ERR_INVALID_ARG, bad field "vlans[i].ipv6.mode"
    (stage 3) IPv6 static with no address, or a link-local, multicast, loopback or unspecified address
        - returns ESP_ERR_INVALID_ARG, bad field "vlans[i].ipv6.addr"

netcfg_from_json
    new shape
        - fills the VLANs in the given order with their roles
        - roles in any order give the same set
    a repeated or unknown role, roles not an array
        - returns ESP_ERR_INVALID_ARG, bad field names that VLAN's roles
    old shape, mode single
        - gives one VLAN with all six roles and the settings of "single"
    old shape, mode split
        - gives the mgmt settings with admin, rcp-proxy, usb-ip and zigbee
        - gives the thread_bb settings with thread-mgmt, thread-backbone and rcp-proxy
    both "mode" and "vlans"
        - returns ESP_ERR_INVALID_ARG, bad field "vlans"
    no "trel"
        - trel is true
    text longer than the limit
        - is rejected before it is parsed
    (stage 3) a VLAN without "ipv6", and every VLAN of the old shape
        - mode is slaac
    (stage 3) an "ipv6" key inside a section of the old shape (2026-12-23, stage 3 plan review)
        - returns ESP_ERR_INVALID_ARG, bad field the old row's ipv6 name
    (stage 3) "ipv6" with an unknown mode (also "auto", "link-local"), a text that is not an IPv6 address,
              "addr" with mode slaac or off, or an unknown key (also "rdnss")
        - returns ESP_ERR_INVALID_ARG, bad field names that VLAN's ipv6 field

netcfg_dns_target_slot (stage 3) (2026-12-23, stage 3 plan review)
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

netcfg_to_json (API output)
    any valid config
        - writes the new shape only
        - netcfg_from_json of the result equals the config

stored text
    one VLAN, or two VLANs with exactly today's split roles
        - is in today's shape, which released firmware reads to the same settings
    (stage 3) the same, but a VLAN's ipv6 is static or off
        - is in the new shape
    any other config
        - is in the new shape
    either
        - netcfg_from_json of the stored text equals the config

netcfg_vlan_name
    one VLAN
        - "eth"
    two VLANs
        - "thread_bb" for the VLAN with thread-backbone, "mgmt" for the other, whatever its roles

netcfg_other_netif, netcfg_admin_netif
    one VLAN
        - other is NULL, admin is that VLAN
    two VLANs, only one with admin
        - other is the VLAN without thread-backbone, admin is the VLAN with admin
    two VLANs, both with admin
        - admin is the VLAN without thread-backbone, in either order of the list

netcfg_policy_allows
    VLAN with admin only
        - allows GUI, DEVICE_API, REST_READ
        - refuses REST_WRITE, RCP_PROXY, USBIP, ZIGBEE
    VLAN with thread-mgmt only
        - allows REST_READ, REST_WRITE
        - refuses GUI, DEVICE_API, RCP_PROXY, USBIP, ZIGBEE
    VLAN with zigbee only
        - allows ZIGBEE, refuses every other service
    VLAN with thread-backbone only
        - refuses every service
    VLAN with rcp-proxy only
        - allows RCP_PROXY, refuses every other service
    VLAN with usb-ip only
        - allows USBIP, refuses every other service
    VLAN with all six roles
        - allows everything
    the roles of today's mgmt and thread_bb
        - give the same answers as today's table for every service

netcfg_policy_conn_allowed
    local address on the mesh
        - refused, whatever the config
    one VLAN, interface found or not
        - allowed
    two VLANs, interface not found
        - refused
    two VLANs, interface found
        - the answer of netcfg_policy_allows for its roles

netcfg_confirm_allowed
    VLAN with admin
        - true
    VLAN without admin
        - false

netcfg_ip6_input_drop, netcfg_ip6_udp_drop, netcfg_ip6_route_choice
    a VLAN without thread-backbone in the place of mgmt
        - every verdict equals today's verdict for mgmt
    the backbone VLAN
        - every verdict equals today's verdict for thread_bb

PUT /device/network
    valid new-shape body that changes VLANs or roles
        - stores the trial, answers as today, reboots into it
    valid old-shape body
        - behaves as today
    body that breaks a rule
        - 400 invalid_config, detail names the field, nothing stored
    body that differs only in trel
        - applied at once, no trial

GET /device/network
    any config
        - active and trial in the new shape
        - mode "single" for one VLAN, "split" for two
        - each interface has name, roles, vlan, link and addresses
    a board that boots with an old-shape stored config
        - runs with the same behaviour as before the update
        - reports it in the new shape

POST /device/network/confirm
    on a VLAN with admin, a trial pending
        - commits the trial
    on a VLAN without admin
        - 403 wrong_interface, the trial stays pending

HTTP on a board with VLAN A (admin, thread-mgmt) and VLAN B (thread-backbone)
    on A
        - the web UI and /device/* answer
        - Thread REST reads and writes answer
    on A
        - USB/IP and RCP proxy connections are refused (A has neither role)
    on B
        - every HTTP request gets 403 and the connection is closed
        - USB/IP and RCP proxy connections are refused
    with usb-ip added to A
        - USB/IP connections are accepted on A, still refused on B
    with rcp-proxy added to B
        - RCP proxy clients are accepted on B, still refused on A
    between A and B
        - nothing is forwarded
    from a Thread device to a mesh address of the board
        - every HTTP request gets 403 (the backbone VLAN's roles)

Zigbee WebSocket (/zigbee), a radio in ziggurat mode
    on a VLAN with zigbee
        - the upgrade succeeds and ZHA connects
    on a VLAN with admin but without zigbee
        - 403, the connection is closed without an upgrade
    today's split roles
        - answers on mgmt and is refused on thread_bb, as today
    no VLAN has zigbee
        - the Overview panel and the Zigbee page show no ZHA address and say why

web UI (p4/web, stage 1)
    Ethernet page, one network
        - shows one card that carries everything and no matrix
    Ethernet page, two networks
        - shows a card per network and the role matrix, Thread backbone as a radio, the other roles as checkboxes
    no network with Admin, or a network with no role
        - names the broken rule and disables apply
    apply
        - sends the new shape; the review lists each change and warns when the Thread backbone moves
    the last network with Zigbee, USB/IP or the RCP proxy loses the role while the service is in use
        - the review says so and apply stays enabled
    Home Assistant section, VLAN A (admin, thread-mgmt) and VLAN B (thread-backbone)
        - shows an address of A
    Home Assistant section, today's split roles
        - shows what it shows today
    ZHA address
        - is an address of a VLAN with zigbee
    (stage 3) network editor on the network with the Thread backbone
        - only Automatic can be chosen, and the editor says why

HTTP from the mesh with today's configs
    one VLAN
        - everything answers, as today
    today's split roles
        - Thread REST reads and writes answer, the web UI and /device/* get 403, as today

netcfg_mdns_runs_on (stage 2)
    VLAN with thread-backbone, or with thread-mgmt
        - true
    VLAN with admin only
        - false: never registered, as mgmt today

netcfg_mdns_record_allowed (stage 2)
    hostname A or AAAA
        - allowed on the backbone VLAN and on a VLAN with thread-mgmt
    _meshcop._udp
        - allowed on a VLAN with thread-mgmt, with or without thread-backbone
        - refused on a backbone VLAN without thread-mgmt
    web UI advert
        - allowed only on a backbone VLAN that has admin
    _trel._udp, a delegated host or its services, an unknown service
        - allowed on the backbone VLAN only

own hostname record from a reflector (stage 2)
    A or AAAA for the board's hostname, address of another VLAN of the board, any source address
        - ignored: no probe, no rename
    A or AAAA for the board's hostname with a foreign address, on the backbone VLAN
        - a conflict, handled by the library as today

mDNS on the wire (stage 2), VLAN A (admin, thread-mgmt) and VLAN B (thread-backbone)
    announcement after boot
        - A sees the hostname with A's addresses and _meshcop._udp
        - A sees no _trel._udp, no web UI advert and no record of a Thread device
        - B sees what thread_bb sees today, without _meshcop._udp
    today's split roles (mgmt with admin only)
        - mgmt sees nothing and answers nothing, as today
        - thread_bb sees what it sees today, _meshcop._udp included
    a query on A for a record A may not carry
        - no answer is sent
    a response received on A
        - is dropped: no TREL peer, scan result or cache entry comes from A
    a browse started by the board
        - no question leaves through A

IPv6 on a VLAN (stage 3, on a board) (2026-12-23, stage 3 plan review)
    boot with the stage 3 build options, any config
        - OpenThread's infrastructure interface is the backbone VLAN's and running
    mode slaac, an IPv4 lease with one DNS server, a router advertisement with RDNSS on the backbone VLAN
        - the VLAN has a link-local address and one per advertised prefix, as today
        - slot 0 is the lease's server, the last slot the advertised server
        - a name lookup uses the lease's server
    mode slaac, the lease's server does not answer
        - a name lookup is answered through the advertised server
    mode slaac, no IPv4 DNS server
        - a name lookup is answered through the advertised server
    mode slaac, an advertisement with lifetime 0 for the server in the last slot
        - the last slot is empty, the IPv4 servers are unchanged
    mode slaac on the backbone VLAN, prefix delegation enabled, RDNSS advertised
        - a prefix is delegated and the advertised server is in the last slot
    mode slaac on the other VLAN, RDNSS advertised there (a link-local and a global server)
        - dns_servers is unchanged
    the backbone, RDNSS advertised with a link-local server / with a server in an on-link prefix
        - dns_servers[2] is that server; net_lookup is answered through it when no IPv4 server is set
    the backbone's server in slot 2, lifetime 0 for it sent on the other VLAN
        - dns_servers[2] is unchanged
    one IPv4 server that answers "no such name", an advertised server that would answer
        - net_lookup fails and the advertised server sees no query
    mode static, an address outside every advertised prefix
        - a host in the address's /64 on that VLAN gets an answer from the board without a router
    mode static, a rig host already holds the address
        - interfaces[].ipv6 of that VLAN lists the link-local address only
    mode off on the other VLAN, from link-up for 12 s
        - no IPv6 frame with the board's MAC as source is seen on that VLAN
    PUT with ipv6 static and a link-local address
        - 400 invalid_config, detail "vlans[0].ipv6.addr", nothing stored
    mode static on the other VLAN
        - the VLAN has its link-local address and the configured address
        - an advertised prefix gives no further address
        - RDNSS advertised there leaves the board's DNS servers unchanged
        - the board answers on the configured address
    mode off on the other VLAN
        - the VLAN has no IPv6 address, also after a router advertisement sent to the board's MAC there
        - an IPv6 ping or HTTP request to the board on that VLAN gets no answer
        - RDNSS advertised there leaves the board's DNS servers unchanged
        - IPv4 on that VLAN works as before (web UI, REST API)
    a PUT that changes only ipv6
        - starts a trial; without confirm the old settings come back
```

## 11. Left to the builder

- The data layout inside `ifaces.c`, and how `routing/task.c` and `usbip.c` are adapted within section 6.4.
- The exact `detail` strings of the new validation errors, in the style of the existing ones.
- The wording and layout details of the "Carries" row.
- Stage 2: M2 or M1 after the spike, and the build mechanism for it.
- Stage 3: how the mode is applied to the interface (the esp_netif flag or lwIP directly; for `off`, no link-local
  address and a drop in the existing IPv6 input hook, or lwIP's own switch), and where the per-interface `slaac` flag
  lives for the callback.
- Docs: `docs/networking.md` (the split section, the diagram), `docs/api.md`, `docs/home-assistant.md`,
  `docs/usbip.md`, `docs/troubleshooting.md`, the Ethernet screenshots, and a new section of spec 5.13 pointing
  here.
- The `p4/web` component split of the rebuilt Ethernet page, within section 7 and the mockup.
