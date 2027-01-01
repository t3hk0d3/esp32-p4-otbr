# Maintenance jumper

Three optional wires between the built-in radio's serial and boot pins and the P4's header ([wiring for each board](first-install.md#maintenance-jumper-wiring):
the pads H7 on the ESP32-P4-WIFI6-POE-ETH, the C6 connector on the DEV-KITs (C6_UART, or P2 with a header soldered in), three Dupont wires on the NANO and the NANO-WIFI6-DB).
The radio is a C6 on all boards but the NANO-WIFI6-DB, which has a C5; the wires are the same, only the radio's boot
pin differs (the C6's IO9, the C5's IO28, both on P2-24).
With them fitted, the board can repair its own radio chip and show what the radio prints.

- **Repair at boot.** When the radio doesn't answer, or a board update brings a new radio base image, the board rewrites
  the radio's bootloader and updater by itself, once per boot. On the C5 this takes about 27 seconds, because its ROM
  loader stays at 115200 baud, and longer when poor wires force the board to write a part again.
- **Repair on demand.** **Recover radio** in the **Radio recovery** section of **System › Firmware** does the same now.
  It takes about 6 to 13 seconds, about half a minute when the wires are poor, and two minutes at worst. On the C5 it
  takes about 27 seconds, or longer with poor wires.
- **Radio console.** **Show radio console** shows what the radio prints, for debugging a radio that doesn't start.

<img src="images/firmware-recovery.png" width="640" alt="Radio recovery section of the Firmware page with the jumper fitted: the Jumper fitted chip, what Recover does, and the buttons Recover radio and Show radio console">

A repair keeps the radio firmware when it is intact. If the Overview or the Firmware page asks for it afterwards, upload `c6_rcp.bin` (`c5_rcp.bin` on the NANO-WIFI6-DB)
([Updates](updates.md#radio-firmware)).

Keep the wires off the header pins that carry the P4's GPIO 6 and 54, the radio's control pins (on the NANO and the NANO-WIFI6-DB
P2-12 and P2-13): the board then loses its radio.

The board detects the jumper at boot. Without it, the **Radio recovery** section explains how to fit it, and the API calls
answer 412 `no_jumper`.

??? note "From the command line"
    ```
    curl -X POST http://<board>/device/radio/recover
    curl http://<board>/device/radio/log
    ```

    From a checkout: `make recover BOARD=<board>`. While the board's [login](security.md) is on, all of these need
    a [token](security.md#use-a-token) with full control (`TOKEN=<token>` for `make`).

How the repair works: [Internals](reference/internals.md#c6-base-image-and-rom-recovery).

## The setting

The jumper is **on** in the settings by default, also after an update from an older release. Turn it off to use GPIO 4,
5 and 22 for a [wired radio](wired-radios.md#the-maintenance-jumpers-pins). On **Hardware › Radios**
(`http://<board>/ui/radios`) the switch is in the built-in radio's **Configure** dialog, under **Maintenance jumper**.
Over the API:

```
curl -X PUT http://<board>/device/radio/jumper -d '{"enabled": false}'
```

The answer is `{"enabled": false, "restart_required": true, "disables": []}`. The change applies at the next restart.
With the jumper off, the board treats it as absent: it never listens on or drives GPIO 4, 5 and 22, and there is no
detection, no radio console, no ROM recovery and no automatic recovery. **Recover radio** and `GET /device/radio/log`
answer 412 `no_jumper` ("the maintenance jumper is off in settings"). `GET /device/status` shows `jumper.enabled` (the
stored setting) and `jumper.restart_required`. While the board's login is on, the change needs a token with full
control, as above.

Turning it back on while a wired radio uses one of these pins locks that radio at the restart; `disables` in the answer
lists the wired radios the next restart will switch off ([details](wired-radios.md#the-maintenance-jumpers-pins)).

!!! warning "Remove the wires before you turn the setting off"
    With the wires still fitted, a wired radio on GPIO 4 drives against the C6's TX, and one on GPIO 22 can hold the
    C6's BOOT low at its next reset, which leaves the built-in radio in download mode until the board restarts. The
    board cannot see the wires once it stops listening.
