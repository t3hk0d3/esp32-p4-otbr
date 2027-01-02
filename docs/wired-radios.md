# Wired radios

A **wired radio** is a radio module you connect to the board's 40-pin header (the NANO boards: the P1 and P2 headers)
with four wires or more, a serial line. It works like a USB dongle: it is listed on the **Radios** page, the board
checks its firmware, and it runs one [mode](radios.md). Use it when you have no free USB port, or a module that has no
USB: an nRF52840 board running OpenThread RCP firmware, an EFR32 module, a CC2652P board.

The **Hardware › Radios** page adds, rewires, renames and deletes a wired radio and sets its mode, speed and flow
control: see [On the Radios page](#on-the-radios-page). Everything also works over the
[HTTP API](api.md#radio-channels), as the `curl` examples below show.

- At most **2** wired radios. The first one is `uart-1` (the P4's UART2), the second `uart-2` (UART3). A deleted id is
  free for the next one you add.
- A wired radio is one of the board's 8 remembered radios. With two wired radios the board remembers up to 5 USB
  dongles, not 7.
- Order in the lists: the built-in radio, the wired radios, then the USB dongles.
- [USB/IP](usbip.md) does not touch a wired radio: it keeps working while the USB port is exported.

## What fits

What the module runs decides what the board can do with it:

| The module runs | Modes |
| --- | --- |
| OpenThread RCP (spinel): nRF52840 `ot-rcp`, an EFR32 RCP | Thread border router (`otbr`), Zigbee (`ziggurat`), RCP proxy (`rcp-proxy`), Off |
| EZSP or ZNP coordinator firmware: an EFR32 NCP, a CC2652P with Z-Stack | RCP proxy and Off only |

A module with coordinator firmware serves a Zigbee host on another computer: ZHA or Zigbee2MQTT connects to the
board's proxy port ([RCP proxy](radios.md#rcp-proxy)). `otbr` and `ziggurat` on a wired radio whose firmware was not
detected are refused (409 `incompatible`).

## Wiring

Four wires: TX, RX, 3V3 and GND. The lines cross: the **board's TX goes to the module's RX**, and the **board's RX to
the module's TX**. Wire GND to a header ground pin, and give the module power from a 3V3 pin of the header: pin 1 on
the 40-pin header; P1-1, P1-17 or P2-5 on the NANO boards ([their power pins](#esp32-p4-nano)).

!!! warning "Power"
    The header's 3V3 is not made for a heavy load. A module with a power amplifier (a CC2652P, an EFR32 with a PA) can
    draw well over 100 mA when it sends. Power such a module from its own supply (and share the ground) instead of the
    header.

The module's serial line is 3.3 V. Do not connect a 5 V line.

The roles, as GPIO numbers of the P4 (see [the header tables](#header-pins-per-board) for which ones you may use):

| Role | Needed | What it is |
| --- | --- | --- |
| `tx` | yes | The board's transmit pin. Goes to the module's RX. |
| `rx` | yes | The board's receive pin. Goes to the module's TX. |
| `rts`, `cts` | both or neither | Hardware flow control. The board's RTS goes to the module's CTS, the board's CTS to the module's RTS. |
| `reset` | no | The module's reset input. Active low, open-drain, see [Reset](#reset). |

The line is 8N1. `baud` is one of 38400, 57600, 115200, 230400, 460800, 921600, 1000000 or 2000000. When you leave it
out, the board takes the speed at which the module answered the firmware check, or 460800 when nothing answered.

The check itself only tries 460800 and 115200, whatever `baud` says. A module at another speed shows no firmware and can
only run the RCP proxy: for Thread or Zigbee, build its RCP firmware for 460800 or 115200.

### Firmware settings

The usual serial settings of common module firmware. A build can differ: its own notes come first.

| Firmware | Speed | Flow control | Source |
| --- | --- | --- | --- |
| Espressif `ot_rcp` (the ESP-IDF example) | 460800 | off | ESP-IDF v6.1.1, `examples/openthread/ot_rcp/main/esp_ot_config.h` |
| nRF52840 `ot-rcp` built from OpenThread's `ot-nrf528xx` | 115200 | on: wire RTS and CTS | [`transport-config.h`](https://github.com/openthread/ot-nrf528xx/blob/main/src/nrf52840/transport-config.h) |
| Another nRF52840 RCP build (nRF Connect SDK, a vendor's) | check your firmware's notes | check your firmware's notes | |
| EFR32 spinel RCP (Silicon Labs) | 460800 | check your firmware's notes | [Silicon Labs: the border router host's default](https://docs.silabs.com/openthread/2.7.2/using-sl-rcp-with-openthread-border-router/03-build-and-installation-instructions-for-the-border-router-host) |
| CC2652P with Z-Stack (ZNP) | 115200 | off | [Zigbee2MQTT's defaults](https://www.zigbee2mqtt.io/guide/configuration/adapter-settings.html) |
| EFR32 with EZSP (NCP) firmware | 115200; some builds 57600 | check your firmware's notes | [Zigbee2MQTT's defaults](https://www.zigbee2mqtt.io/guide/configuration/adapter-settings.html) |

When the firmware uses flow control, wire RTS and CTS and set `"flow_control": true`.

### Flow control

`"flow_control": true` needs RTS and CTS wired; without them it is refused (400 `bad_value`). Wire them when the
firmware uses hardware flow control, and when you run a fast line (921600 and above).

### Reset

With a reset pin the board resets the module by pulling the pin **low** for a short pulse and then letting go. The pin
is **open-drain**: the board never drives it high, so the module's own pull-up (or its reset button) holds it high. A
module with no pull-up on its reset input needs one (10 k to 3V3).

Without a reset pin the board "resets" the module by closing and opening the serial line again. That does not restart
the module's firmware: some firmware stays in whatever state it was. A reset pin is worth the wire.

## Add a wired radio

### On the Radios page

On **Hardware › Radios** (`http://<board>/ui/radios`):

1. Press **Add a wired radio**. The button is greyed when the board already has two.
2. Give the radio a name, and pick the header pins for **Board TX → radio RX** and **Board RX ← radio TX**. The lists
   show the pins by their number on the header and their GPIO. A pin you cannot use is greyed, with the reason.
3. Pick a **Reset (active low)** pin and the **RTS / CTS** pins if you wired them. They are optional; RTS and CTS go together.
4. Press **Add radio**. The radio's row says "Checking…" and then shows the firmware the board found (about 3 s). A
   row that says "no answer" means nothing answered on the pins: check that TX and RX cross, and the speed.
5. Press **Configure** on its row to pick a mode.

The same dialog changes the radio later:

- **Name** renames it.
- **Wiring** moves it to other pins. This works only while its mode is **Off**: set Off and save first.
- **Serial line** sets the speed and hardware flow control (which needs RTS and CTS).
- **Delete this radio** removes it with its settings, also only while its mode is Off.

After a wiring fix that keeps the same pins, the board checks the radio again at its next restart.

### Over the API

`POST /device/channels` with the kind, a name and the pins. The example is an ESP32-H2 running Espressif's `ot_rcp`
(460800, no flow control) on GPIO 23 (board TX), 21 (board RX) and 20 (reset), which are usable on all five boards:

```
curl -X POST -d '{"kind": "uart", "label": "ESP32-H2 RCP", "pins": {"tx": 23, "rx": 21, "reset": 20}, "baud": 460800}' \
  http://<board>/device/channels
```

The answer is 201 with the new channel (`uart-1`, mode `off`). The board then checks the module's firmware as it does for
a dongle on plug-in, and the **Firmware** column of the Radios page shows what it found, after up to about 4.5 s.
Then pick a mode on the Radios page, or:

```
curl -X PUT -d '{"mode": "otbr"}' http://<board>/device/channels/uart-1
```

While the board's [login](security.md) is on, these calls need a [token](security.md#use-a-token) with full control.

`GET /device/pins` lists the header's pins with their GPIO, whether you may use them and who uses them
([HTTP API](api.md#radio-channels)).

- `label` is the name shown on the Radios page; it must not be empty. `baud` and `flow_control` are optional.
- Other keys at the top level of the body are ignored. An unknown key inside `pins` is refused: 400 `bad_value` with
  `pins.<key>` as the detail, so a typo such as `rtss` does not silently drop flow control.
- A pin is refused when it is not usable on this board (409 `pin_unavailable`, with the reason) or when the other wired
  radio uses it (409 `pin_taken`). A third wired radio is 409 `no_free_port`.
- When all 8 channel slots are used, the board forgets the unplugged USB dongle in mode `off` it saw longest ago to
  make room. Only when there is none is the add refused, 409 `no_free_channel`: forget an unplugged dongle first.

### Rewire, rename, delete

- **Rewire** (`pins` in a `PUT`) and **delete** only while the radio's mode is **off**. Otherwise they are refused (409
  `in_use`): set the mode off first. While Thread is being moved onto the radio, a rewire is refused as 409 `busy` and a delete as 409 `in_use`.
- `pins` in a `PUT` is the whole wiring: a role you leave out is unwired. A `PUT` with the same pins as before changes
  nothing.
- **Rename** (`label`), `baud`, `flow_control`, the mode and the proxy settings can change any time.
- A Thread start, move or stop goes **alone**: with `label`, `baud`, `flow_control`, new `pins` or `rcp_proxy` in the
  same `PUT` it is refused (400 `bad_value`, before anything changes). Send them in a request of their own.

```
curl -X PUT -d '{"mode": "off"}' http://<board>/device/channels/uart-1
curl -X PUT -d '{"pins": {"tx": 23, "rx": 21, "reset": 32}}' http://<board>/device/channels/uart-1
curl -X DELETE http://<board>/device/channels/uart-1
```

A wired radio's wiring is stored outside the list of USB dongles, and survives reboots and updates.

## Nothing answering

A radio that answers nothing shows no firmware, with the reason

> no answer: check board TX goes to radio RX and RX to TX, and the baud

and after three resets in a row with nothing received in between the channel is in fault:

> no answer after 3 resets: check board TX goes to radio RX and RX to TX, and the baud

The board then stops resetting it. The same happens with nothing wired at all. Check, in this order:

1. TX and RX are crossed: board TX to module RX, board RX to module TX.
2. The ground is shared, and the module has power.
3. The module's firmware runs at 460800 or 115200: the firmware check tries no other speed. If you set
   `baud` yourself, it must be the speed the firmware uses, in every mode: the check can find the firmware at the other
   speed, but the board then goes back to yours.
4. With flow control on, RTS and CTS are wired, and cross like TX and RX.
5. The reset pin goes to the module's reset input, not to a boot pin.

While there is no firmware, `rcp-proxy` and `off` can still be picked; `otbr` and `ziggurat` are refused until the board
has seen a spinel RCP. The reason shows only while the radio does not run: in `rcp-proxy` the channel is `running`
without it, and its error is then the proxy's, as on a USB dongle.

**After you fix the wiring** with the same pins, the board checks the radio again at its **next boot**: restart the
board, or delete the radio and add it again. (If you changed the pins, the rewire checks it at once.) There is no "check
again" button yet. A `PUT` of the same pins is no change, and does not check again.

To open a radio that is in fault after three resets without a restart, send its mode again over the API, for example
`{"mode": "otbr"}` in a `PUT`. This does not repeat the firmware check.

On a wired radio the channel's `uart_errors` counter counts receive FIFO overflows: bytes lost because the board fell
behind. A rising count asks for flow control or a lower speed. A wrong speed does not count there: it shows as no
answer, or as rising `rx_errors` (HDLC frames with a bad CRC).

## Going back to an older release

Set the wired radios **off** first. An older build does not know them and never sees them; they are kept, and come
back when you update again. But a mode a wired radio held does not run on the older build: Thread, if it ran on a wired
radio, is off there until you set it on another radio.

## The maintenance jumper's pins

GPIO 4, 5 and 22 are where the optional [maintenance jumper](maintenance-jumper.md) goes. The jumper is **on** in the
settings by default (also after an update from an older release), and then a wired radio cannot use those pins: adding
one or rewiring one onto them is refused (409 `pin_unavailable`, `pins.tx: GPIO 4 is used by the maintenance jumper (on in
settings)`). With the jumper off the board never listens on or drives them, and a wired radio may use them.

The setting is changed on the Radios page (**Configure** on the built-in radio, **Maintenance jumper**)
or with `PUT /device/radio/jumper`, and applies at the next restart; the answer
says `restart_required` and lists, when you turn it on, the wired radios the next restart will switch off in `disables`. `GET /device/pins` shows the
three pins as not usable while the jumper is on now or will be after the restart.

Turning the jumper **on** while a wired radio uses one of these pins is accepted, and the radio keeps running until the
restart. At the restart the board **locks** it:

- its mode is stored `off`, so Thread, Zigbee or the RCP proxy on it does not start, and nothing moves them to another
  radio;
- it is listed in `fault` with the reason above, its UART is not opened, and `uart.locked` is true in
  `GET /device/channels`;
- a mode other than `off` is refused (409 `pin_unavailable`); renaming, deleting and setting it `off` work;
- rewiring it onto pins clear of 4, 5 and 22 unlocks it (it stays `off`, unless the same PUT sets a mode: that mode
  applies, except `otbr`, which is refused with new pins: rewire first, then set `otbr` in a second PUT; after a
  rewire alone, set the mode again); turning the jumper off unlocks it at the next restart (it stays `off` too).

Nothing switches the radio back on by itself.

!!! warning "Remove the jumper wires before you turn the setting off"
    With the wires still fitted, a wired radio on GPIO 4 drives against the C6's TX, and one on GPIO 22 can hold the
    C6's BOOT low at its next reset, which leaves the built-in radio in download mode until the board restarts. The
    board cannot see the wires once it stops listening.

## Header pins per board

The tables list every GPIO that reaches a header, in header order: the odd pins in the left column and the even pins in
the right one, one row for each pair of pins. A pin you may use is marked in **bold**. The others say why not.

- Every board also refuses GPIO 0 and 1 (the 32.768 kHz crystal's pins), the console, the built-in radio's lines,
  Ethernet, the USB data pads, the strapping pin GPIO 36 and, because they run at 1.8 V, GPIO 46 to 48.
- GPIO 4, 5 and 22 are the maintenance jumper's pins. They are refused while the jumper is on in the settings (the
  default), and usable when it is off: see [The maintenance jumper's pins](#the-maintenance-jumpers-pins).
- The tables come from Waveshare's schematics; the source of each is noted in `p4/components/board_header/boards.c`. The
  numbering of the 40-pin header was checked on an ESP32-P4-Module-DEV-KIT; the rest was read, **not checked on a
  board**.
- A board whose header is not mapped yet allows no wired radio (409 `pin_unavailable`, "this board's header is not
  mapped yet"). All five supported boards are mapped.
- The pin numbers are the ones of Waveshare's pinout of the board (the NANO boards: the names on the schematic). Some
  boards print signal names only on the PCB: check a pin against the pinout page before you wire.

### ESP32-P4-WIFI6-POE-ETH

The 40-pin header; pin 1 is 3V3 and pin 2 is 5V. Pinout: [Waveshare's page for the board](https://docs.waveshare.com/ESP32-P4-WIFI6-POE-ETH).

| Odd pins (left row) | Even pins (right row) |
| --- | --- |
| 3: GPIO 7, on-board part |  |
| 5: GPIO 8, on-board part |  |
| **7: GPIO 23, usable** | 8: GPIO 37, console |
|  | 10: GPIO 38, console |
| **11: GPIO 21, usable** | 12: GPIO 22, usable when the maintenance jumper is off |
| **13: GPIO 20, usable** |  |
| 15: GPIO 6, built-in radio | 16: GPIO 5, usable when the maintenance jumper is off |
|  | 18: GPIO 4, usable when the maintenance jumper is off |
| **19: GPIO 3, usable** |  |
| **21: GPIO 2, usable** | 22: GPIO 1, on-board part |
| 23: GPIO 0, on-board part | 24: GPIO 36, boot strap |
|  | **26: GPIO 32, usable** |
| 27: GPIO 24, USB | 28: GPIO 25, USB |
| **29: GPIO 33, usable** |  |
| 31: GPIO 26, USB | 32: GPIO 54, built-in radio |
| 33: GPIO 48, 1.8 V |  |
| 35: GPIO 53, on-board part | 36: GPIO 46, 1.8 V |
| 37: GPIO 47, 1.8 V | 38: GPIO 27, USB |
|  | 40: GPIO 45, on-board part |

### ESP32-P4-WIFI6-DEV-KIT

The 40-pin header, the same as the POE-ETH's; pin 1 is 3V3 and pin 2 is 5V. GPIO 32 and 33 also go to the I3C connector, with pull-ups to 3V3 that a UART line tolerates. Pinout: [Waveshare's page for the board](https://docs.waveshare.com/ESP32-P4-WIFI6-DEV-KIT).

| Odd pins (left row) | Even pins (right row) |
| --- | --- |
| 3: GPIO 7, on-board part |  |
| 5: GPIO 8, on-board part |  |
| **7: GPIO 23, usable** | 8: GPIO 37, console |
|  | 10: GPIO 38, console |
| **11: GPIO 21, usable** | 12: GPIO 22, usable when the maintenance jumper is off |
| **13: GPIO 20, usable** |  |
| 15: GPIO 6, built-in radio | 16: GPIO 5, usable when the maintenance jumper is off |
|  | 18: GPIO 4, usable when the maintenance jumper is off |
| **19: GPIO 3, usable** |  |
| **21: GPIO 2, usable** | 22: GPIO 1, on-board part |
| 23: GPIO 0, on-board part | 24: GPIO 36, boot strap |
|  | **26: GPIO 32, usable** |
| 27: GPIO 24, USB | 28: GPIO 25, USB |
| **29: GPIO 33, usable** |  |
| 31: GPIO 26, USB | 32: GPIO 54, built-in radio |
| 33: GPIO 48, 1.8 V |  |
| 35: GPIO 53, on-board part | 36: GPIO 46, 1.8 V |
| 37: GPIO 47, 1.8 V | 38: GPIO 27, USB |
|  | 40: GPIO 45, on-board part |

### ESP32-P4-Module-DEV-KIT

The 40-pin header, the same as the WIFI6-DEV-KIT's; pin 1 is 3V3 and pin 2 is 5V. GPIO 32 and 33 also go to the I3C connector, with pull-ups to 3V3 that a UART line tolerates. Pinout: [Waveshare's page for the board](https://docs.waveshare.com/ESP32-P4-Module-DEV-KIT).

| Odd pins (left row) | Even pins (right row) |
| --- | --- |
| 3: GPIO 7, on-board part |  |
| 5: GPIO 8, on-board part |  |
| **7: GPIO 23, usable** | 8: GPIO 37, console |
|  | 10: GPIO 38, console |
| **11: GPIO 21, usable** | 12: GPIO 22, usable when the maintenance jumper is off |
| **13: GPIO 20, usable** |  |
| 15: GPIO 6, built-in radio | 16: GPIO 5, usable when the maintenance jumper is off |
|  | 18: GPIO 4, usable when the maintenance jumper is off |
| **19: GPIO 3, usable** |  |
| **21: GPIO 2, usable** | 22: GPIO 1, on-board part |
| 23: GPIO 0, on-board part | 24: GPIO 36, boot strap |
|  | **26: GPIO 32, usable** |
| 27: GPIO 24, USB | 28: GPIO 25, USB |
| **29: GPIO 33, usable** |  |
| 31: GPIO 26, USB | 32: GPIO 54, built-in radio |
| 33: GPIO 48, 1.8 V |  |
| 35: GPIO 53, on-board part | 36: GPIO 46, 1.8 V |
| 37: GPIO 47, 1.8 V | 38: GPIO 27, USB |
|  | 40: GPIO 45, on-board part |

### ESP32-P4-NANO

Two 2x13 headers, P1 and P2, named as on the schematic. Pinout: [Waveshare's page for the board](https://docs.waveshare.com/ESP32-P4-NANO).

Power and ground, from the schematic:

- **3V3**: P1-1, P1-17 and P2-5.
- **GND**: P1-6, P1-9, P1-14, P1-20, P1-25 and P2-3, P2-4, P2-7, P2-10, P2-18, P2-25, P2-26.
- **5 V**: P1-2, P1-4 and P2-1. Never wire them to a module's 3.3 V supply or to a serial line.
- **1.8 V**: P2-2 is the P4's ESP_LDO_VO4 rail, 1.8 V by default. It is no 3V3 supply.

P2-20 to P2-24 are the C6's own lines: leave them alone.

P1 header (odd pins | even pins)

| Odd | Even |
| --- | --- |
| P1-3: GPIO 7, on-board part |  |
| P1-5: GPIO 8, on-board part |  |
| **P1-7: GPIO 23, usable** | P1-8: GPIO 37, console |
|  | P1-10: GPIO 38, console |
| P1-11: GPIO 5, usable when the maintenance jumper is off | P1-12: GPIO 4, usable when the maintenance jumper is off |
| **P1-13: GPIO 20, usable** |  |
| **P1-15: GPIO 21, usable** | P1-16: GPIO 22, usable when the maintenance jumper is off |
|  | P1-18: GPIO 24, USB |
| P1-19: GPIO 25, USB |  |
| P1-21: GPIO 26, USB | P1-22: GPIO 27, USB |
| **P1-23: GPIO 32, usable** | **P1-24: GPIO 33, usable** |
|  | P1-26: GPIO 36, boot strap |

P2 header (odd pins | even pins)

| Odd | Even |
| --- | --- |
|  | P2-6: GPIO 0, on-board part |
|  | P2-8: GPIO 1, on-board part |
| **P2-9: GPIO 3, usable** |  |
| **P2-11: GPIO 2, usable** | P2-12: GPIO 6, built-in radio |
| P2-13: GPIO 54, built-in radio | P2-14: GPIO 53, on-board part |
| P2-15: GPIO 47, 1.8 V | P2-16: GPIO 48, 1.8 V |
| P2-17: GPIO 46, 1.8 V |  |
| P2-19: GPIO 45, on-board part |  |

### ESP32-P4-NANO-WIFI6-DB

The same P1 and P2 headers as the NANO. Pinout: [Waveshare's page for the board](https://docs.waveshare.com/ESP32-P4-NANO-WIFI6-DB).

Power and ground, from the schematic, the same pins as on the NANO:

- **3V3**: P1-1, P1-17 and P2-5.
- **GND**: P1-6, P1-9, P1-14, P1-20, P1-25 and P2-3, P2-4, P2-7, P2-10, P2-18, P2-25, P2-26.
- **5 V**: P1-2, P1-4 and P2-1. Never wire them to a module's 3.3 V supply or to a serial line.
- **1.8 V**: P2-2 is the P4's ESP_LDO_VO4 rail, 1.8 V by default. It is no 3V3 supply.

P2-20, P2-22 and P2-24 are the C5's own lines, and P2-21 and P2-23 the P4's USB data lines: leave them alone.

P1 header (odd pins | even pins)

| Odd | Even |
| --- | --- |
| P1-3: GPIO 7, on-board part |  |
| P1-5: GPIO 8, on-board part |  |
| **P1-7: GPIO 23, usable** | P1-8: GPIO 37, console |
|  | P1-10: GPIO 38, console |
| P1-11: GPIO 5, usable when the maintenance jumper is off | P1-12: GPIO 4, usable when the maintenance jumper is off |
| **P1-13: GPIO 20, usable** |  |
| **P1-15: GPIO 21, usable** | P1-16: GPIO 22, usable when the maintenance jumper is off |
|  | P1-18: GPIO 24, USB |
| P1-19: GPIO 25, USB |  |
| P1-21: GPIO 26, USB | P1-22: GPIO 27, USB |
| **P1-23: GPIO 32, usable** | **P1-24: GPIO 33, usable** |
|  | P1-26: GPIO 36, boot strap |

P2 header (odd pins | even pins)

| Odd | Even |
| --- | --- |
|  | P2-6: GPIO 0, on-board part |
|  | P2-8: GPIO 1, on-board part |
| **P2-9: GPIO 3, usable** |  |
| **P2-11: GPIO 2, usable** | P2-12: GPIO 6, built-in radio |
| P2-13: GPIO 54, built-in radio | P2-14: GPIO 53, on-board part |
| P2-15: GPIO 47, 1.8 V | P2-16: GPIO 48, 1.8 V |
| P2-17: GPIO 46, 1.8 V |  |
| P2-19: GPIO 45, on-board part |  |

