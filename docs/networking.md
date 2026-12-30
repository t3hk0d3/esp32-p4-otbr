# Networking

Everything on **Hardware › Ethernet**: how the board sits on your network, its names, its clock, and Thread over Ethernet.

## Networks and roles

The board has one Ethernet port and carries up to two **networks** on it. A network is untagged or has a VLAN ID, and
has its own IPv4 and [IPv6](#ipv6-on-a-network) settings. Each network carries **roles**: the services the board offers
on it. A request for a service on a network that does not carry its role is refused (403).

| Role | What the network carries |
| --- | --- |
| **Admin** | the web UI, the device API, metrics, the console and log pages, reading the Thread network over the Thread REST API (not changing it), and confirming a network trial |
| **Thread management** | managing the Thread network: the Thread REST API for reads and writes (Home Assistant) |
| **Thread backbone** | where Thread meets your home network: routing, [TREL](#trel-thread-over-ethernet), other border routers, the Thread network's IPv6 and NAT64 |
| **RCP proxy** | the [RCP proxy](radios.md#rcp-proxy) connections |
| **USB/IP** | the [USB/IP server](usbip.md) |
| **Zigbee** | the Zigbee connection for ZHA (`ws://<board>/zigbee`) |

The RCP proxy, USB/IP and Zigbee roles only say where the service can be reached. Whether the service runs is still its
own setting.

Rules:

- One or two networks. With one network, it carries every role: that is the default, untagged, with DHCP. Right for
  most homes.
- Exactly one network carries the Thread backbone, and at least one carries Admin.
- Every network carries at least one role. With two networks, one of them may carry every role too.
- At most one network is untagged, and VLAN IDs differ.
- The board passes nothing between two networks. That does not make a network with untrusted devices harmless: with
  false router advertisements they can make the board miss the router of the Thread backbone's network, and with it its
  IPv6 addresses there and the Thread devices' way out. Set IPv6 to [**Off**](#ipv6-on-a-network) on such a network.
- What the board announces with [mDNS](glossary.md) on a network depends on the
  network's roles: see [mDNS on each network](#mdns-on-each-network).

A few setups:

- **One network** (default): everything on one port.
- **Management and Thread backbone apart** (what earlier releases called split mode): one network with Admin, the RCP
  proxy, USB/IP and Zigbee, for a private admin VLAN, and one with Thread management, the Thread backbone and the RCP
  proxy, where Home Assistant and other border routers are.
- **Home Assistant on the management network:** one network with Admin and Thread management, another with the Thread
  backbone only. Home Assistant adds the board by its address on the first network and never needs the Thread VLAN;
  the Thread devices stay on a VLAN Home Assistant is not on. Nothing on the backbone-only network can change the Thread
  network over HTTP. See [Home Assistant](home-assistant.md).

Set up the switch port before you apply: each network you give a VLAN ID must be tagged on the port, and a network you
leave untagged uses the port's untagged (native) VLAN.

![Management and Thread backbone on two VLANs: one tagged cable to a switch; the network with Admin, the RCP proxy, USB/IP and Zigbee for the browser and Prometheus, the network with Thread management, the Thread backbone and the RCP proxy for Home Assistant and other border routers](images/split-mode.svg)

Change it in the **Networks** section of the Ethernet page. Each network has a card with its VLAN, DHCP or a static
IPv4 address, its IPv6 mode, and a matrix of the roles it carries; **Add network** adds the second one (tagged, with no
role yet), **Remove** takes it away and the first network then carries every role again. A network that carries every
role says "Carries everything". Press **Review changes**: the review lists what changes, warns about services that lose
their network (for example the Thread backbone moving, or Zigbee running with no network to carry it), and then **Apply
and reboot**. The board reboots into the new settings on trial.

<table>
<tr>
<td width="33%"><img src="images/ethernet.png" alt="Networks section with one untagged network that carries everything, its link up, IPv4 address from DHCP, automatic IPv6 addresses, the DNS servers with the one from the router's advertisements last, and an Add network button"></td>
<td width="33%"><img src="images/ethernet-edit.png" alt="Networks section while editing: an untagged network with Admin, Thread management, RCP proxy, USB/IP and Zigbee, and a second network on VLAN 20 with a static IPv4 address and the Thread backbone, so its IPv6 stays automatic and Static and Off are greyed out, with the reason below; the bar says changes are not applied yet, with Discard changes and Review changes"></td>
<td width="33%"><img src="images/ethernet-review.png" alt="Review and apply: a table of each setting now and after apply, what happens when you apply, the ticked box that the switch port carries the VLANs tagged, Back to editing and Apply and reboot"></td>
</tr>
<tr>
<td>1. Start from one network.</td>
<td>2. Add a network and move the roles.</td>
<td>3. Review, then apply and reboot.</td>
</tr>
</table>

API: `PUT /device/network` ([HTTP API](api.md#device-api)), for example
`curl -X PUT http://<board>/device/network -d '{"vlans":[{"vlan":0,"ipv4":{"dhcp":true},"roles":["admin","thread-mgmt","rcp-proxy","usb-ip","zigbee"]},{"vlan":20,"ipv4":{"dhcp":true},"roles":["thread-backbone"]}],"trel":true}'`.
Bodies in the old `single` and `split` shape are still accepted. While the board's [login](security.md) is on, add
`-H 'Authorization: Bearer <token>'` with a token that has full control.

!!! note "Downgrading"
    A setup that one network or today's two-network split can express, with IPv6 automatic on every network, is stored
    in the old form and survives a downgrade. Any other setup, including one with IPv6 **Static** or **Off**, is stored
    in a form that v0.8.0 and older do not read: after a downgrade the board starts with its defaults (one untagged
    network, DHCP, IPv6 on), which can lock out a board on a tagged-only switch port. `net reset` does not help there, it
    sets the same defaults: connect the board to a port with an untagged network (or add one to its port), then apply
    the setup again.

### IPv6 on a network

Each network has an IPv6 mode:

| Mode | What the board has on the network | When to use it |
| --- | --- | --- |
| **Automatic (SLAAC + RDNSS)** (default) | addresses made from your router's advertisements ([SLAAC](glossary.md)); on the Thread backbone's network also a DNS server from them ([RDNSS](glossary.md)) | almost always |
| **Static** | one address that you type, besides the link-local one; advertised prefixes give no address | the address must be fixed, or no router hands out a prefix there |
| **Off** | no IPv6 at all, not even link-local; IPv4 is unchanged | the network must carry IPv4 only |

The Thread backbone's network is always **Automatic**, because the border router needs router advertisements there. So
**Static** and **Off** need a second network. With one network the page shows no IPv6 choice.

With **Static**:

- The address is a global or unique-local IPv6 address, for example `fd12:3456:789a:20::5`. The prefix length is
  always /64; there is nothing to type for it.
- Give the network a /64 of its own, one that no other network and not the Thread mesh uses. **The board accepts any
  valid address and does not check its /64 reliably**, so check that yourself; the page warns when it sees an overlap
  with the other network. When the board already has another address in that /64 at the moment the link comes up, it
  leaves the static address unused.
- Devices in the /64 are answered directly. Devices further away are answered through your router, when the router
  announces itself (router advertisements) on that network.
- There is no IPv6 gateway or DNS server setting.
- IPv6 connections the board starts itself (to a time server, a syslog server and so on) leave by the Thread
  backbone's network, also to a host in the static /64.
- If another device already has the address, the board does not use it
  ([Troubleshooting](troubleshooting.md#common-problems)). The board asks once, when the link comes up. A switch port
  that starts forwarding only some seconds later loses that question, and then both devices use the address.

The DNS server from the router:

- The board takes it from the Thread backbone's network only. One advertised server is kept.
- It is a fallback after the IPv4 DNS servers: for its own lookups the board asks it when they do not answer, or when
  there is none. With two IPv4 servers it also asks it when both of them say that a name does not exist.
- Lookups the board forwards for Thread devices go to the advertised server only when there is no IPv4 DNS server at
  all, not when the IPv4 servers fail to answer.
- **Any device on that network can set it** by sending a router advertisement. Use a network you trust.
- The board ignores how long the router says the server is valid; only a lifetime of 0 removes it. Otherwise it stays
  until another advertisement replaces it, the link drops or the board restarts.

A change of the IPv6 mode or address is applied like any other network change: on trial, with
[Keep new settings](#confirm-or-revert). Removing a network sets the one that is left to **Automatic**. The card of
each network shows its IPv6 addresses, one per line, with the mode below them, and the card of the Thread backbone's
network lists the board's DNS servers.

API: the `ipv6` key of each network in `PUT /device/network` ([HTTP API](api.md#networks-and-roles)). Read the current
setup and the DNS servers with `curl http://<board>/device/network`; in a PUT, a network without `ipv6` is set to
automatic.

## Confirm-or-revert

A wrong VLAN or address could lock you out of the board, so a network change is only a trial at first. After the reboot,
every page shows a banner with a countdown: open the board at its new address and press **Keep new settings**
within 5 minutes. If nobody does, the board goes back to the previous settings by itself.

<img src="images/ethernet-trial.png" width="640" alt="Ethernet page after the reboot into new network settings: a banner above the page says New network settings are on trial, 4:08 left, the board goes back to the previous settings unless you keep them, with Keep new settings; two networks in use now, one with the roles for the web UI and one on VLAN 20 with the Thread backbone, both link up">

Keep the settings from a network that carries Admin. From any other network, or from a Thread mesh address, the board
refuses with 403.

While the board's [login](security.md) is on, a browser is logged in at one address only. At the new address, log in
first, then press **Keep new settings**.

Locked out anyway? Connect USB-C and open the console at 115200 baud (`make monitor` from a checkout): `net show` prints
the settings, `net reset` goes back to a single untagged port with DHCP and reboots.

## mDNS and hostname

The **mDNS** and **Hostname** sections of the Ethernet page (or `GET`/`PUT /device/names`, see [API](api.md)) set how the board is
named on the network. Each has its own Save; a save takes effect at once: no reboot, no trial, and the IPv4 lease is
kept.

### mDNS

<img src="images/ethernet-mdns.png" width="640" alt="The mDNS section of the Ethernet page with an Announced chip: the hostname empty for the default esp-otbr-a1b2c3, Same as hostname ticked for the name in Home Assistant, Advertise the web UI unticked, and the Discard and Save buttons">

| Setting | What it is | Default |
| --- | --- | --- |
| Hostname | the mDNS name, `<name>.local` | `esp-otbr-<last six hex digits of the MAC>` |
| Name in Home Assistant | the `_meshcop._udp` instance name Home Assistant's Thread panel shows | follows the hostname |
| Advertise the web UI | an `_http._tcp` record (port 80, `path=/`) so that network browsers find the web UI | off |

The hostname: letters, digits and hyphens, at most 63, not starting or ending with a hyphen; upper case is stored in
lower case; empty means the default. The Home Assistant name: at most 63 bytes of UTF-8, no control characters.

- **Conflicts:** when another device already uses the hostname, the board answers as `<name>-2.local`. The section
  shows a **Renamed** chip (**Announced** otherwise) and the name in use (`hostname_live`). Saving the same name again
  tries it again.

  <img src="images/ethernet-mdns-conflict.png" width="640" alt="The mDNS section after a conflict: a Renamed chip and a note saying another device already uses esp-otbr-a1b2c3.local, so the board answers as esp-otbr-a1b2c3-2.local; Save is enabled to try the name again">

- **Moving to the new name:** a page opened at the old `.local` name moves to the new one after a save.

#### mDNS on each network

mDNS runs on a network that carries the Thread backbone or Thread management. The roles decide what the board
announces there:

| The network carries | The board announces |
| --- | --- |
| Thread backbone and Thread management | everything. The default one network does, and so does the second network of management and Thread backbone apart |
| Thread management, no Thread backbone | the hostname, with this network's addresses, and `_meshcop._udp`, which Home Assistant's Thread panel and Thread commissioners look for |
| Thread backbone, no Thread management | everything except `_meshcop._udp` |
| neither | nothing: there is no mDNS on this network |

- **No Thread backbone:** on a network with Thread management only, the board announces no `_trel._udp`, no web UI
  advert and nothing of the Thread devices. It ignores mDNS answers received there, so it finds no TREL peers or
  anything else on that network.
- **Border agent** (the service a Thread commissioner connects to): the board announces it as `_meshcop._udp` only on a
  network with Thread management, but it answers only on the Thread backbone network. A Thread commissioner app that
  finds the border router by mDNS needs one network that has both Thread management and the Thread backbone. With the
  two roles on different networks, the app finds a border agent that does not answer on one, and none on the other.
- **Web UI:** the hostname can resolve on a network without Admin, but the web UI is not there: open the page by the
  address of a network that carries Admin (on a network with neither Thread role, the `.local` name does not resolve).
  The web UI advert is announced on the Thread backbone network only, and is available only when that network carries
  Admin (the setting is kept and applies again then).
- **A gateway that reflects mDNS** between the two networks shows each network's records on the other one: see
  [Known limitations](troubleshooting.md#known-limitations).

### Hostname

<img src="images/ethernet-hostname.png" width="640" alt="The Hostname section of the Ethernet page: an empty DHCP client name with the default esp-otbr in its hint, and the Discard and Save buttons">

The DHCP client name is the name the board sends with its DHCP requests, which routers list. Default `esp-otbr`; letters, digits and hyphens, at most 32. The board asks for a lease
renewal on save, so the router learns the name without the address changing. With a static IPv4 address there is no
DHCP and the setting has no effect.

`net reset` touches neither section.

## Time

The board has no battery clock, so it learns the date from a time server ([NTP](glossary.md)) after every
power-up. With the clock set, status pages show real dates, for example when a Zigbee client connected or when radio
firmware was installed, and syslog lines carry a timestamp. Without it they read "clock not set". The board keeps UTC;
the web UI shows times in your browser's time zone.

The **Time** section at the end of the Ethernet page shows the board time, whether it is synced, when it last synced,
and which server it asks:

<img src="images/ethernet-time.png" width="640" alt="The Time section of the Ethernet page with a Synced chip: board time, last synced 2 minutes ago, server pool.ntp.org with an answered chip, the default since your router names none; Set the clock from the network (NTP) ticked, Automatic picked, and the Discard and Save buttons">

| Choice | Server used |
| --- | --- |
| **Automatic** (default) | the NTP server your router hands out with the DHCP lease (up to two); if it hands out none, `pool.ntp.org` |
| **Custom server** | the hostname or IP address you enter, and only that one: no fall-back |
| Off (untick **Set the clock from the network**) | none: the board sends no NTP traffic |

A save takes effect at once, without a reboot. The clock survives a reboot or an update; after a power loss it is
unset until the first answer, usually a few seconds after the board gets an address.

What leaves the board: NTP requests (UDP port 123) to the server in use, about once an hour. With Automatic and a
router that names no server, that is `pool.ntp.org` on the internet; set a custom server or turn sync off if the board
must not reach the internet.

- **Chips:** **Synced**; **Waiting for server** (just started); **Server not answering** (no answer for a minute, or
  the servers stopped answering; the clock keeps running from the last answer); **Clock not set**; **Off**.
- **Two networks:** the board takes the servers from whichever lease names them; the section says which network, and
  that network's card shows them in a **Time server** row.
- **Static address:** there is no lease, so Automatic uses `pool.ntp.org`, which needs a DNS server in the static
  settings.

From a script:

```sh
curl http://esp-otbr.local/device/time
curl -X PUT -H 'Content-Type: application/json' \
     -d '{"enabled": true, "mode": "custom", "server": "ntp.home.lan"}' http://esp-otbr.local/device/time
```

Fields and errors: [API](api.md#device-api). While the board's login is on, both commands need a
[token](security.md#use-a-token).

## TREL (Thread over Ethernet)

TREL (Thread Radio Encapsulation Link) carries Thread mesh links over Ethernet, next to the 15.4 radio: border routers of
the same Thread network on the same link become direct neighbours, so two radio islands joined only by the LAN form one
Thread network, and the mesh can route around weak radio hops. Thread devices themselves keep using the radio.

![TREL: two boards with separate radio areas joined over an Ethernet switch into one Thread mesh](images/trel.svg)

- On by default. It runs on the network that carries the Thread backbone. Peers are found
  with mDNS (`_trel._udp`) on that link, and only peers of the same Thread network (extended PAN ID) are used.
- It needs a partner: another border router of the same Thread network on that link that speaks TREL (OpenThread
  border routers built with TREL, such as ot-br-posix with `OTBR_TREL`, or another ESP Thread border router). To see
  which ones do: `avahi-browse -rt _trel._udp` (macOS: `dns-sd -B _trel._udp`). Without one, TREL does nothing.
- Switch it in the **Thread over Ethernet** section of the Ethernet page (**Off**/**On**), or with `PUT /device/network` and only `trel` changed
  (send the active config with `trel` flipped). Such a change is applied at once and stored, without a trial or a
  reboot (`{"status":"applied"}`; `"saved"` when OpenThread was busy: it then applies at its next start). It is refused
  with 409 while a network trial runs. Changed together with interface settings, it goes through the trial with them.
- State, peers and counters: `trel` in `GET /device/status`, the TREL card on the Ethernet page, `br_trel_*` in
  [metrics](metrics.md).
- TREL border routers of other Thread networks on the same link are found too, but never used. They are listed with
  their extended PAN ID and a red "other" chip and counted apart ("+ N peers of other networks", `peers_other`,
  `br_trel_peers_other`); "Peers" counts this network only.
- Preference: for a peer that is also a Thread neighbour, the card shows how much OpenThread trusts each path, radio
  and TREL, as a percentage. It sends over TREL while that is 86 % or more. The TREL figure turns red when it is lower
  than the radio's: the tunnel is losing. A broken tunnel shows as a falling TREL figure, not as a missing peer.
- Topology page: each TREL link of this board is a dashed purple line from that router to the "Home network ·
  Ethernet" box in the middle of the map, with its TREL preference, red under the same rule; a link that runs over
  TREL only has no radio line. The device
  dialog and the "Connected via" column give both preferences and the radio OpenThread sends over. Links between
  other routers don't show whether they use TREL: Thread doesn't report it.
- On a network without the Thread backbone, UDP port 12390 (TREL) is dropped.

<img src="images/ethernet-trel.png" width="640" alt="Thread over Ethernet section: TREL active on the Ethernet port, the Off/On switch on On, 1 peer plus 2 peers of other networks, sent, received and send failure counters, and the peer table: one peer of this network with preference 15.4 100% and TREL 100%, two of another network with red other chips">

## USB/IP

With the [USB/IP server](usbip.md) on, the board listens on TCP port 3240 on the networks that carry the USB/IP role. A
connection on another network is refused. Connections from the Thread mesh are refused. There is no password and no
encryption, also when the board's [login](security.md) is on: keep the port off untrusted networks.
