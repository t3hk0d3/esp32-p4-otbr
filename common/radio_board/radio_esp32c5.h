#pragma once

/* Facts of the ESP32-C5 as the board's radio (spec 3.7). Included by radio_board.h only. */
#define RADIO_SHORT      "c5"
#define RADIO_BUILTIN_ID "builtin-c5"
#define RADIO_LABEL      "ESP32-C5 (built-in)"
#define RADIO_CHIP_NAME  "ESP32-C5"
#define RADIO_CHIP_ID    "esp32c5" /* the radio chip id of the registry (GET /device/update radio_chip, the channel firmware chip) */

/* SPI link and update pin (Waveshare ESP32-P4-NANO-WIFI6-DB on-board C5), shared by radio_rcp and radio_updater. */
#define RADIO_PIN_SCLK   9
#define RADIO_PIN_MOSI   10
#define RADIO_PIN_MISO   8
#define RADIO_PIN_CS     7
#define RADIO_PIN_INT    14
#define RADIO_PIN_UPDATE 2

/* P4 side: the chip as esp_loader names it (an esp-serial-flasher enumerator), and the other family's for the
 * wrong-chip checks. */
#define RADIO_LOADER_TARGET       ESP32C5_CHIP
#define RADIO_OTHER_LOADER_TARGET ESP32C6_CHIP

#define RADIO_IMAGE_CHIP_ID        0x0017 /* chip id in the app image header */
#define RADIO_HOSTED_CHIP_ID       0x17   /* chip id in the ESP-Hosted INIT event */
#define RADIO_OTHER_HOSTED_CHIP_ID 0x0D
#define RADIO_OTHER_CHIP_ID        "esp32c6" /* the other radio family's chip id of the registry (RADIO_CHIP_ID of its board) */

#define RADIO_FLASH_BOOTLOADER_OFFSET 0x2000 /* the C5's second-stage bootloader; ends where the partition table starts */

/* The factory ESP-Hosted layout, which the installer replaces.
 * provisional: esp-hosted-mcu slave partition table examples/ext_coex/cp/partitions_eh_cp_ota_4m.csv at v3.1.0
 * (235aca95b52e3501b55eeb610b0275d288edc8c2); to be verified on board (Task 11). */
#define RADIO_STOCK_OTA0_OFFSET 0x10000
#define RADIO_STOCK_OTA1_OFFSET 0x1D0000
#define RADIO_STOCK_SLOT_SIZE   0x1C0000

/* ROM recovery keeps 115200: esp-serial-flasher's baud change does not correct for the C5's crystal the way esptool
 * does, and a wrong rate would leave the radio unrecoverable. */
#define RADIO_ROM_BAUD_CHANGE 0
