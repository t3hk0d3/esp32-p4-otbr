# Zigbee coordinator (experimental)

!!! warning "Experimental"
    Pairing a device and controlling a sleepy one worked in our tests with the built-in C6, the built-in C5 and an
    nRF52840 USB dongle. ZHA in Home Assistant was not tested with the Ziggurat version in this release. On the built-in
    C6, about one request in 2,400 to 3,500 gets no answer from the radio, for a reason we don't know yet: the command
    fails, the board resets the radio, and Zigbee goes on. Don't rely on Zigbee mode for a network you can't afford to
    lose, and keep ZHA's backups.

In Zigbee mode a radio of the board is a Zigbee coordinator for Home Assistant's ZHA integration. The other radio can
keep running the Thread border router (see [Thread and Zigbee together](#thread-and-zigbee-together)). The Zigbee stack
(Ziggurat) runs on the board itself; ZHA talks to it over the network. The radio is the built-in one (a C6, or the C5 of
the NANO-WIFI6-DB), or a USB dongle or [wired radio](wired-radios.md) with OpenThread RCP firmware: the same radio
hardware serves both Thread and Zigbee. Ethernet, the web UI, updates and the diagnostics work as before.


## Choosing it

On **Hardware › Radios** set the mode of the radio to **Zigbee (Ziggurat)** (`ziggurat`), or `PUT /device/channels/<id>`
with `{"mode": "ziggurat"}` (the built-in radio is `builtin-c6` or `builtin-c5`, a USB dongle
`usb-<vid>-<pid>[-<serial>]`, a wired radio `uart-1` or `uart-2`). Changing into or out of Zigbee mode reboots the
board. When the board is back, **Zigbee › Coordinator** and the status strip's Zigbee light show the coordinator
running.

A radio in Zigbee mode is not a Thread radio. When no other radio runs Thread (for example, the built-in radio is the
Zigbee radio and no other radio is set to `otbr`), Thread does not run on the board: the Thread menu group is dimmed,
its pages say there is no Thread network, and the Thread REST API does not serve a network, so Home Assistant's
OpenThread Border Router integration has nothing to talk to. Setting a radio to `otbr` (the built-in one, a dongle or a
wired radio) brings Thread back with the dataset the board had stored.

## Connecting Home Assistant

ZHA needs the path `ws://<board>/zigbee`. **Zigbee › Coordinator**, under **Connect Home Assistant**, shows the exact
path with a **Copy** button; so does the Overview's Zigbee panel. With two networks the address must be one of a network
that carries the Zigbee role; the web UI shows the right one (the page's own address with one network).

If the board's [login](security.md) is on, or you plan to turn it on, use a path with a token in it instead: press
**Connect Home Assistant** on that page, then **Create token**, and copy the path. It looks like
`ws://zha:<token>@<board>/zigbee`. Do this **before** you turn the login on: without a token ZHA loses its connection.

Adding ZHA with such a path was checked with Home Assistant 2026.11.1. The names of menus and fields below are from the
source code of 2026.12.3, and the steps for a ZHA that already uses the board were not tried.

### ZHA is not set up yet

In Home Assistant, open **Settings > Devices & services**.

1. Choose **Add integration**, then **Zigbee Home Automation**.
2. At the serial port, choose **Enter manually** and paste the path.
3. When it asks for the **Adapter type**, choose **Ziggurat**.
4. Leave the port settings as they are and submit.

ZHA forms a new network (the stack keeps no state of its own: ZHA's database holds the network settings) or restores one
from a backup.

### ZHA already uses this board

Follow these steps to give an existing ZHA a new path, for example one with a token.

!!! warning "Do not add ZHA again"
    Adding ZHA a second time is Home Assistant's way to move to a new adapter: it first resets the adapter it used
    before. Here that is this same board, and its Zigbee settings are gone.

In Home Assistant, open **Settings > Devices & services**.

1. Open **Zigbee Home Automation**, choose **Configure** and submit.
2. Choose **Change the current adapter's settings**.
3. Go on with steps 2 to 4 above: **Enter manually** and the path, **Ziggurat**, the port settings as they are.
4. If it asks how to migrate, choose **Migrate manually**, then **Keep adapter network settings**.

The last step matters, because the other choices write to the board:

- **Migrate automatically (recommended)** writes a backup over the network that is running. An older backup sets the
  network's message counters back, and your Zigbee devices then ignore the coordinator.
- **Erase network settings and create a new network** does what it says: you would have to pair every Zigbee device
  again.

The token can show up in a diagnostics download of ZHA and in Home Assistant's debug log. Take it out before you share
one.

### Good to know

Other zigpy-based software works the same way if it has the Ziggurat adapter. Zigbee2MQTT is not zigpy-based and has no
Ziggurat adapter: give it a USB dongle or a wired radio with Z-Stack or EZSP firmware in `rcp-proxy` mode instead (see
[RCP proxy](radios.md#rcp-proxy)).

One client at a time. A second client that connects takes the connection over: the first one is dropped. The Coordinator
page shows the current client and the last one.

!!! warning "Open by default"
    While the board's [login](security.md) is off, anyone who can reach the board can control your Zigbee network. With
    it on, ZHA needs a token. The connection is not encrypted either way: keep the board off networks you do not trust.
    It is served on the networks that carry the Zigbee role ([Networking](networking.md#networks-and-roles)); on any
    other network it is refused with 403.

## The Coordinator page

**Zigbee › Coordinator** shows the state (starting, running, no radio, incompatible) with the radio, since when it runs
and its resets; the path for ZHA with a **Copy** button, and what to do when ZHA already uses this board; the connected
or last client; the network ZHA formed (Zigbee channel, PAN ID, transmit power); radio traffic; the memory the stack
uses; and the radio firmware. While a radio runs Zigbee, the Overview has a Zigbee panel with the state, the client and
the path. API: `GET /device/zigbee`.

<img src="images/dashboard-zigbee.png" width="640" alt="Zigbee › Coordinator page with Thread off: Coordinator running on channel 20 on the ESP32-C6 (built-in), ZHA connected; Connect Home Assistant with the ws:// path, Copy, the warning not to add ZHA again when it already uses this board, and the button Connect Home Assistant; the connected client; the network as ZHA set it; radio traffic; the memory the coordinator uses; the radio firmware">

## Radio resets and loss

- **Reset.** When the radio resets (the C6 restarts, a dongle is reopened), the board sets the radio up again by
  itself (it replays the radio configuration) and the client stays connected. ZHA sees no event. A transmit that was
  in flight fails, as a lost frame does. `counters.rcp_resets` counts them.
- **Radio gone.** When the radio disappears (a dongle is unplugged, the C6 is held in reset) the state is
  `no_radio` with a reason. A firmware push or ROM recovery of the C6 pauses it the same way, with the reason "radio
  reinit: firmware push" ("radio reinit: ROM recovery"; before the first start, "radio reinit: boot steps"). The board does not reboot, the stack keeps running and the client stays
  connected; transmits fail meanwhile. When the radio returns, the board replays the radio configuration and the
  state is `running` again. The push answers only then: 502 `restart_failed` "the image is installed, but Zigbee did
  not start on it: <reason>" when Zigbee does not run on the new firmware.
- **Firmware that does not fit.** A radio whose firmware cannot run the stack shows `incompatible` with the reason.

## Thread and Zigbee together

Thread and the Zigbee coordinator can run at the same time on separate radios: one radio in `otbr`, the other in
`ziggurat`, in either order. Each keeps running when the other's radio is unplugged, fails or is updated.

- Starting or stopping Zigbee reboots the board, and Thread on the other radio restarts with it: Thread devices lose
  the border router for about 20 s. The Radios page says so before you save. Moving Thread onto the radio that runs
  Zigbee is also a reboot, and Zigbee stops.
- Setting Zigbee on the radio that runs Thread does not restart Thread: it stops, and its devices have no border router
  from this board until you set another radio to Thread.
- Keep the two networks on different 802.15.4 channels. Thread's channel is its dataset's, Zigbee's is the one ZHA
  formed on. When they are the same, the Coordinator page and the Overview show a warning: both work, but each slows the other
  under load.
- Before going back to a firmware older than this feature, turn Zigbee off (or Thread): older firmware never runs both
  and was not tested booting with both stored.

## Limits

- One Zigbee radio at a time; a second radio in Zigbee mode is refused.
- No settings on the board: the network (Zigbee channel, PAN ID, keys) is ZHA's. Resetting the board forgets the network, so
  keep ZHA's backups.
- Mode changes into and out of Zigbee reboot the board.
