---
template: flash.html
title: Flash in the browser
hide: [navigation, toc]
---

## How it works

This page writes the firmware of the [latest release](https://github.com/t3hk0d3/esp32-p4-otbr/releases/latest)
without installing anything: first the P4, then the radio firmware on the board's built-in radio (an ESP32-C6, or an ESP32-C5 on the NANO-WIFI6-DB; the page uses the files of that radio). It needs Chrome, Edge or another browser
with Web Serial, on a desktop.

1. Connect the board's P4 USB-C port to this computer.
2. Press **Detect board** and pick the board's serial port (a CH343, often named "USB Single Serial"). The page reads
   the [chip revision](glossary.md) and the flash size, and picks the firmware built for them. When several boards
   fit (the 16 MB boards share their chip), it asks which one yours is; each choice names its radio. Look at the board
   name printed on the PCB. The drawing beside the steps shows the board you picked, its radio chip highlighted (C6 teal, C5 amber) and
   the USB-C port to plug in, and changes when you pick another. On the two DEV-KITs that is the port marked **USB TO UART**.
3. Press **Install**. The page writes the P4, waits for the board's network address and links to it.
4. The page then asks the board about its radio (C6 or C5) and offers the radio firmware of the same release. Press
   **Install radio firmware**.

If the page can't read the chip, put the board in download mode (hold BOOT, press and release RESET, release BOOT) and
try again, or use **Choose firmware by hand**. A wrong choice of chip revision writes without an error, but then the board
doesn't start; install again with the other one to fix it. The boards that share a chip and flash size run each other's
firmware, but the board then reports the wrong name and later updates fetch that board's file; install again with the
right board. On a 16 MB board this is not harmless: a NANO image on a DEV-KIT defaults to High-Speed USB, a DEV-KIT
image on a NANO to Full-Speed. The way back is a USB reflash from this page, since uploading the right board's bundle
to the running board is refused with `wrong_board` (the running image names the wrong board).

It writes the same images as the release's `full_<board_id>_<chip_id>.zip` for your chip (bootloader, partition table,
OTA data, app, web UI) at the offsets of its `flash_args`. Tick **Erase the flash first** on a new board or one that ran
other firmware. It starts off: on a board in service leave it off, since erasing also deletes the stored Thread dataset,
the network configuration, and the [login](security.md) with its tokens.

## The radio firmware

The page sends the radio's files to the board over the same cable; the board installs them on the radio, the same way as an
upload on its Firmware page. Which files depends on the board's radio chip, which the page asks the board:

| Board's radio | Files the page sends |
| --- | --- |
| ESP32-C6 (POE-ETH, both DEV-KITs, NANO) | `c6_installer.bin` (new board only), then `c6_rcp.bin` |
| ESP32-C5 (NANO-WIFI6-DB) | `c5_installer.bin` (new board only), then `c5_rcp.bin` |

Below, the file names are the C6's; on the NANO-WIFI6-DB read `c5_` for `c6_` and C5 for C6.

- **New board** (the radio still runs its factory firmware): the page sends `c6_installer.bin`, waits until the radio has
  set itself up (about 5 minutes), then sends `c6_rcp.bin`. **Don't unplug or power off the board meanwhile**: a power
  cut while the installer writes leaves a radio that only the [maintenance jumper](maintenance-jumper.md) or a USB-UART
  adapter can repair (ways B and C of [First install](first-install.md#2-put-the-radio-firmware-on-the-radio-chip)).
- **Board that had this firmware before**: the page sends `c6_rcp.bin` only, in about a minute. If the power fails, the
  radio keeps its previous radio firmware; install again. When the radio already runs this release's radio firmware, the page
  says so and offers **Install it anyway**.

When it can't:

- **This release has no installer for the radio**: a new board's radio needs `c6_installer.bin` (`c5_installer.bin`), and this release has none.
  Use way B or C of [First install](first-install.md#2-put-the-radio-firmware-on-the-radio-chip).
- **The installer doesn't fit this firmware** (`wrong c6_installer.bin: <version>, need <version>`): the installer and
  the board's firmware come from different releases. Nothing was sent; reload the page and install again.
- **The radio doesn't answer**: neither the factory firmware nor the updater answers. Check the board name printed on the PCB: a C6 image on the NANO-WIFI6-DB (C5), or the reverse, gives a radio that never answers; install the right board's firmware from this page. When the board can tell (the factory firmware or the ROM loader names the other chip) the page and the board's Overview say "another radio chip" and give this advice. A board with no ESP-Hosted on its radio and no [maintenance jumper](maintenance-jumper.md) fitted can't tell, and the page only says the updater is not responding. Otherwise use way B or C.
- **The radio firmware didn't install**, with the board's error code. `install_failed` after the installer means the
  radio may still run its factory firmware or may already have taken the installer: wait a minute without powering off,
  then press **Check the radio**. The codes are those of the Firmware page (see [First install](first-install.md#a-no-wires)).
- **The serial port is gone** (cable pulled, computer asleep): while the page was sending, the radio was not changed; the
  board drops a file it didn't get whole. Once the page has sent the last part of the file, the board may already be
  installing, and it carries on by itself as long as it has power. Plug the cable back in and press **Reconnect**; the
  page then shows how the install ended. If the board runs on this cable alone (no PoE), pulling it is a power cut:
  keep the cable in while the radio firmware installs.

How the page talks to the board: [Radio firmware over the console](reference/radio-console.md).
