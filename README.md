# ESP32-P4 OpenThread Border Router

**A full-featured Thread border router on one PoE board, for under $30.**

This firmware turns the Waveshare ESP32-P4-WIFI6-POE-ETH into an OpenThread Border Router. The ESP32-P4 runs the
border router, the ESP32-C6 (or ESP32-C5, on the NANO-WIFI6-DB) on the same board is the 802.15.4 radio, and the board sits on your network over wired
Ethernet. You don't need a Raspberry Pi, USB dongles or Wi-Fi, and it can be powered over PoE.

Plug a radio dongle into its USB port and the same board becomes a small radio hub: Thread on either radio, a Zigbee
coordinator for ZHA (experimental) beside it, or a radio served to another host over the network, each switched from
the browser. Or export the USB port itself to a PC over the network with USB/IP.

Get the board from [Waveshare](https://www.waveshare.com/esp32-p4-wifi6-poe-eth.htm),
[AliExpress](https://a.aliexpress.com/_Ev2qYJC) or [Amazon](https://a.co/d/0hmmgSAF). Four more Waveshare boards with
the same chips run it too, see [Supported boards](#supported-boards).

[![build](https://github.com/t3hk0d3/esp32-p4-otbr/actions/workflows/build.yml/badge.svg)](https://github.com/t3hk0d3/esp32-p4-otbr/actions/workflows/build.yml)
[![release](https://img.shields.io/github/v/release/t3hk0d3/esp32-p4-otbr)](https://github.com/t3hk0d3/esp32-p4-otbr/releases)
[![docs](https://img.shields.io/badge/docs-t3hk0d3.github.io-blue)](https://t3hk0d3.github.io/esp32-p4-otbr/)
[![license](https://img.shields.io/badge/license-AGPL--3.0--or--later-blue)](LICENSE)

![Matter and Thread devices reach the ESP32-C6 radio over 802.15.4; the ESP32-P4 border router on the same board bridges them over Ethernet and PoE to Home Assistant, Matter controllers, Wireshark and the web UI](docs/images/hero.svg)

## Supported boards

| Board | Flash | Built-in radio | PoE |
| --- | --- | --- | --- |
| Waveshare ESP32-P4-WIFI6-POE-ETH | 32 MB | ESP32-C6 | on the board |
| Waveshare ESP32-P4-WIFI6-DEV-KIT | 16 MB | ESP32-C6 | add-on module |
| Waveshare ESP32-P4-Module-DEV-KIT | 16 MB | ESP32-C6 | add-on module |
| Waveshare ESP32-P4-NANO | 16 MB | ESP32-C6 | add-on module |
| Waveshare ESP32-P4-NANO-WIFI6-DB | 16 MB | ESP32-C5 | add-on module |

Every board has Ethernet and a USB port for radio dongles (on the DEV-KITs it can sit behind a 3-port hub). The browser flasher picks the firmware by the chip's
revision and the flash size, and asks which board it is when several fit. The list with the details, such as the
DEV-KIT's [chip revision](docs/glossary.md): [First install](docs/first-install.md#supported-boards).

## Why

- **Works with Home Assistant.** It speaks the Thread REST API that Home Assistant's OpenThread Border Router
  integration uses: point it at `http://<board>` and it forms or imports the network.
- **Wired and always on.** It uses Ethernet with IPv4 and IPv6, DHCPv6 prefix delegation, NAT64 and mDNS/SRP service
  advertising. One cable carries power and data.
- **Every radio is a channel.** The on-board radio (C6, or C5 on the NANO-WIFI6-DB), a USB dongle (cp210x, CH34x or
  CDC-ACM; checked with the ZigStar OllyZig, SONOFF Dongle Plus MG24 and an nRF52840) and up to two radio modules
  [wired to the header](docs/wired-radios.md) each run in a mode you pick on the Radios page: `otbr`, `ziggurat`
  (Zigbee), `rcp-proxy` or `off`. The board detects the firmware of a dongle or module (OpenThread RCP, Ziggurat,
  Z-Stack, EZSP) within about 4.5 s and refuses a mode the firmware can't run. [Radios](docs/radios.md)
- **Moves Thread between radios live.** Put the border router on the C6 or on a dongle: it moves at runtime with the
  stored network, without a reboot. Unplug its dongle and the board stays up and waits; plug it back and Thread starts
  again.
- **Zigbee coordinator (experimental).** A radio in Zigbee mode runs the Ziggurat stack on the P4 and serves Home
  Assistant's ZHA over a WebSocket (`ws://<board>/zigbee`), with its own page in the web UI and metrics in
  `/metrics`. [Zigbee](docs/zigbee.md)
- **Thread and Zigbee together.** Run the Thread border router on one radio and the Zigbee coordinator on the other,
  in either order. The web UI warns when both networks sit on the same 802.15.4 channel.
  [Thread and Zigbee together](docs/zigbee.md#thread-and-zigbee-together)
- **USB/IP server.** Use the device on the board's USB port from a Linux or Windows PC, as if it were plugged in there:
  a radio dongle, a serial adapter or a USB flash drive. Off by default. [USB/IP](docs/usbip.md)
- **Shares a radio over the network.** In `rcp-proxy` mode a channel's bytes go to one peer over TCP or UDP, listening
  or dialling out, so an OpenThread or Zigbee host elsewhere can use the board's radio.
- **Updates itself from GitHub.** One click on the Firmware page checks the latest release and installs it: the
  firmware and the web UI together with automatic rollback, then the radio firmware if it changed, then one reboot.
  Each board takes the file built for its own chip revision. You can still upload images from the browser.
  [Updates](docs/updates.md)
- **Radio firmware updates without a reboot.** A push to the built-in radio restarts whatever runs on it (Thread, Zigbee or the
  proxy) on the new firmware and only answers once it runs again, or says why it didn't.
- **Routes the mesh without prefix delegation.** No DHCPv6-PD from your ISP or router? Pick your own OMR prefix (a GUA
  /64 from your space, or the self-generated ULA) and announce it to your core router over **BGP** (iBGP or eBGP, up to
  2 peers) or **RIPng**, so hosts on other subnets reach Thread devices. Set live on the Routing page, no reboot.
- **Joins border routers over Ethernet.** TREL (Thread over Ethernet) links border routers of the same Thread network
  over Ethernet, so radio islands in different rooms or floors become one mesh and traffic can route around weak radio
  hops. Works with any TREL-capable border router on the same Ethernet link (the network with the Thread backbone). On
  by default, switched live on the Ethernet page.
- **Built for your network.** Up to two networks (VLANs), each with the services it carries, can keep management and the Thread
  backbone apart, and confirm-or-revert means a bad network setting can't lock you out. The clock is set from NTP: the server your
  DHCP lease names, `pool.ntp.org` or your own. [Networking](docs/networking.md)
- **Sees what is on the air.** The web UI captures 802.15.4 traffic and shows it live, decoded and decrypted, for Thread
  and Zigbee. It also streams it into Wireshark. The Thread Console runs OpenThread CLI commands on the board from the browser.
- **Fixes its own radio.** With three optional jumper wires, the board repairs the built-in radio by itself and captures its
  console.
- **Shows what it is doing.** The web UI's Board page and `/device/diag` report CPU load per core and task, memory, chip
  temperature and OpenThread lock timings, and `/metrics` exports them with the Thread and Zigbee figures to
  Prometheus.
- **Logs where you want them.** Levels per component, syslog to your server and a live log in the browser.
  [Logging](docs/logging.md)
- **Optional login.** An admin password for the web UI, and API tokens for Home Assistant, ZHA, Prometheus and scripts,
  each opening only what it needs. Off by default. [Login and API tokens](docs/security.md)
- **Keeps bad routers out.** While this board leads the Thread network, it can refuse chosen devices as routers.
  [Keeping a device from routing](docs/thread-network.md#keeping-a-device-from-routing)

## Compared with the usual setups

Most Home Assistant installs run Thread with the OpenThread Border Router add-on and a radio in RCP mode: either a USB
dongle on the Home Assistant host, or a network-attached radio the add-on reaches over TCP. This board runs the whole
border router itself, so you can put several on the same Thread network for coverage and redundancy: if one goes
down, the others keep the network reachable.

| | This board | Add-on with a USB radio | Add-on with a network radio |
| --- | --- | --- | --- |
| Border routers on one Thread network | ✅ as many as you like: add a board for each spot that needs coverage | ❌ one, since the add-on runs once per Home Assistant host | ❌ one, since the add-on runs once per Home Assistant host |
| Border router keeps running when the Home Assistant host reboots or the add-on updates | ✅ yes | ❌ no | ❌ no |
| Network setup | ✅ its own, on any VLAN; networks and roles keep management and the Thread backbone on separate VLANs | ❌ the Home Assistant host's; another VLAN means reconfiguring the host | ❌ the Home Assistant host's; another VLAN means reconfiguring the host |
| Radio placement | ✅ anywhere with Ethernet | ❌ at the Home Assistant host, on a USB extension cable | ✅ anywhere with Ethernet |
| Routing to the mesh without DHCPv6-PD | ✅ custom OMR prefix announced over BGP or RIPng | ❌ PD, or a static route on your router | ❌ PD, or a static route on your router |
| Link between border router and radio | ✅ on-board SPI | ✅ USB serial (passthrough needed in a VM) | ❌ spinel over TCP, sensitive to network delay |
| Second radio | ✅ a USB dongle for Thread, Zigbee (experimental) or a network RCP proxy; Thread and Zigbee run at the same time, and Thread moves between radios live | ❌ one radio per add-on | ❌ one radio per add-on |
| Packet capture, radio recovery, diagnostics | ✅ built in | ❌ separate tools | ❌ separate tools |
| Runs without a Home Assistant host | ✅ yes | ❌ no | ❌ no |

## Screenshots

<table>
  <tr>
    <td width="25%"><img src="docs/images/dashboard.png" alt="Overview: the status strip with Board OK, Thread router of ha-thread-7c42 on channel 15 and Zigbee off; panels for Home Assistant, the Thread network, the hardware and the board"></td>
    <td width="25%"><img src="docs/images/topology.png" alt="Topology map: the Thread mesh with this border router, the leader, the routers and their end devices"></td>
    <td width="25%"><img src="docs/images/diagnostics.png" alt="Board page: status, CPU load per core, memory, chip temperature, tasks and OpenThread lock timings"></td>
    <td width="25%"><img src="docs/images/capture.png" alt="Packet capture page: where to show the frames, channel and length, Load packet analyzer, and the network keys"></td>
  </tr>
  <tr>
    <td align="center">Overview</td>
    <td align="center">Thread mesh topology</td>
    <td align="center">Board status</td>
    <td align="center">Packet capture</td>
  </tr>
</table>

## Get started

You need [a supported board](#supported-boards), a 2.4 GHz antenna on the radio's antenna
connector, a USB-C cable for the first flash, and Ethernet.

1. Flash the board over USB-C from Chrome or Edge with the
   [browser flasher](https://t3hk0d3.github.io/esp32-p4-otbr/flash/): nothing to install. It reads the chip revision,
   picks the firmware built for it, then installs the radio firmware over the same cable.
2. Open the board's web page (`http://esp-otbr-<last six hex digits of the MAC>.local/`, or its IP address). If the
   Overview says the radio has no firmware or still runs its factory firmware, press the install button under
   **Updates from GitHub** on System › Firmware.
3. Add the board to Home Assistant's OpenThread Border Router integration ([how](docs/home-assistant.md)), or form a
   network on its Thread › Network page.

[First install](docs/first-install.md) walks through every step, including the other ways to set up the radio (the
maintenance jumper, or a USB-UART adapter).

## Documentation

**Read it online at [t3hk0d3.github.io/esp32-p4-otbr](https://t3hk0d3.github.io/esp32-p4-otbr/).**

The same pages are in [`docs/`](docs/README.md): start with [First install](docs/first-install.md),
[Home Assistant](docs/home-assistant.md) and the [Web UI tour](docs/web-ui.md); [Troubleshooting](docs/troubleshooting.md)
when something is red on the Overview. To build the firmware yourself, see [Building and flashing](docs/building.md)
(`make help` lists the targets).

> The board's login is off by default: until you turn it on, anyone on the network can reconfigure or update the board.
> See [Login and API tokens](docs/security.md). There is no HTTPS, so put the board on a trusted network either way.

## License

Copyright (C) 2026 Igor Yamolov. This project is free software under the
[GNU Affero General Public License v3.0 or later](LICENSE), with an extra permission to link Espressif's binary-only
radio libraries (see [`NOTICE`](NOTICE)). If you run a modified version that other people use over the network, you
must offer them its source code. The vendored esp-thread-br components stay under Apache-2.0. See
[`CHANGELOG.md`](CHANGELOG.md) for what changed in each release.
