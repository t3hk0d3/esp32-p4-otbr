// The radio facts of radio_board.h: the chip this project is built for (OTBR_RADIO_CHIP_ESP32C6 or _ESP32C5; test_host
// defines the first, test_host_c5 the second) decides every value (spec 3.7).
#include <string.h>
#include "unity.h"
#include "radio_board.h"

/* The loader targets are esp-serial-flasher enumerators, which the host build does not have: compare their spelling. */
#define SPELLING(x)  #x
#define SPELLED(x)   SPELLING(x)

/* The factory ESP-Hosted slots are no fact: the installer reads them from the radio's partition table at run time, and
 * a constant here would only feed the chip's base version (tools/base_version.cmake hashes the facts header). */
TEST_CASE("On either radio chip: carries no factory ESP-Hosted slots", "[rcp_sync][radio_board]")
{
#if defined(RADIO_STOCK_OTA0_OFFSET) || defined(RADIO_STOCK_OTA1_OFFSET) || defined(RADIO_STOCK_SLOT_SIZE)
    TEST_FAIL_MESSAGE("radio_board.h defines RADIO_STOCK_*: the installer reads the slots from the partition table");
#endif
}

#if OTBR_RADIO_CHIP_ESP32C5

TEST_CASE("On an esp32c5 board: names the chip", "[rcp_sync][radio_board]")
{
    TEST_ASSERT_EQUAL_STRING("c5", RADIO_SHORT);
    TEST_ASSERT_EQUAL_STRING("builtin-c5", RADIO_BUILTIN_ID);
    TEST_ASSERT_EQUAL_STRING("ESP32-C5 (built-in)", RADIO_LABEL);
    TEST_ASSERT_EQUAL_STRING("ESP32-C5", RADIO_CHIP_NAME);
    TEST_ASSERT_EQUAL_STRING("esp32c5", RADIO_CHIP_ID);
}

TEST_CASE("On an esp32c5 board: gives the SPI pins and the update pin", "[rcp_sync][radio_board]")
{
    TEST_ASSERT_EQUAL_INT(9, RADIO_PIN_SCLK);
    TEST_ASSERT_EQUAL_INT(10, RADIO_PIN_MOSI);
    TEST_ASSERT_EQUAL_INT(8, RADIO_PIN_MISO);
    TEST_ASSERT_EQUAL_INT(7, RADIO_PIN_CS);
    TEST_ASSERT_EQUAL_INT(14, RADIO_PIN_INT);
    TEST_ASSERT_EQUAL_INT(2, RADIO_PIN_UPDATE);
}

TEST_CASE("On an esp32c5 board: gives the chip ids and the flash facts", "[rcp_sync][radio_board]")
{
    TEST_ASSERT_EQUAL_STRING("ESP32C5_CHIP", SPELLED(RADIO_LOADER_TARGET));
    TEST_ASSERT_EQUAL_STRING("ESP32C6_CHIP", SPELLED(RADIO_OTHER_LOADER_TARGET));
    TEST_ASSERT_EQUAL_HEX16(0x0017, RADIO_IMAGE_CHIP_ID);
    TEST_ASSERT_EQUAL_HEX8(0x17, RADIO_HOSTED_CHIP_ID);
    TEST_ASSERT_EQUAL_HEX8(0x0D, RADIO_OTHER_HOSTED_CHIP_ID);
    TEST_ASSERT_EQUAL_STRING("esp32c6", RADIO_OTHER_CHIP_ID);
    TEST_ASSERT_EQUAL_HEX32(0x2000, RADIO_FLASH_BOOTLOADER_OFFSET);
    TEST_ASSERT_EQUAL_INT(0, RADIO_ROM_BAUD_CHANGE);
}


#else

TEST_CASE("On an esp32c6 board: names the chip", "[rcp_sync][radio_board]")
{
    TEST_ASSERT_EQUAL_STRING("c6", RADIO_SHORT);
    TEST_ASSERT_EQUAL_STRING("builtin-c6", RADIO_BUILTIN_ID);
    TEST_ASSERT_EQUAL_STRING("ESP32-C6 (built-in)", RADIO_LABEL);
    TEST_ASSERT_EQUAL_STRING("ESP32-C6", RADIO_CHIP_NAME);
    TEST_ASSERT_EQUAL_STRING("esp32c6", RADIO_CHIP_ID);
}

TEST_CASE("On an esp32c6 board: gives the SPI pins and the update pin", "[rcp_sync][radio_board]")
{
    TEST_ASSERT_EQUAL_INT(19, RADIO_PIN_SCLK);
    TEST_ASSERT_EQUAL_INT(18, RADIO_PIN_MOSI);
    TEST_ASSERT_EQUAL_INT(20, RADIO_PIN_MISO);
    TEST_ASSERT_EQUAL_INT(21, RADIO_PIN_CS);
    TEST_ASSERT_EQUAL_INT(22, RADIO_PIN_INT);
    TEST_ASSERT_EQUAL_INT(2, RADIO_PIN_UPDATE);
}

TEST_CASE("On an esp32c6 board: gives the chip ids and the flash facts", "[rcp_sync][radio_board]")
{
    TEST_ASSERT_EQUAL_STRING("ESP32C6_CHIP", SPELLED(RADIO_LOADER_TARGET));
    TEST_ASSERT_EQUAL_STRING("ESP32C5_CHIP", SPELLED(RADIO_OTHER_LOADER_TARGET));
    TEST_ASSERT_EQUAL_HEX16(0x000D, RADIO_IMAGE_CHIP_ID);
    TEST_ASSERT_EQUAL_HEX8(0x0D, RADIO_HOSTED_CHIP_ID);
    TEST_ASSERT_EQUAL_HEX8(0x17, RADIO_OTHER_HOSTED_CHIP_ID);
    TEST_ASSERT_EQUAL_STRING("esp32c5", RADIO_OTHER_CHIP_ID);
    TEST_ASSERT_EQUAL_HEX32(0x0, RADIO_FLASH_BOOTLOADER_OFFSET);
    TEST_ASSERT_EQUAL_INT(1, RADIO_ROM_BAUD_CHANGE);
}


#endif
