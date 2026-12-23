#pragma once

/* Facts of the ESP32-C6 as the board's radio (spec 3.7). Included by radio_board.h only. */
#define RADIO_SHORT      "c6"
#define RADIO_BUILTIN_ID "builtin-c6"
#define RADIO_LABEL      "ESP32-C6 (built-in)"
#define RADIO_CHIP_NAME  "ESP32-C6"
#define RADIO_CHIP_ID    "esp32c6" /* the radio chip id of the registry (GET /device/update radio_chip, the channel firmware chip) */

/* SPI link and update pin (Waveshare ESP32-P4-WIFI6-POE-ETH on-board C6), shared by radio_rcp and radio_updater. */
#define RADIO_PIN_SCLK   19
#define RADIO_PIN_MOSI   18
#define RADIO_PIN_MISO   20
#define RADIO_PIN_CS     21
#define RADIO_PIN_INT    22
#define RADIO_PIN_UPDATE 2

/* P4 side: the chip as esp_loader names it (an esp-serial-flasher enumerator), and the other family's for the
 * wrong-chip checks. */
#define RADIO_LOADER_TARGET       ESP32C6_CHIP
#define RADIO_OTHER_LOADER_TARGET ESP32C5_CHIP

#define RADIO_IMAGE_CHIP_ID        0x000D /* chip id in the app image header */
#define RADIO_HOSTED_CHIP_ID       0x0D   /* chip id in the ESP-Hosted INIT event */
#define RADIO_OTHER_HOSTED_CHIP_ID 0x17
#define RADIO_OTHER_CHIP_ID        "esp32c5" /* the other radio family's chip id of the registry (RADIO_CHIP_ID of its board) */

#define RADIO_FLASH_BOOTLOADER_OFFSET 0x0 /* second-stage bootloader; ends where the partition table starts */

/* Partition table offset of the radio's factory ESP-Hosted image (the factory C6 of the phase-0 PoC). The installer runs under the factory
 * bootloader, so its own build reads the table there: radio_installer's CONFIG_PARTITION_TABLE_OFFSET must match. */
#define RADIO_STOCK_PTABLE_OFFSET 0x8000

/* ROM recovery changes the baud rate after connecting (esp-serial-flasher corrects for the C6's crystal). */
#define RADIO_ROM_BAUD_CHANGE 1
