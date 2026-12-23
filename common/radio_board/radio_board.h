#pragma once

/* Facts of the board's radio chip and the radio flash layout shared by both chips (spec 3.7).
 *
 * Exactly one radio chip is selected: on a radio target (radio_rcp, radio_updater, radio_installer) by
 * CONFIG_IDF_TARGET_ESP32C6 / _ESP32C5; on the P4 and on the host (linux) by OTBR_RADIO_CHIP_ESP32C6 / _ESP32C5, which
 * tools/target.cmake sets from the registry and the host test projects set themselves. */
#if defined(CONFIG_IDF_TARGET_ESP32C6)
#define RADIO_CHIP_C6 1
#elif defined(CONFIG_IDF_TARGET_ESP32C5)
#define RADIO_CHIP_C5 1
#else
#ifdef OTBR_RADIO_CHIP_ESP32C6
#define RADIO_CHIP_C6 1
#endif
#ifdef OTBR_RADIO_CHIP_ESP32C5
#define RADIO_CHIP_C5 1
#endif
#endif

#if defined(RADIO_CHIP_C6) && defined(RADIO_CHIP_C5)
#error "radio_board.h: exactly one radio chip must be selected, both OTBR_RADIO_CHIP_ESP32C6 and OTBR_RADIO_CHIP_ESP32C5 are defined"
#elif defined(RADIO_CHIP_C6)
#include "radio_esp32c6.h"
#elif defined(RADIO_CHIP_C5)
#include "radio_esp32c5.h"
#else
#error "radio_board.h: exactly one radio chip must be selected, neither OTBR_RADIO_CHIP_ESP32C6 nor OTBR_RADIO_CHIP_ESP32C5 is defined"
#endif

/* Size of each radio application slot (ota_0, ota_1) in partitions_radio.csv; the largest RCP image the updater accepts. */
#define RADIO_OTA_SLOT_SIZE 0x180000

/* Radio flash regions the P4 touches during ROM recovery (partitions_radio.csv, spec 4.1). The bootloader offset is a
 * chip fact (RADIO_FLASH_BOOTLOADER_OFFSET). */
#define RADIO_FLASH_PTABLE_OFFSET  0x8000 /* partition table; ends where nvs starts */
#define RADIO_FLASH_NVS_OFFSET     0x9000
#define RADIO_FLASH_OTADATA_OFFSET 0xf000
#define RADIO_FLASH_OTADATA_SIZE   0x2000
#define RADIO_FLASH_TEST_OFFSET    0x20000 /* test partition: the frozen updater */
#define RADIO_FLASH_TEST_SIZE      0x80000
#define RADIO_FLASH_OTA0_OFFSET    0xa0000 /* first RCP slot: ROM recovery never touches it or anything after it */
