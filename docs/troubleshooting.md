# Troubleshooting

Start at the Overview. A problem shows as a red row at the top, with what to do and a link to the page that fixes
it. The status strip shows it too: a problem of the whole board on the Board light, a radio problem of Thread on the
Thread light:

<img src="images/dashboard-radio-fault.png" width="640" alt="Overview in RADIO_FAULT with fault_reason rcp incompatible: the status strip says Board OK and Radio fault; a red row Radio fault says the radio firmware does not match this build, so the Thread network cannot start, install the c6_rcp.bin of the same release, with Open firmware; the Thread panel says Thread is not running, with Open Radios">

The rescue pages (Overview, Board, Radios, Ethernet, Firmware, Logs) keep working in every fault, so you can always
update or repair the board from the browser.

## Radio faults

The Overview says in words what is wrong and what to do. The table below names radio files for boards with a C6 radio:
on the ESP32-P4-NANO-WIFI6-DB, whose radio is a C5, take `c5_rcp.bin` and `c5_installer.bin` instead. The reasons, as
`fault_reason` in `GET /device/status` names them:

| Reason | What it means | What to do |
| --- | --- | --- |
| **no rcp firmware** | The C6 has no radio firmware (new board, or after a repair). | Upload `c6_rcp.bin` on the Firmware page. |
| **esp-hosted firmware** | The radio still runs its factory firmware. | Press the install button under **Updates from GitHub** on the Firmware page, or upload `c6_installer.bin`, then `c6_rcp.bin`, both from the board's release ([First install](first-install.md#a-no-wires)). |
| **rcp incompatible** | The radio firmware doesn't match the board's firmware, or the radio doesn't answer. | Upload `c6_rcp.bin` from the same release as the board's firmware. |
| **rom recovery failed** | The C6 didn't answer and the repair over the maintenance jumper failed. | Check the jumper wires, then **Recover radio** on the Firmware page. Without a jumper: [First install](first-install.md#c-usb-uart-adapter), way C. |
| **wrong radio chip** | The installed firmware is for a board with the other radio chip (ESP32-C6 or ESP32-C5). | Install the right board's firmware over USB-C with the [browser flasher](flash.md). No radio firmware upload fixes this. |
| **RCP did not answer its reset** | The radio stopped answering while Thread ran, and resetting it did not help. The board tries up to three automatic recoveries in 10 minutes, then waits. | Check the antenna and reboot the board. If Thread runs on the built-in radio, you can also upload `c6_rcp.bin` again. For a USB dongle: unplug it and plug it back in. For a wired radio: check its wires and power first, then reboot the board ([more](wired-radios.md#nothing-answering)). The upload doesn't repair a dongle or a wired radio. |
| **resetting the RCP failed** | The board could not reset the built-in radio at boot. | Reboot the board. If it comes back, upload `c6_rcp.bin` again. |
| **an earlier OpenThread start was abandoned: reboot** | Thread got stuck while it started on a radio, and cannot start again before a restart. | Reboot the board. |
| **radio boot timed out**, **OpenThread main loop ended** | The radio didn't come up, or Thread stopped. The board does not retry these by itself. | Check the antenna, then reboot the board. If it comes back, upload `c6_rcp.bin` again. |
| **storage unavailable** | The board's settings storage didn't start. The board runs without Thread rather than restart in a loop. | The board can't read whether it has a [login](security.md), so it is locked even if you never turned one on, and no password or token works. Type `auth reset` on the USB console: that opens the board until its next restart. It now has the default network settings, one untagged network with DHCP: `net show` on the console prints its address. Open the board by that address and update the firmware on the Firmware page. The update restarts the board: if it shows the login again, the new firmware did not help. Or install it over USB-C with the [browser flasher](flash.md), with **Erase the flash first** not ticked. Both keep the settings. Only if that doesn't help, erase the settings: `esptool --chip esp32p4 -p /dev/ttyACM0 erase-region 0x9000 0x10000`, then reboot. That deletes everything the board has stored: the Thread network, the network and radio settings, the login and the tokens have to be set up again. |
| **storage full** | The board's settings storage has almost no room left. Thread stops the board when it cannot save its state, so the board runs without Thread rather than restart in a loop. | A board normally uses a small part of the storage, so please report this. Delete the API tokens you do not need on the Security page, then restart the board. If that doesn't help, erase the settings as for **storage unavailable**: everything the board has stored has to be set up again. |

With a dongle running Thread, **No Thread radio** means it is unplugged: plug it back in, or move Thread to another radio
([Radios](radios.md#unplugging-the-thread-dongle)).

## Common problems

- **The board is unreachable after a network change.** Wait 5 minutes: unconfirmed network settings go back by
  themselves. Or connect USB-C, open the console at 115200 baud (`make monitor` from a checkout) and type `net reset`:
  the board goes back to one port with DHCP and reboots.
- **A page or service answers 403 on one address.** The network that address belongs to does not carry the role
  the request needs: Admin for the web UI, the device API and metrics, Thread management for changing the Thread
  network over REST, USB/IP, Zigbee or the RCP proxy for those. Use the address of a network that carries it, or give
  the network the role on **Hardware › Ethernet** (see [Networking](networking.md#networks-and-roles)). Keeping a
  network trial is refused the same way: do it from a network with Admin.
- **Forgot the admin password.** Run `auth reset` on the USB console. The board is then open to your network until you
  turn the login on again: [Forgot the password](security.md#forgot-the-password).
- **The login is refused with "try again in ... s".** There were too many wrong passwords, from you or from someone else
  on your network. Wait that long. If it goes on, something on your network keeps trying passwords: find it, or use a
  browser that is still logged in ([Limits](security.md#limits)).
- **The login answers `storage_failed`** ("the change could not be stored"), although the password is right. The board
  could not store the new login: its settings storage is broken, or has no room left at all. Tokens go on
  working, and so do the password in an `Authorization: Basic` header (`curl -u admin http://<board>/device/status`) and
  `auth reset` on the USB console.
- **With the login on, each change is refused with "the page was not opened by the board's own address"** (403
  `bad_origin`), although logging in works. You opened the board through a reverse proxy that adds HTTPS or changes the
  host name: with the login on, changes through one are refused. Open the board by its own address, `http://<board>/`
  ([Limits](security.md#limits)).
- **Home Assistant, Prometheus or a script gets 401 or 403 since the login is on.** 401: it sends no token, or one that
  was deleted. 403 with `scope ... cannot ...`: the token is for something else. Create the right one on **System ›
  Security** ([API tokens](security.md#api-tokens)).
- **No IP address.** Check the cable and the switch port (and its VLANs with two networks). The console command `net show`
  prints the interfaces and their addresses.
- **No IPv6 DNS server.** The router must advertise one ([RDNSS](glossary.md)) on the network that carries the Thread
  backbone; servers advertised on the other network are not used, and DHCPv6 is not used for this. Check what the board
  has with `curl http://<board>/device/network`: `dns_servers` lists three entries, and the last one is the advertised
  server, for example `["192.168.1.1",null,"fd12:3456:789a::1"]`. A `null` there means the router advertises none. The
  board's log is not the place to look: it reports changes at most once a minute.
- **A static IPv6 address is not listed on the network's card** (the row ends with "(... not in use)"). Either another
  device on that network already has the address, or the board already has an address in the same /64 (the log then
  says `another interface has an address in its /64`). Pick another address or another /64, or remove the other device
  and then unplug the network cable and plug it back in.
- **A static IPv6 address cannot be reached from another network.** The board has no IPv6 gateway setting: your router
  must send router advertisements on that network and route the /64 there, and its firewall must allow the traffic.
  Also check that no other network uses the /64: one prefix on two networks is a fault in the network, and **the board
  does not detect a static address inside the prefix of the Thread backbone's network**. See
  [IPv6 on a network](networking.md#ipv6-on-a-network).
- **The page does not open by IPv6 on one network.** IPv6 may be **Off** there (**Hardware › Ethernet**): the board then
  has no IPv6 address on it, not even link-local. Use its IPv4 address.
- **Dates show "clock not set".** The board has not reached a time server since it was powered up. On **Hardware ›
  Ethernet**, the Time section says why: **Off** (sync is turned off), or **Server not answering** (the server is
  wrong or unreachable; with a static address, Automatic also needs a DNS server to find `pool.ntp.org`). See
  [Time](networking.md#time).
- **The Overview warns "Thread and Zigbee on the same channel".** Both networks are on the same 802.15.4 channel: they
  work, but each slows the other under load. Move Thread with Home Assistant's **Change channel**, which keeps the
  same network ([how](home-assistant.md#move-the-board-onto-home-assistants-preferred-network); some devices may need
  to be re-joined). Don't form a new Thread or Zigbee network for this: devices stay on the old one and must be paired
  again. See [Thread and Zigbee together](zigbee.md#thread-and-zigbee-together).
- **Home Assistant can't connect, or doesn't list the board.** See [Home Assistant](home-assistant.md#troubleshooting).
- **The Thread pages say "The radio is not working ..., so the Thread network cannot run"** (or Home Assistant gets
  503): the radio is in fault, see above. **"A packet capture is running"**: stop it on the Packet capture page.
- **The board rebooted by itself** and the console showed `supervisor: ... is stuck` or `supervisor: stuck in ...`: the
  board caught a hang and
  restarted. Please [report it](https://github.com/t3hk0d3/esp32-p4-otbr/issues), with the console log if you have it.
- **Pings through the board are slower while the Topology page loads.** Expected: a scan asks every router and adds about
  0.1 s to the slowest replies while it runs.

## Repairing the board

- **The C6 is broken** (its firmware or base image damaged): with the [maintenance jumper](maintenance-jumper.md), press
  **Recover radio** on the Firmware page (the board also tries by itself at boot), then upload `c6_rcp.bin` if the
  Overview asks for it. Without the jumper: [First install](first-install.md#c-usb-uart-adapter), way C.
- **The P4 is broken** (a bad update that didn't roll back): flash it again over USB-C with the
  [browser flasher](flash.md), letting it erase first. This deletes the stored Thread network and network settings. If
  the P4 won't enter download mode, hold BOOT while you press RESET.
- **Back to the factory firmware:** the original firmware is not part of this project; get it from Waveshare or
  Espressif.

## Known limitations

Problems caused outside this project (ESP-IDF, chips, other firmware) are on [Known issues](known-issues.md), for
example the failed updates of firmware 0.6.0 and 0.7.0 on boards with a P4 of revision v3.1 and later.

- **No login by default, and no encryption.** Until you turn the [login](security.md) on, anyone on the network can
  reconfigure the board, read the Thread network key or update its firmware. With it on, passwords and tokens still
  cross the network unencrypted, and the [USB/IP server](usbip.md) and the [RCP proxy](radios.md#rcp-proxy), when on,
  serve whoever connects first. Put the board on a network you trust; with [two
  networks](networking.md#networks-and-roles) keep the one that carries Admin private.
- **Prefix delegation makes Thread devices reachable from the internet** unless your router's IPv6 firewall blocks it.
- **Updates interrupt Thread.** A radio firmware update stops this border router for a few seconds, a board update
  reboots it. Other border routers keep the network up meanwhile.
- **Not yet run on hardware:** way C of the first install.
- **Four or more other IPv6 routers on the network** (your gateway and every other Thread border router count): the board
  keeps track of three and can miss what the others announce. A computer whose IPv6 address comes from a router the
  board missed may then get no answer from Thread devices. It can start after a restart of the board and last until the
  board has talked to several other addresses; restarting the board again can also clear it. Seen once in the hardware
  tests of 1.0.0, with four other routers; 0.8.0 has the same limit.
- **mDNS names:** another device that claims the board's `.local` name can make it rename itself (standard mDNS); see
  [Networking](networking.md#mdns).
- **mDNS reflectors:** a gateway that reflects mDNS between the board's two networks copies each network's records onto
  the other, so every record shows on both. The board cannot prevent that. It ignores its own reflected records and
  keeps its name. See [mDNS on each network](networking.md#mdns-on-each-network).
