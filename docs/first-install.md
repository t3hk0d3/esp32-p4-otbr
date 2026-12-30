# First install

How to turn a new Waveshare board into a working Thread border router. It takes three steps:

1. [Flash the P4](#1-flash-the-p4), the main chip, over USB-C.
2. [Put the radio firmware on the radio chip](#2-put-the-radio-firmware-on-the-radio-chip), the ESP32-C6 or ESP32-C5 by board, from the board's web page.
3. [Give the board a Thread network](#3-give-the-board-a-thread-network), from Home Assistant or the web page.

## Supported boards

| Board | Flash | Built-in radio | PoE | USB-A for a dongle |
| --- | --- | --- | --- | --- |
| ESP32-P4-WIFI6-POE-ETH | 32 MB | ESP32-C6 | on the board | one port |
| ESP32-P4-WIFI6-DEV-KIT | 16 MB | ESP32-C6 | add-on module | 3 ports behind a hub, or one direct (jumper H3) |
| ESP32-P4-Module-DEV-KIT | 16 MB | ESP32-C6 | add-on module | 3 ports behind a hub, or one direct (jumper H3) |
| ESP32-P4-NANO | 16 MB | ESP32-C6 | add-on module | one port |
| ESP32-P4-NANO-WIFI6-DB | 16 MB | ESP32-C5 | add-on module | one port |

All of them are Waveshare boards with the same ESP32-P4 pins for Ethernet and the radio. Only the
ESP32-P4-WIFI6-POE-ETH has PoE built in; the others take power over USB-C, or over PoE with Waveshare's add-on module.

- **Check the board name printed on the PCB** before you pick a board in the flasher. Boards with the same chip
  revision and flash size look alike to it, and the page asks which one is yours.
- **The DEV-KIT's [chip revision](glossary.md) depends on its board revision**: Rev1.1 carries an ESP32-P4 v1.3, Rev1.2 a v3.1.
  The flasher reads the chip, so you don't need to know it; the release files name it
  (`ESP32-P4-rev1.3` or `ESP32-P4-rev3.0`).
- **The NANO-WIFI6-DB has an ESP32-C5**, not a C6, and takes the `c5_` radio files where the other boards take the
  `c6_` ones (below). It is wired for chip revision v3.x only, so it has one firmware target,
  `ESP32-P4-rev3.0`. Pick it in the flasher only when this name is on your PCB: a C6 firmware on it, or the other way
  round, leaves a radio that never answers, and the board then says so (see [If something goes wrong](#if-something-goes-wrong)).
- On the two DEV-KITs, jumper **H3** puts the USB port either behind the 3-port hub or on one direct USB-A port (the
  bottom socket next to the Ethernet jack; the cap on DEVICE selects the hub). Move it only with the board off.
  Radio dongles behind the hub need the [USB port speed](radios.md#usb-port-speed) set to [Full-Speed](glossary.md), which is the
  default on these boards.
- The photo and the pad names below are of the ESP32-P4-WIFI6-POE-ETH. For the other boards see
  [Maintenance jumper wiring](#maintenance-jumper-wiring).

## What you need

- A supported board (above).
- A **2.4 GHz antenna** on the radio's antenna connector (the C6's, or the C5's on the NANO-WIFI6-DB). Without it the radio reaches a few centimetres and the Thread
  network will not form reliably.
- A **USB-C cable** to a computer with Chrome or Edge, for the first flash.
- **Ethernet** with DHCP. The board is powered over PoE (built in on the ESP32-P4-WIFI6-POE-ETH, an add-on module
  on the others), or over USB-C when your switch has no PoE.
- From the [latest release](https://github.com/t3hk0d3/esp32-p4-otbr/releases/latest): the installer and the radio
  firmware of your board's radio, `c6_installer.bin` and `c6_rcp.bin` (ESP32-C6 boards) or `c5_installer.bin` and
  `c5_rcp.bin` (NANO-WIFI6-DB). Take every file from the same release.

The connectors you need, on the ESP32-P4-WIFI6-POE-ETH (the other boards carry the same parts in other places; the
silkscreen names them):

![Top view of the board: the 40-pin header along the top, the ESP32-P4 and ESP32-C6 modules, the C6's IPEX antenna connector, and along the bottom edge RESET and BOOT, the stacked USB-A and USB-C ports, Ethernet, the TF card slot and the H7 pads](images/board.svg)

| Part | Where | Used for |
| --- | --- | --- |
| USB-C port | bottom edge, left, stacked with the USB-A port | flashing, the console, power without PoE |
| Ethernet (RJ45) | bottom edge, middle | network and PoE power |
| USB-A port | bottom edge, left, stacked with the USB-C port | an optional USB radio dongle ([Radios](radios.md)) |
| C6 antenna connector (IPEX) | corner of the small ESP32-C6 module | the 2.4 GHz antenna |
| H7 | four pads right of the TF card slot | the optional [maintenance jumper](#maintenance-jumper-wiring) or a USB-UART adapter |
| RESET and BOOT buttons | left of the USB ports | forcing the P4 into download mode if flashing fails |

## 1. Flash the P4

Connect the board's P4 USB-C port to your computer, then open [Flash in the browser](flash.md). Press **Detect board**,
then **Install**. The page reads the [chip revision](glossary.md) and picks the firmware built for it. On a new board, tick
**Erase the flash first**. The page then goes on to the radio firmware (step 2) over the same cable.

??? note "Other ways to flash"
    - With `esptool`: unpack `full_ESP32-P4-WIFI6-POE-ETH_<chip_id>.zip` from the release and run, inside it,
      `esptool --chip esp32p4 -p /dev/ttyACM0 write-flash @flash_args`. The `<chip_id>` is `ESP32-P4-rev1.3` for a chip
      below v3 and `ESP32-P4-rev3.0` for v3.1 and later. Older releases have only `p4-flash.zip`, for chips below v3.
    - From a checkout: `make flash` (see [Building and flashing](building.md)).

The board restarts and gets an address over Ethernet. Open its web page: `http://esp-otbr-<last six hex digits of the
MAC>.local/`, or the IP address your router lists for `esp-otbr`. The Overview says what is missing next: on a new board,
the radio firmware.

## 2. Put the radio firmware on the radio chip

If you flashed in the browser and it said **Radio firmware installed**, this step is done: go on to
[3. Give the board a Thread network](#3-give-the-board-a-thread-network).

A new board's radio runs Espressif's factory firmware ([ESP-Hosted](glossary.md)), which this project replaces. Pick a way.
The file names below are the ESP32-C6 boards'; on the NANO-WIFI6-DB read `c5_` for `c6_` (`c5_installer.bin`,
`c5_rcp.bin`, `c5-updater-flash.zip`) and ESP32-C5 for ESP32-C6:

| Your board | Way |
| --- | --- |
| New, no extra wires (most people) | [A: no wires](#a-no-wires) |
| Three jumper wires fitted, or you can fit them | [B: maintenance jumper](#b-with-the-maintenance-jumper) |
| A and B failed, and you have a 3.3 V USB-UART adapter | [C: USB-UART adapter](#c-usb-uart-adapter) |

Every way ends with [uploading the radio firmware](#upload-the-radio-firmware).

![First install: flash the P4, open the web page, put the radio firmware on the radio chip one of three ways, upload c6_rcp.bin, give the board a Thread network](images/install-paths.svg)

### A: no wires

The board sends a small installer through the radio's factory firmware; the installer then sets up the radio for this
project. The NANO-WIFI6-DB's ESP32-C5 goes the same way as the C6. You give the board the files either from [Flash in the browser](flash.md) or from its own web page.

!!! note "Tested on factory radios"
    This way ran end to end on a new board with the C6 untouched since the factory (2026-11-13, release v0.6.0), and
    on a NANO-WIFI6-DB with its factory C5 (2026-11-30). If it fails, the radio still runs its factory firmware or the
    installer, and way B or C still works.

**From the browser flasher.** Right after it has flashed the P4, the page asks the board about its radio. On a new board
it offers `c6_installer.bin`, then `c6_rcp.bin`, both from the same release. Press **Install radio firmware** and keep
the board powered and connected for about 5 minutes, until the page says **Radio firmware installed**. **Don't power
off the board meanwhile**: a power cut while the installer writes leaves a radio that only way B or C can repair. If the
board runs on PoE and only the cable comes out, the board carries on by itself; plug it back in and press
**Reconnect**. Over USB-C alone, the cable is its power. What the page's other
messages mean: [Flash in the browser](flash.md#the-radio-firmware).

**From the board's web page:**

1. The Overview shows **Board fault**: the radio still runs its factory ESP-Hosted firmware.
2. Open **System › Firmware**. Under **Updates from GitHub**, press the install button (**Install the radio firmware
   of &lt;release&gt;**, or **Install &lt;release&gt; and reboot** when the board firmware is older). The board downloads
   `c6_installer.bin` from the latest release, installs it through the radio's factory firmware, then installs `c6_rcp.bin`
   (and the latest board firmware, with a reboot, when yours is older).
3. Wait about 5 minutes until the page answers. **Don't power off the board meanwhile**: a power cut while the installer
   writes leaves a radio that only way B or C can repair.
4. The status strip shows Thread running. You are done with this step; go on with
   [Give the board a Thread network](#3-give-the-board-a-thread-network).

The board needs internet access for this. Without it, or to use the files of another release, install the two files by
hand:

1. In the **Radio Co-Processor** section, choose `c6_installer.bin` and press **Install radio firmware**.
2. Wait about 4 minutes until the page answers, again without powering off the board.
3. The Overview now says the radio has no firmware. Continue with [Upload the radio firmware](#upload-the-radio-firmware).

If the page says the release has no `c6_installer.bin`, the release is older than this way: install the files by hand.
If the page says the installer did not finish, the radio may still be installing: wait about 5 minutes without powering
off, reload, and press the install button again if the Overview still says the radio runs its factory firmware.

If the upload (or the browser flasher) reports an error: `invalid_image` means the file is not `c6_installer.bin`, or it comes from another release
than the board's firmware. `install_failed` means the transfer failed or got no answer at its end. The radio may then still run its factory
firmware, or it may already have taken the installer: wait a minute without powering off, then reload the Overview. If
it still says the radio runs its factory firmware, upload the installer again; if it says the radio has no firmware, the
installer finished, so continue with [Upload the radio firmware](#upload-the-radio-firmware).

### B: with the maintenance jumper

Three wires between the radio and the P4 let the board rewrite the radio by itself, now and whenever it breaks later. See
[Maintenance jumper wiring](#maintenance-jumper-wiring) below.

This needs the jumper on in the settings, which is the default ([Maintenance jumper](maintenance-jumper.md#the-setting)).

1. Fit the wires, then power the board (or press RESET).
2. The board finds the radio not answering and rewrites it by itself. This takes about 6 to 13 seconds, up to
   about half a minute when the wires are poor. On the C5 it takes about 27 seconds, because its ROM loader stays at
   115200 baud, and longer when poor wires force the board to write a part again.
   With a C6, it is done about 20 seconds after power-on, or a little over 30 when the wires are poor.
3. The Overview says the radio has no firmware. Continue with [Upload the radio firmware](#upload-the-radio-firmware).

If the Overview says rewriting the radio over the maintenance jumper failed (**rom recovery failed**) instead: check the three wires, then press **Recover radio** on the
Firmware page (or reboot the board).

### C: USB-UART adapter

!!! warning "Untested on hardware"
    This way follows the code and the chip documentation but has never been run on the board. Expect to adjust it. If
    you can fit the jumper, use way B.

You write the radio's base images yourself with `esptool`, from `c6-updater-flash.zip` of the release (`c5-updater-flash.zip`
on the NANO-WIFI6-DB, whose bootloader sits at 0x2000; its `flash_args` says so).

1. Wire a 3.3 V USB-UART adapter to H7: adapter RX to H7 pin 1 (C6 TX), adapter TX to H7 pin 2 (C6 RX), adapter GND to
   H7 pin 3. Tie H7 pin 4 (IO9) to GND. 3.3 V logic only. On the NANO and the NANO-WIFI6-DB there is no H7: use the radio's P2 pins
   from [the wiring table](#esp32-p4-nano-and-esp32-p4-nano-wifi6-db) instead (TX P2-22, RX P2-20, GND, and P2-24: IO9 on the NANO, IO28 on
   the NANO-WIFI6-DB).
2. Erase the P4, so it leaves the C6 alone:
   `esptool --chip esp32p4 -p /dev/ttyACM0 erase-flash`. **This deletes the board's firmware and its stored Thread
   network and network settings.** On a board in service, save the network first:
   `curl -f -H 'Accept: text/plain' http://<board>/node/dataset/active > dataset.tlv`, and check that the file holds a
   long hex string (a board whose [login](security.md) is on needs a [token](security.md#use-a-token) for this). Erasing
   deletes the login and the tokens too. While the radio is in fault the board can't answer (the command then fails);
   take the dataset from Home Assistant or another border router of the network instead.
3. Unplug and replug the board: with IO9 grounded the C6 starts in its download mode (IO28 on the C5).
4. Unpack `c6-updater-flash.zip` and run, inside it (`/dev/ttyUSB0` is your adapter):

   ```
   esptool --chip esp32c6 -p /dev/ttyUSB0 --before no-reset --after no-reset erase-flash
   esptool --chip esp32c6 -p /dev/ttyUSB0 --before no-reset --after no-reset write-flash @flash_args
   ```

   On the NANO-WIFI6-DB use `--chip esp32c5`, and add `--baud 115200` if esptool picks a faster rate. From a checkout:
   `make radio-flash-base C6_PORT=/dev/ttyUSB0` (with `RADIO_CHIP=esp32c5` for the NANO-WIFI6-DB).
5. Remove the IO9 (IO28) wire and the adapter, and [flash the P4](#1-flash-the-p4) again.
6. Continue with [Upload the radio firmware](#upload-the-radio-firmware).

### Upload the radio firmware

The browser flasher does this step by itself after the installer, and for a radio that already has the updater. Otherwise:

Open **System › Firmware**. While the radio has no firmware, the **Radio Co-Processor** section is outlined:

<img src="images/firmware-radio-fault.png" width="640" alt="Firmware page in RADIO_FAULT: the status strip says Board fault, the radio has no firmware, and Thread cannot start; Updates from GitHub offers Install the radio firmware of v0.8.0; the Radio Co-Processor section is outlined and says the radio co-processor has no valid firmware, install c6_rcp.bin below">

Choose `c6_rcp.bin` (`c5_rcp.bin`) and press **Install radio firmware**. It takes a few seconds. The status strip then shows Thread
running ("Thread disabled": no network yet).

??? note "From the command line"
    `curl --data-binary @c6_rcp.bin http://<board>/device/radio/firmware`, or from a checkout `make radio BOARD=<board>`.

## 3. Give the board a Thread network

The board never forms or joins a network by itself:

- With Home Assistant: add the board to the OpenThread Border Router integration, see [Home Assistant](home-assistant.md).
- Without: form or join a network on **Thread › Network**, see [Your Thread network](thread-network.md).

## Maintenance jumper wiring

Optional, for way B and for repairing the radio later ([Maintenance jumper](maintenance-jumper.md)). Three wires between
the radio's serial and boot pins and three P4 pins. Where they are depends on the board.

!!! warning "Keep off the radio's control pins"
    The P4's GPIO 6 and GPIO 54 are the radio's control pins. Header pins that carry them (on the NANO and the NANO-WIFI6-DB
    P2-12 and P2-13) must not be wired to anything: the board stops talking to its radio.

### ESP32-P4-WIFI6-POE-ETH

Three wires between the C6 pads H7 and the P4's 40-pin header. H7 is the column of four 2.54 mm pads right of the TF card slot; the back of
the board names them TXD, RXD, GND and IO9 (pin 1, the square pad, is TXD). The header pins are in the row along the
board edge.

![Maintenance jumper: H7 pad TXD to header pin 18 (GPIO4), RXD to pin 16 (GPIO5), IO9 to pin 12 (GPIO22)](images/jumper-wiring.png)

| H7 pin | Signal | P4 header pin | P4 GPIO |
| --- | --- | --- | --- |
| 1 | TXD (C6 transmits) | 18 | GPIO4 |
| 2 | RXD (C6 receives) | 16 | GPIO5 |
| 3 | GND | not needed: both chips share the board's ground | |
| 4 | IO9 (C6 boot mode) | 12 | GPIO22 |

The easiest way: solder a 4-pin 2.54 mm pin header into H7 and use female-to-female Dupont wires. TXD and RXD sit next
to each other on both ends, so a two-pin Dupont housing fits there; IO9 to pin 12 is a single wire.

![As built: a pin header soldered into H7, Dupont wires to header pins 12, 16 and 18](images/jumper-as-built.jpg)

Leave header pins 15 and 32 alone: they are already wired to the C6 on the board. The board detects the jumper by
itself at boot.

### ESP32-P4-WIFI6-DEV-KIT and ESP32-P4-Module-DEV-KIT

!!! note "Checked on the Module-DEV-KIT only"
    The pins below follow Waveshare's pinout of the 40-pin header (odd pins on the left row). They were checked on a
    Module-DEV-KIT (2026-11-30); on the WIFI6-DEV-KIT, check them against the silkscreen before you wire.

Both kits have the same 40-pin header. The C6's signals are on a 4-pin connector: **C6_UART**, a 1.0 mm SH1.0 socket,
on the Module-DEV-KIT; **P2** on the WIFI6-DEV-KIT, four bare pads where you solder a 2.54 mm pin header first. Use
the signal names printed beside it:

| C6 signal | P4 GPIO | 40-pin header |
| --- | --- | --- |
| TXD (C6 transmits) | GPIO4 (P4 RX) | pin 18 |
| RXD (C6 receives) | GPIO5 (P4 TX) | pin 16 |
| IO9 (C6 boot mode) | GPIO22 | pin 12 |
| GND | not needed | |

![Maintenance jumper on the DEV-KITs: 40-pin header pin 12 to C6 IO9, pin 16 to C6 RXD, pin 18 to C6 TXD; pins 15 and 32 stay free](images/devkit-c6-wiring.svg)

The header also carries GPIO 6 (pin 15) and GPIO 54 (pin 32), the C6's control lines. Leave them alone.

### ESP32-P4-NANO and ESP32-P4-NANO-WIFI6-DB

!!! note "Checked on the NANO-WIFI6-DB only"
    The pin numbers below come from Waveshare's schematic and FAQ. On the NANO-WIFI6-DB they were checked on a board
    (2026-11-30); on the NANO, check them against the silkscreen before you wire.

These boards have no jumper on the board. Three Dupont wires make one, from the P1 header (P4 side) to the P2 header
(radio side). The wiring is the same on both boards; only the radio's boot pin differs: the NANO's C6 boot pin is IO9, the
NANO-WIFI6-DB's C5 boot pin is IO28, and both are on P2-24:

| P4 GPIO | P4 side | Radio signal | Radio side |
| --- | --- | --- | --- |
| GPIO4 (P4 RX) | P1-12 | TX | P2-22 |
| GPIO5 (P4 TX) | P1-11 | RX | P2-20 |
| GPIO22 | P1-16 | IO9 (NANO's C6) or IO28 (NANO-WIFI6-DB's C5), boot mode | P2-24 |

![Maintenance jumper on the NANO-WIFI6-DB, top view with USB-C up: P1-11 to P2-20, P1-12 to P2-22, P1-16 to P2-24, no ground wire; P2-12 and P2-13 stay free](images/nano-db-c5-wiring.svg)

Leave P2-12 and P2-13 alone: they are P4 GPIO 6 and 54. As on the other boards, a NANO without the wires works the
same, it just has no repair at boot.

On the NANO-WIFI6-DB the board's own Waveshare page is the source of these pin numbers too; the C5's IO28 has only its
internal pull-up, which the P4 pulls low to start the C5's download mode.

Board photo: Waveshare ([ESP32-P4-WIFI6-POE-ETH documentation](https://docs.waveshare.com/ESP32-P4-WIFI6-POE-ETH)),
dimension lines removed and wiring drawn on.

## If something goes wrong

See [Troubleshooting](troubleshooting.md). The common first-install problems:

- **Radio fault "esp-hosted firmware"** after way A: the installer was not installed yet, or it failed. Press
  the install button under **Updates from GitHub** again, or upload `c6_installer.bin` (`c5_installer.bin`) again.
- **Radio fault "rcp incompatible"**: `c6_rcp.bin` comes from another release than the board's firmware. Upload the
  one from the same release.
- **Radio fault "wrong radio chip"**, or a radio that never answers on a NANO-WIFI6-DB or a C6 board: the firmware is
  for the other radio chip. Check the board name printed on the PCB and install the right board's firmware from
  [Flash in the browser](flash.md). The Overview names both chips.
- **The radio is dead after wiring the jumper** on a NANO or a kit: a wire sits on a pin carrying GPIO 6 or 54. Check
  [the pins](#maintenance-jumper-wiring) again.
- **The jumper is not detected** (the Firmware page offers no **Recover radio**): the IO9 (IO28) wire is loose, TXD and RXD
  are swapped, or the jumper is off in the settings (`GET /device/status` `jumper.enabled`; see
  [The setting](maintenance-jumper.md#the-setting)).
- **No address:** check the Ethernet cable and DHCP. The board's console (USB-C, 115200 baud) prints its state with
  `net show`.
- **The P4 won't flash:** hold BOOT, press and release RESET, release BOOT, and flash again.
