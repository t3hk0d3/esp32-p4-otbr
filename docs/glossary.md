# Glossary

**802.15.4**
:   The low-power radio standard that Thread and Zigbee both use, on channels 11 to 26 in the 2.4 GHz band.

**Border router**
:   A device that connects a Thread network to your home's Ethernet or Wi-Fi network, so Home Assistant and phones can
    reach Thread devices. This board is one. A network can have several.

**C5, C6, P4**
:   The Espressif chips on the board. The **ESP32-P4** runs the border router, the web UI and everything else; the
    **ESP32-C6** (on the ESP32-P4-NANO-WIFI6-DB an **ESP32-C5**) is the board's built-in 802.15.4 radio.

**Channel**
:   An 802.15.4 frequency, 11 to 26. These pages say **Thread channel** or **Zigbee channel**. (The board's API also
    calls each *radio* a "channel"; the guides say **radio** for that.)

**Chip revision**
:   The silicon revision of the board's P4, such as v1.3 or v3.1. It decides which firmware file fits: chips below v3
    take the `ESP32-P4-rev1.3` firmware, chips of v3.1 and later take `ESP32-P4-rev3.0`. Chips of v3.0 get no
    firmware. The [browser flasher](flash.md) reads it for you. See also *Firmware target*.

**Dataset**
:   Everything that defines a Thread network: its name, Thread channel, network key, PAN ID and a few more IDs. Every
    border router of a network has the same dataset. Copying it to a board puts the board on that network.

**ESP-Hosted**
:   Espressif's factory firmware on the board's built-in radio, which this project replaces once at the first install.

**Extended address**
:   The 8-byte (16 hex digits) address that identifies one Thread device; it does not change when the device joins
    another network, but a factory reset can give the device a new one.

**Firmware target**
:   A board and a chip the firmware is built for, named `<board_id>_<chip_id>`, for example
    `ESP32-P4-WIFI6-POE-ETH_ESP32-P4-rev1.3`. From v0.6.0 on, each release has an update file (`.ota`) and a full
    flash image (`full_....zip`) per target, and a board updates from the file of its own target. Older releases have
    only `otbr.bundle` and `p4-flash.zip`, for chips below v3. See [Updates](updates.md).

**Full-Speed, High-Speed**
:   The two USB speeds the P4's port can run at: High-Speed (480 Mbit/s) and Full-Speed (12 Mbit/s). Radio dongles are
    Full-Speed devices, and a High-Speed hub drops them, so the DEV-KITs, whose port can sit behind a hub, start with
    the port set to Full-Speed only. See [USB port speed](radios.md#usb-port-speed).

**Leader**
:   The one router in a Thread network that keeps the network's shared data. Any router can take the role.

**Maintenance jumper**
:   Three optional wires that let the P4 rewrite the built-in radio by itself and read its console. See
    [Maintenance jumper](maintenance-jumper.md).

**mDNS**
:   How devices on a local network find each other by name (`esp-otbr-xxxxxx.local`) and by service, without a DNS
    server. Home Assistant finds border routers this way. It does not cross routers or VLANs.

**NTP**
:   Network Time Protocol: how the board asks a time server for the date. See [Time](networking.md#time).

**OMR prefix**
:   Off-mesh routable prefix: the IPv6 prefix Thread devices take the address from that the rest of your network can
    reach. See [Routing to the mesh](routing.md).

**OTA**
:   Over-the-air update: installing new firmware over the network instead of over USB.

**PD (DHCPv6 prefix delegation)**
:   A way for your router to hand the board an IPv6 prefix for the Thread network, and route it there.

**RCP, radio co-processor**
:   A radio that runs only the low-level part of Thread; the rest runs on a host (here the P4). `c6_rcp.bin` (`c5_rcp.bin`)
    is the built-in radio's RCP firmware. Many USB dongles can run OpenThread RCP firmware too.

**RCP proxy**
:   A mode in which the board hands a radio's serial line to another computer over the network. See
    [Radios](radios.md#rcp-proxy).

**RDNSS**
:   Recursive DNS Server option: the part of a router's IPv6 advertisement that names a DNS server. See
    [IPv6 on a network](networking.md#ipv6-on-a-network).

**Role**
:   A service the board offers on a network: Admin, Thread management, Thread backbone, RCP proxy, USB/IP or Zigbee.
    A network answers a request only for the roles it carries. See [Networking](networking.md#networks-and-roles).

**Router ID**
:   A number from 0 to 62 that the Thread leader gives to a device when it becomes a router. A device with no router ID
    stays a child of a router.

**SLAAC**
:   Stateless address autoconfiguration: how a device makes its own IPv6 address from the prefix a router advertises,
    without a DHCP server.

**Spinel**
:   The protocol between an OpenThread host and its RCP. A dongle that answers spinel runs OpenThread RCP firmware.

**SRP**
:   Service Registration Protocol: how Thread devices (Matter, HomeKit, ESPHome) register their services with a border
    router, which then announces them over mDNS.

**Syslog**
:   The standard way for devices to send their log lines over the network to a log server (rsyslog, syslog-ng,
    Graylog, ...), one UDP message per line. See [Logging](logging.md#syslog).

**Thread**
:   A low-power IPv6 mesh network for smart home devices, used by Matter.

**TREL**
:   Thread over Ethernet (Thread Radio Encapsulation Link): border routers of one Thread network on the same Ethernet
    link talk to each other over it, joining separate radio areas into one mesh. See
    [Networking](networking.md#trel-thread-over-ethernet).

**ULA**
:   Unique local address: a private IPv6 prefix (`fd00::/8`). The board makes one for the Thread network when no
    other prefix is available.

**USB/IP**
:   A protocol that carries a USB device's traffic over the network, so a PC uses a device plugged into another
    machine as if it were its own. See [USB/IP server](usbip.md).

**Updater**
:   The small program on the built-in radio that receives new radio firmware from the P4.

**Ziggurat**
:   The Zigbee stack the board runs in Zigbee mode, serving Home Assistant's ZHA. See [Zigbee coordinator](zigbee.md).

**ZHA**
:   Zigbee Home Automation, Home Assistant's built-in Zigbee integration.
