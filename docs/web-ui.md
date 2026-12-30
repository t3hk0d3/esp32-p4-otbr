# Web UI tour

Open `http://<board>/` in a browser: the board's IP address, or `http://esp-otbr-<last six hex digits of the
MAC>.local/` where your computer resolves `.local` names. The board sends you on to `/ui/`, where the web UI lives. In
[two networks](networking.md#networks-and-roles) use the address of a network that carries Admin: the `.local` name
points at the Thread backbone, which serves the web UI only when it carries Admin.

There is no login until you turn it on under **System › Security**: until then, anyone on your network can use the web
UI. With it on, the board asks for the admin password, and **Log out** is at the top right. See [Login and API
tokens](security.md).

## Menu

The menu has five groups:

| Group | Page | What it is for | Guide |
| --- | --- | --- | --- |
| | **Overview** | Status of the board, Thread and Zigbee at a glance, with a link to whatever needs attention | below |
| | **Board** | Status, uptime, last reset, Reboot, CPU, memory, temperature, tasks | [Monitoring](diagnostics.md) |
| **Thread** | **Network** | Home Assistant URL, form a network, join one, copy its dataset, choose the leader | [Your Thread network](thread-network.md) |
| | **Topology** | Map of the mesh: routers, devices, links, services | [Topology and console](topology.md) |
| | **Routing** | How other networks reach the mesh: prefix delegation, BGP, RIPng | [Routing to the mesh](routing.md) |
| | **Mesh tools** | Router bans, commission a device by joiner credentials, on-mesh prefixes and addresses, ping | [Your Thread network](thread-network.md#keeping-a-device-from-routing) |
| | **Console** | The board's OpenThread command line in the browser | [Topology and console](topology.md#thread-console) |
| **Zigbee** | **Coordinator** | State of the Zigbee coordinator and the address for ZHA (an address of a network that carries Zigbee) | [Zigbee coordinator](zigbee.md) |
| **Hardware** | **Radios** | What each radio runs: Thread, Zigbee, RCP proxy or off | [Radios](radios.md) |
| | **Ethernet** | Networks (VLANs) and their roles, addresses, IPv6 mode, DNS servers, names, time server, Thread over Ethernet | [Networking](networking.md) |
| | **USB/IP** | Export the device on the USB-A port to a PC over the network | [USB/IP server](usbip.md) |
| **System** | **Firmware** | Updates from GitHub, uploads, radio recovery | [Updates](updates.md) |
| | **Security** | The login of the web UI, and API tokens for Home Assistant, monitoring and scripts | [Login and API tokens](security.md) |
| | **Logs** | Log levels per component, the syslog target, the live log | [Logging](logging.md) |
| | **Packet capture** | See 802.15.4 frames live and decoded, or record them for Wireshark | [Packet capture](sniffer.md) |
| | **About** | Versions and licences | |

The guides write a page as group › page, for example Thread › Network or System › Firmware. While no radio runs a
stack, its group stays in the menu, dimmed, with one line such as "No radio runs Zigbee". A Thread page opened then
says why it cannot work and links the page that fixes it, mostly Radios.

## Overview

On a wide screen the menu is a sidebar, and the Overview shows the status strip, any problem rows, and panels:
Home Assistant (the URL to enter, with **Copy**), Thread network, Hardware, Board, and Zigbee while a radio runs the
coordinator. The Thread network, Board and Zigbee panels have an **Open** that goes to their page.

<img src="images/dashboard.png" width="640" alt="Overview on a wide screen: sidebar with the menu groups; status strip with Board OK, up 3 min, Thread router of ha-thread-7c42 on channel 15, Zigbee off; panels for Home Assistant with the URL to enter and Copy, Thread network with PAN ID and mesh size, Hardware with the two radios and Ethernet, and Board with CPU and temperature">

On a screen less than 700 px wide there is no sidebar. The Overview is a list of every page, grouped as in the menu,
with a live value on the right of the pages that have one (for example the mesh size, the IPv4 address or the CPU
load). The Board row at the top shows the board's state, uptime and CPU. Tap a row to open the page;
the arrow at the top left goes back to the Overview.

<img src="images/overview-phone.png" width="300" alt="Overview on a phone: Board OK row with uptime and CPU, then the Thread group with Network, Topology, Routing, Mesh tools and Console, Zigbee off with Coordinator, Hardware with Radios, Ethernet and USB/IP, System with Firmware, Security, Logs, Packet capture and About, with a live value on the rows that have one">

A problem shows as a coloured row at the top of the Overview, with what is wrong and a link to the page that fixes it
(see [Troubleshooting](troubleshooting.md)). An update on offer shows the same way, with **Update**.

## Status strip

Every page on a wide screen starts with the status strip: one light each for Board, Thread and Zigbee, with a short
line such as "Thread router" and "ha-thread-7c42, channel 15". Each light has a word next to it, so the state never
depends on the colour alone. On a phone the top bar
of every page except the Overview shows three small lights instead.

When the board stops answering, a banner "No answer from the board" shows above every page. The pages keep their last
values and the UI keeps retrying.

## Theme

The button at the top right with a half disc, a sun or a moon switches the theme. Each click goes System, Light,
Dark, then System again. System
follows your computer's light or dark setting. The browser remembers the choice.

<img src="images/overview-dark.png" width="640" alt="The same Overview in the dark theme">

## Page search

The magnifier button at the top right, the `/` key or Ctrl+K opens page search. Type part of a page name, or a word
for something on the page such as "dataset" or "vlan", then pick the page with the arrow keys and Enter, or click it.
With nothing typed, the list shows every page with its group, so on a phone it is also a quick way to any page.

<img src="images/menu-phone.png" width="300" alt="Page search on a phone, nothing typed: the list of all 16 pages, each with its group">

## Network settings on trial

After you change the Ethernet setup, the board reboots into the new settings on trial. Every page then shows a banner
with a countdown and **Keep new settings**. If nobody presses it within 5 minutes, the board goes back to the old
settings. See [Networking](networking.md#confirm-or-revert).

With two networks, each network's editor on the Ethernet page has an **IPv6** choice: **Automatic (SLAAC + RDNSS)**,
**Static** or **Off** ([SLAAC](glossary.md), [RDNSS](glossary.md)). On the Thread backbone's network only Automatic can
be picked, and the page says why. The **IPv6** row of a network's card has one address per line, then the mode
(automatic, static or off), then a static address the board does not use, marked "not in use". The card of the Thread
backbone's network also has a **DNS servers** row: the servers in the order the board asks them, the one from the
router's advertisements marked as such. See [IPv6 on a network](networking.md#ipv6-on-a-network).

## Rescue pages keep working

Overview, Board, Radios, Ethernet, Firmware and Logs use only the board's own `/device/` API. They work while the
radio is in fault, during a packet capture and with no Thread network at all, so you can always reach Firmware and
Radios to fix things.

## Old addresses

The pages of earlier releases had their own addresses, such as `/network.html` or `/firmware.html`. These still work:
the board sends you on to the new page, so bookmarks and links in old notes keep working. An unknown address outside
`/ui/` answers 404.
