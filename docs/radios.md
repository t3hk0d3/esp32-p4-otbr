# Radios and USB dongles

The board has one radio built in: an ESP32-C6 on most [supported boards](first-install.md#supported-boards), an ESP32-C5 on
the ESP32-P4-NANO-WIFI6-DB. The page says which as "ESP32-C6 (built-in)" or "ESP32-C5 (built-in)"; the two behave the
same, and this guide says "the built-in radio" or "the C6" for either. The board also has a
USB-A port for a second one: a USB radio dongle such as the ZigStar OllyZig. A radio module wired to the board's
header is a third kind, see [Wired radios](#wired-radios). Each radio runs in one **mode** that you pick on the **Radios** page:

| Mode | What the radio does |
| --- | --- |
| **Thread border router** (`otbr`) | Runs this board's Thread network. Needs OpenThread [RCP](glossary.md) firmware. One radio at a time. |
| **Zigbee (Ziggurat)** (`ziggurat`, experimental) | Runs the board's own Zigbee coordinator for Home Assistant's ZHA, see [Zigbee coordinator](zigbee.md). One radio at a time; switching into or out of it reboots the board. |
| **RCP proxy** (`rcp-proxy`) | Hands the radio's serial line to another computer over the network, see [RCP proxy](#rcp-proxy). Works with any dongle firmware. |
| **Off** (`off`) | Listed, not used. The built-in radio is held in reset. |

![The C6 and a USB dongle connect to the P4, which runs each radio as Thread, Zigbee, an RCP proxy or off, serving Home Assistant, Matter controllers, ZHA and Zigbee2MQTT](images/radios.svg)

Out of the box the built-in radio runs the Thread border router and a new dongle is off. Without a dongle nothing changes: you
don't need this page.

Thread and the Zigbee coordinator can run at the same time, each on its own radio (for example Thread on the built-in
radio and Zigbee on a USB dongle, or the other way round). A radio runs one mode at a time. Starting or stopping
Zigbee reboots the board, and Thread on the other radio restarts with it. Setting Zigbee on the radio that runs Thread
stops Thread until you set another radio to Thread. An RCP proxy can run beside either.

## Supported dongles

- USB bridges: CP210x, CH34x (CH340) and plain CDC-ACM. Other bridges (FTDI, for example) are listed but can't be used.
- Several dongles can be plugged in, and one is open at a time: see [Several dongles](#several-dongles).
- Tested with the ZigStar OllyZig (CH340 bridge, TI CC2652 with OpenThread RCP firmware).

When you plug a dongle in, the board checks its firmware (under a second for a Thread radio, up to about 4.5 s for one that answers nothing) and shows it in the **Firmware** column:

| The dongle runs | Shown as | Modes it can run |
| --- | --- | --- |
| OpenThread RCP | `spinel`, with its version | Thread border router, Zigbee, RCP proxy, Off |
| Ziggurat firmware | `ziggurat` | RCP proxy, Off |
| Z-Stack (TI) | `znp` | RCP proxy, Off |
| EmberZNet / EZSP (Silicon Labs) | `ezsp` | RCP proxy, Off |
| Anything else | `unknown` | RCP proxy, Off |

`unknown` is not an error: the dongle may run something else, or need a serial speed the board doesn't try. The page
greys out **Thread border router** on Z-Stack and EZSP radios, with the reason. Any other mode the firmware can't run is
refused by the board when you save. If you reflash a dongle elsewhere, unplug and plug it in again so the board checks
it again.

## The Radios page

Open **Hardware › Radios** (`http://<board>/ui/radios`).

- The **table** lists every radio the board knows, with its firmware, mode, state and activity. An unplugged dongle stays
  listed, greyed out, with its settings, and gets them back when you plug it in again. The heading says which radio
  Thread runs on.
- **Configure** opens a radio's settings: the mode cards, the proxy settings and, for a dongle, the serial speed
  (**Baud**) and **Hardware flow control** (CP210x only). **Save** stores the settings, then switches the mode.
- **Forget this radio** (in the dialog of an unplugged dongle) removes it and its settings.

<img src="images/radios.png" width="640" alt="Hardware › Radios page: Thread runs on ESP32-C6 (built-in); the table lists the ESP32-C6 (builtin-c6) with spinel firmware in Thread border router mode, Running, and a USB2.0-Serial dongle (usb-1a86-7523) with spinel 1.4.0 firmware on a CC13XX_CC26XX chip, Off and Idle, each with Configure; below, USB port speed with High-Speed picked">

<img src="images/radios-configure.png" width="480" alt="Configure dialog of the USB dongle: the mode cards Off (picked), Thread border router, RCP proxy and Zigbee (Ziggurat); the serial line with Baud 460800 and Hardware flow control, not supported by this USB bridge; Cancel and Save">

## Several dongles

You can plug in more than one dongle, for example two behind a hub. All of them are listed on the Radios page, but only
one is **open**: the board uses one USB radio at a time, and you pick which.

- The open dongle runs its mode. The others show **Standby**, with their stored mode and the reason ("... is open").
  A standby row is not greyed out: the dongle is plugged in and working, just not open.
- To use a standby dongle, open its **Configure** dialog and pick a mode. The page says "Saving closes *the open
  dongle*; it goes off". With **RCP proxy** the switch happens at once. With **Thread border router** or **Zigbee** the
  board also reboots, and the page says so. Picking **Off** on a standby dongle only stores it.
- **Thread border router** on a standby dongle whose firmware was never detected cannot be picked: the card says
  "Detect it first: set rcp-proxy, then otbr." Pick **RCP proxy** first: the dongle opens and its firmware is detected.
  Then pick **Thread border router**, which tests the dongle before Thread moves to it. **Zigbee** can still be picked.
- If the open dongle runs **Thread border router** or **Zigbee**, a switch never stops it live: the board stores the
  change and reboots, also for **RCP proxy**. Unless you picked that same mode (it then moves to the new dongle), the
  page says "Saving closes *the open dongle*; it goes off and Thread stops. The board reboots." (or Zigbee), and after
  the reboot no radio runs it until you set one.
- Only one USB radio keeps a mode. Picking a mode other than **Off** on a dongle stores every other USB radio **Off**,
  also one that is unplugged. If that one held Thread, the page says "*its name* stops holding Thread": Thread does not
  come back when you plug it in again. Likewise "*its name* stops holding Zigbee" for one that held Zigbee. Picking
  **Thread border router** moves Thread instead. Picking **Zigbee** on a standby dongle moves Zigbee from the open one.
  When an unplugged dongle holds Zigbee, picking **Zigbee** on another radio is refused ("Another radio already runs
  this mode."): forget the unplugged dongle first.
- Unplugging the open dongle opens a standby one, in **Off**, so its firmware is detected. Plugging a dongle back in
  whose stored mode is not **Off** takes the slot from a dongle that was opened in **Off**; it never pushes out a
  dongle that is running a mode.
- Two dongles of the same model that report no serial number get the same id, and the board lists only the first.

## Wired radios

A radio module connected to the board's header over a serial line (UART) is a **wired radio**: a channel of kind `uart`,
`uart-1` or `uart-2`. [Wired radios](wired-radios.md) has the wiring, the pins you may use on each board and how to
add one.

- At most 2 wired radios. They count toward the 8 radios the board remembers: with two wired radios, up to 5 USB
  dongles are remembered, not 7. Adding one when all 8 are used forgets the unplugged dongle in mode Off seen longest
  ago; only when there is none is the add refused (409 `no_free_channel`).
- Like a dongle, a wired radio gets its firmware checked and runs one mode. A spinel RCP can run Thread, Zigbee or the
  RCP proxy; EZSP or ZNP coordinator firmware only the RCP proxy.
- Unlike a dongle, it has no plug: it stays listed until you delete it. Its wiring changes (and it is deleted) only while its mode is
  **Off**. The "one USB radio keeps a mode" rule does not apply to it.
- A wired radio on GPIO 4, 5 or 22 is locked (off, in fault) after a restart with the maintenance jumper on in the
  settings; see [Wired radios](wired-radios.md#the-maintenance-jumpers-pins).
- [USB/IP](usbip.md) leaves a wired radio alone.
- The list order is: the built-in radio, the wired radios, the USB dongles.
- Add one on the Radios page (**Add a wired radio**) or over the API:
  see [Wired radios](wired-radios.md#add-a-wired-radio).
- Before you go back to an older release, set the wired radios off ([Wired radios](wired-radios.md#going-back-to-an-older-release)).

## USB port speed

The P4's USB port can run at [High-Speed](glossary.md) (480 Mbit/s) or at Full-Speed only (12 Mbit/s). Radio dongles are Full-Speed
devices. A High-Speed USB hub cannot pass them on to the board: a dongle behind a hub is dropped. Full-Speed only makes
the port, and a hub on it, run at 12 Mbit/s, which they can use.

- On the **Radios** page, **USB port speed** picks **High-Speed** or **Full-Speed**, and says what it costs. A
  change applies after a restart; the page offers **Restart now**.
- The ESP32-P4-WIFI6-DEV-KIT and ESP32-P4-Module-DEV-KIT start at Full-Speed, since their USB port can sit behind
  a hub. The other boards start at High-Speed.
- **The cost:** everything on the port runs at 12 Mbit/s, and a High-Speed device exported over [USB/IP](usbip.md), a
  flash drive for example, is slower. Radios are not affected.
- When a hub is attached and the port is at High-Speed, the page says that radios behind the hub need Full-Speed.
  A hub is not a radio and is not listed in the table.
- A hub that stops answering is recovered by switching the USB port off and on again: every USB device restarts, and
  dongles come back within seconds.
- **Hub or direct port:** on the two DEV-KITs, jumper **H3** puts the port either behind the CH334F hub (3 USB-A ports)
  or on one direct USB-A port: the **bottom socket of the stack next to the Ethernet jack**. On the boards checked, the
  cap on **DEVICE** selects the hub, and the cap on HOST (or no cap) the direct socket. **Move H3 only with the board
  off**: moved while it runs, the board can crash and restart (a limit of the USB host stack).

??? note "From the command line"
    ```
    curl http://<board>/device/usb
    curl -X PUT -d '{"speed": "full"}' http://<board>/device/usb
    ```

    `full` or `high`; the answer says whether a restart is needed ([HTTP API](api.md#usb-port-speed)). While the board's
    [login](security.md) is on, both calls need a [token](security.md#use-a-token): the first one for Monitoring or with
    full control, the second with full control.

## USB/IP

With the [USB/IP server](usbip.md) on, the USB-A port is exported to the network and no radio runs on it. The USB
channels are listed as `unavailable` with the reason "USB is exported over USB/IP" (the Radios page links to the USB/IP
page); `PUT /device/channels/{id}` with a `mode` is refused with 409 `usbip_enabled`. Baud, flow control and proxy
settings can still be changed. The page does not offer "Forget this radio" while USB/IP is on;
`DELETE /device/channels/{id}` still forgets an unplugged dongle. The stored modes apply again when USB/IP is turned
off. USB/IP cannot be turned on while a USB channel stores `otbr` or `ziggurat` (409 `usb_channel_in_use`).
`GET /device/channels` has a top-level `usbip` flag.

## Moving Thread to another radio

To move the Thread border router from the built-in radio to a dongle (or back): open **Configure** on the radio that should run it,
pick **Thread border router** and press **Move Thread here**.

- The board first checks that the new radio answers as an OpenThread RCP. If it doesn't, nothing changes.
- Thread then stops on the old radio and starts on the new one, with the same network: no reboot, no re-pairing. Thread
  devices lose this border router for a few seconds; other border routers keep the network up meanwhile.
- The move takes up to about a minute. The page follows it and shows the result. The old radio is set to **Off**.
- If Thread doesn't start on the new radio, it stays bound there and the board shows a radio fault: try again, or move
  Thread back.
- When the new radio runs Zigbee, the move is different: there is no check first, and saving reboots the board. After
  the reboot Thread runs on the new radio, Zigbee is stopped and the old radio is **Off**. Thread devices lose the
  border router for about 20 s.

<img src="images/radios-move.png" width="480" alt="Configure dialog of the USB dongle with Thread border router picked: a note says saving moves Thread from ESP32-C6 (built-in) to this radio, Thread devices lose the border router for a few seconds, the network and its settings stay the same; Cancel and Move Thread here">

The same way, picking **Thread border router** on a radio while no radio runs it starts Thread there, and picking another
mode on the Thread radio stops Thread.

### Unplugging the Thread dongle

- The board does not reboot. Its Thread status becomes **No Thread radio**, the Thread pages and Home Assistant's integration
  get "no radio in OTBR mode", and everything else keeps working.
- Plug the dongle back in: Thread starts on it again with the same network.
- The board does not fall back to the built-in radio by itself. To use it, move Thread there.
- A dongle that stays plugged in but stops answering is reopened and reset; after three failed tries the board shows a
  radio fault. Unplug and replug it, or send its mode again over the API (`PUT /device/channels/{id}`).

## RCP proxy

In **RCP proxy** mode another computer uses the board's radio over the network, as if the radio were plugged into it.
Use it for:

- **Zigbee2MQTT** or another Zigbee host with a dongle running Z-Stack or EZSP firmware.
- An **OpenThread border router on Linux** (`otbr-agent`) that drives the built-in radio or a dongle with OpenThread RCP firmware.

![RCP proxy: a radio on the board is served over TCP or UDP to another computer running Zigbee2MQTT, ZHA or otbr-agent](images/rcp-proxy.svg)

Settings in the Configure dialog:

| Setting | Choices |
| --- | --- |
| **Direction** | **Listen** (default): the other computer connects to the board, on **Local port** (default 6638). **Connect**: the board dials out to **Host** and **Remote port**. |
| **Network adapter** | **TCP** (default) or **UDP**. |
| **Framing** (UDP only) | **HDLC frames** (default, one frame per datagram) or **Raw** (for testing only: loss corrupts the stream). |

One computer at a time: while one is connected, others are turned away. Ports 80 and 179 can't be used, and two radios
can't listen on the same port.

Host settings, with the board listening on TCP port 6638 (the `otbr-agent` one is tested on the board; the others are
the hosts' usual settings for a network-attached radio):

- **Zigbee2MQTT:** `serial: { port: "tcp://<board>:6638", adapter: "zstack" }` (or `ember` for EZSP firmware).
- **ZHA with a Z-Stack or EZSP dongle:** serial device path `socket://<board>:6638`.
- **otbr-agent:** `socat -d pty,raw,echo=0,link=/tmp/ttyRCP tcp:<board>:6638`, then
  `otbr-agent 'spinel+hdlc+uart:///tmp/ttyRCP?uart-baudrate=460800'`.

The built-in radio speaks to the board over SPI, not a serial line; in proxy mode the board turns its frames into the HDLC byte
stream a serial RCP sends, and resets the radio when a new computer connects, so the host sees a fresh radio.

!!! warning "No login"
    The proxy has no password and no encryption, also when the board's [login](security.md) is on: anyone who can reach
    the port can drive the radio. Serve it only on a network you trust. The board refuses connections that start like a
    web request, so a web page in a browser can't use it.

If the board can't listen (the port is taken) or can't reach the host, the radio shows **Backoff** with the reason, and
the board keeps retrying.

## Updating the built-in radio's firmware

A radio firmware upload on the Firmware page ([Updates](updates.md#radio-firmware)) restarts whatever runs on the built-in
radio: Thread, Zigbee or the proxy. The upload is refused while a proxy client is connected to it: disconnect it first.
The file is the radio chip's own: `c6_rcp.bin` for a C6, `c5_rcp.bin` for the C5. The other chip's file is refused with
`wrong_radio_chip` before anything is erased.
A dongle's firmware is updated with its own tools, not through the board.

## More

- The API: `GET /device/usb`, `GET /device/channels`, `POST /device/channels`, `PUT /device/channels/{id}`, `GET /device/pins`
  ([HTTP API](api.md#radio-channels)). The API calls a
  radio a **channel**: `builtin-c6` for the C6 (`builtin-c5` for the NANO-WIFI6-DB's C5), `usb-<vid>-<pid>[-<serial>]` for a dongle,
  `uart-1` or `uart-2` for a wired radio.
- How detection, moves, unplugs and the proxy work in detail: [Internals](reference/internals.md#radios).
