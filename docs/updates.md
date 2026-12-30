# Updates

The board runs two pieces of firmware, both updated over the network on **System › Firmware**:

- **Border Router**: the P4's firmware and the web UI, one file per board and chip ([firmware target](glossary.md)), named
  `<board_id>_<chip_id>.ota`; the [supported boards](first-install.md#supported-boards) each have their own. An update reboots the board.
- **Radio Co-Processor**: the built-in radio's firmware, `c6_rcp.bin` on a board with an ESP32-C6 and `c5_rcp.bin` on the
  ESP32-P4-NANO-WIFI6-DB (ESP32-C5): see [Which radio file](#which-radio-file). An update restarts the radio, not the board.

Keep both from the same release.

<img src="images/firmware.png" width="640" alt="System › Firmware page: Updates from GitHub, up to date with v0.8.0, checked 3 min ago, with Check again; Border Router and Radio Co-Processor with the installed versions and Install an update from a file or a URL; Radio recovery with the jumper not fitted">

## Update from GitHub

The **Updates from GitHub** section checks the [latest release](https://github.com/t3hk0d3/esp32-p4-otbr/releases/latest)
when you open the page (at most once an hour; **Check again** checks now) and shows what it would install.

<img src="images/firmware-update.png" width="640" alt="Updates from GitHub with v1.0.0 available: the release's border router and radio firmware versions next to the installed ones, checked just now, what the install does, and the buttons Install v1.0.0 and reboot and Check again">

Press **Install &lt;release&gt; and reboot**. The board downloads the release, installs the board firmware, then the radio firmware when
it differs, and reboots once. It takes a minute or two.

- The board never updates by itself: an update interrupts Thread, so you choose when.
- The check needs internet access and DNS on the board.
- If the radio firmware fails to install after the board firmware, the board still reboots into the new firmware and the
  page says so. The section then offers **Install the radio firmware of &lt;release&gt;**: it installs only the radio
  firmware, without a reboot.
- A board that runs a newer development build is offered **Install &lt;release&gt; anyway** to go back to the
  release.
- On a radio that still runs its factory firmware (radio fault **esp-hosted firmware**), the page first installs the
  release's `c6_installer.bin` (`c5_installer.bin` on the NANO-WIFI6-DB) through that firmware, then goes on as above. This takes about 5 minutes more. Don't
  power off the board meanwhile: a power cut while the installer writes leaves a radio that only the
  [maintenance jumper or a USB-UART adapter](first-install.md#2-put-the-radio-firmware-on-the-radio-chip) can repair. If the
  board firmware is updated in the same go and the installer does not fit the running firmware, the board firmware is
  installed alone: press the install button again after the reboot.

API: `GET /device/update` shows the check, `POST /device/update` installs ([HTTP API](api.md#device-api)).

## Board firmware from a file

In the **Border Router** section, under **Install an update**, choose the file the section names from a release
(**From a file**), or give its download address (**From a URL**), and press **Install and reboot**. It is `<board_id>_<chip_id>.ota`, for example `ESP32-P4-WIFI6-POE-ETH_ESP32-P4-rev1.3.ota`. A
board on older firmware names no such file and takes `otbr.bundle`. A file for another chip is refused with
`invalid_bundle` and the running firmware stays. A file for another board is refused with `wrong_board` before the
new firmware is written (a release from before this check is taken only by the ESP32-P4-WIFI6-POE-ETH); one whose web
image is too large for this board fails earlier with `invalid_bundle`. The board writes the new firmware next to the running one and reboots into it about a second
after the reply.

The new firmware is kept once it has run for 60 s with its web server up. If it crashes or restarts before that,
the board starts the previous firmware again by itself. A new firmware that hangs without restarting stays until you
power-cycle the board, which then starts the previous one.

??? note "From the command line"
    ```
    curl --data-binary @<board_id>_<chip_id>.ota http://<board>/device/ota
    curl -X POST -d '{"url": "https://host/<board_id>_<chip_id>.ota"}' http://<board>/device/ota/url
    ```

    `GET /device/update` names the file in `bundle`. From a checkout: `make build`, then `make ota BOARD=<board>`
    packs that build and uploads it. For a board that isn't the default target, pass `BOARD_ID=<board_id> CHIP_ID=<chip_id>`
    to both.

    While the board's [login](security.md) is on, these commands need a token with full control: add
    `-H 'Authorization: Bearer <token>'` to `curl`, `TOKEN=<token>` to `make`.

## Radio firmware

In the **Radio Co-Processor** section, choose `c6_rcp.bin` (`c5_rcp.bin` on the NANO-WIFI6-DB; or give its download
address under **From a URL**) and press **Install radio firmware**.

- Whatever runs on the built-in radio stops for a few seconds and starts again on the new firmware: Thread, Zigbee or the
  [RCP proxy](radios.md#rcp-proxy). The Thread network keeps running on other border routers meanwhile; devices whose
  parent is this board lose it for that time. The stored network stays.
- A failed upload (cable pulled, power cut) leaves the old firmware in place; upload again.
- The page answers once the radio runs again, or says why it didn't.
- It is refused during a packet capture, while Thread starts, and while a proxy client is connected to the built-in radio.
- The file must be for the board's radio chip. The other chip's file is refused with `wrong_radio_chip` before the radio
  erases anything, and the page says so.

??? note "From the command line"
    ```
    curl --data-binary @c6_rcp.bin http://<board>/device/radio/firmware
    curl -X POST "http://<board>/device/radio/firmware?from_url=https://host/c6_rcp.bin"
    ```

    From a checkout: `make radio BOARD=<board>`. Download addresses follow redirects, so a GitHub release asset URL
    works as it is. With the board's login on, add a token as above.

## Which radio file

A release carries the radio files of both radio chips. Take the pair that matches the built-in radio of your board; the
browser flasher and the install button under Updates from GitHub do it by themselves.

| Board's radio | Radio firmware | One-time installer (factory firmware) | USB-UART base images |
| --- | --- | --- | --- |
| ESP32-C6 (POE-ETH, both DEV-KITs, NANO) | `c6_rcp.bin` | `c6_installer.bin` | `c6-updater-flash.zip` |
| ESP32-C5 (NANO-WIFI6-DB) | `c5_rcp.bin` | `c5_installer.bin` | `c5-updater-flash.zip` |

The release's `versions.txt` lists the radio firmware version and the base image version of each chip. A board reads the
lines of its own radio; a release that has no lines for it (a release from before the C5) shows no radio version.
`GET /device/update` names the board's radio in `radio_chip`, and `GET /device/status` too.

## Which versions fit together

The radio firmware must match the board firmware's OpenThread version. If it doesn't, the Overview shows the radio fault
**rcp incompatible**: install `c6_rcp.bin` (`c5_rcp.bin`) from the same release as the board firmware. The installed versions are on the
Firmware page and in `GET /device/status` (`make status BOARD=<board>` from a checkout; with the board's login on, add
`TOKEN=<token>`, here also one for Monitoring).

## Going back to an older release

The board takes an older release like any other file: choose the older release's bundle under **Install an update**, then
its radio firmware. Before you go back from 1.0.0 to 0.8.0 or older:

- **Login.** Older firmware has none, so the board is open to everyone on its networks ([Limits](security.md#limits)).
- **Wired radios.** Set them off first. Older firmware does not know them; they come back when you update again.
- **Networks.** One network, or management and the Thread backbone apart, with IPv6 automatic everywhere, survives. With
  any other setup the board starts with its defaults, one untagged network with DHCP, which a switch port that carries
  only tagged VLANs does not reach: see "Downgrading" under
  [Networks and roles](networking.md#networks-and-roles).

## Trust

Releases are not signed. The board downloads them from GitHub over HTTPS, checked against the certificates built into
its firmware. While the board's [login](security.md) is off, which is the default, anyone on your network can also
upload firmware to it. The login needs firmware that has it: after a downgrade to an older release the board is open
again ([Limits](security.md#limits)).

How the check compares versions and in which order it installs: [Internals](reference/internals.md#self-update).
