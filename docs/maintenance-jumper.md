# Maintenance jumper

Three optional wires between the C6's serial and boot pins and the P4's header ([wiring for each board](first-install.md#maintenance-jumper-wiring):
the pads H7 on the ESP32-P4-WIFI6-POE-ETH, the header P2 on the DEV-KITs, three Dupont wires on the NANO).
With them fitted, the board can repair its own radio chip and show what the radio prints.

- **Repair at boot.** When the C6 doesn't answer, or a board update brings a new C6 base image, the board rewrites the
  C6's bootloader and updater by itself, once per boot.
- **Repair on demand.** **Recover radio** on the Firmware page's **Radio recovery** card does the same now. It takes a
  few seconds, up to two minutes over a poor wire.
- **Radio console.** **Show radio console** shows what the C6 prints, for debugging a radio that doesn't start.

<img src="images/firmware-recovery.png" width="640" alt="Radio recovery card on the Firmware page with the jumper fitted: Recover C6 and Show C6 console">

A repair keeps the radio firmware when it is intact. If the Dashboard asks for it afterwards, upload `c6_rcp.bin`
([Updates](updates.md#radio-firmware)).

Keep the wires off the header pins that carry the P4's GPIO 6 and 54, the radio's UPDATE and reset lines (on the NANO
P2-12 and P2-13): the board then loses its radio.

The board detects the jumper at boot. Without it, the **Radio recovery** card explains how to fit it, and the API calls
answer 412 `no_jumper`.

??? note "From the command line"
    ```
    curl -X POST http://<board>/device/radio/recover
    curl http://<board>/device/radio/log
    ```

    From a checkout: `make recover BOARD=<board>`.

How the repair works: [Internals](reference/internals.md#c6-base-image-and-rom-recovery).
