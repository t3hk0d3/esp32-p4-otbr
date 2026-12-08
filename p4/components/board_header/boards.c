#include "board_header.h"

#define N(a) (sizeof(a) / sizeof((a)[0]))

/* ESP32-P4-WIFI6-POE-ETH. Labels are the 40-pin header's pin numbers as printed (1..40; pin 1 = 3V3, pin 2 = 5V).
 * Source: the 2026-11-10 header map (docs/superpowers/specs/2026-11-10-header-io-design.md section 6), re-checked 2026-12-08
 * against docs/hardware/ESP32-P4-WIFI6-POE-ETH-Schematic.pdf (page 1: P4 symbol and header net names, power rails) and the
 * ESP-IDF v6.1 ESP32-P4 GPIO table (strapping pins GPIO34-38, USB-JTAG on GPIO24/25).
 *
 * Decisions beyond the map:
 *  - GPIO 36 is a strapping pin (10 k pull-up on board): not usable.
 *  - GPIO 53 enables the speaker amplifier, GPIO 7/8 are the audio codec I2C: on-board part, not usable.
 *  - GPIO 24..27 are the USB PHY pads: not usable.
 *  - GPIO 4/5/22 are the maintenance jumper, GPIO 6/54 the built-in radio, GPIO 37/38 the console: not usable.
 *  - GPIO 45..48 sit on a VDDPST bank fed by ESP_LDO_VO4, a firmware-set rail. Its voltage could not be confirmed from the
 *    schematic text, so these four are marked 1.8 V (conservative) rather than usable.
 *  - GPIO 0..3, 20, 21, 23, 32, 33: banks fed by ESP_3V3 on the schematic, no on-board connection. GPIO 0/1 carry an optional
 *    32.768 kHz crystal footprint (Y2); the firmware uses the internal slow clock. */
static const board_header_pin_t k_poe_eth_pins[] = {
    {7, "3", BOARD_HEADER_ONBOARD_PART},
    {8, "5", BOARD_HEADER_ONBOARD_PART},
    {23, "7", BOARD_HEADER_USABLE},
    {37, "8", BOARD_HEADER_CONSOLE},
    {38, "10", BOARD_HEADER_CONSOLE},
    {21, "11", BOARD_HEADER_USABLE},
    {22, "12", BOARD_HEADER_JUMPER},
    {20, "13", BOARD_HEADER_USABLE},
    {6, "15", BOARD_HEADER_BUILTIN_RADIO},
    {5, "16", BOARD_HEADER_JUMPER},
    {4, "18", BOARD_HEADER_JUMPER},
    {3, "19", BOARD_HEADER_USABLE},
    {2, "21", BOARD_HEADER_USABLE},
    {1, "22", BOARD_HEADER_USABLE},
    {0, "23", BOARD_HEADER_USABLE},
    {36, "24", BOARD_HEADER_STRAP},
    {32, "26", BOARD_HEADER_USABLE},
    {24, "27", BOARD_HEADER_USB},
    {25, "28", BOARD_HEADER_USB},
    {33, "29", BOARD_HEADER_USABLE},
    {26, "31", BOARD_HEADER_USB},
    {54, "32", BOARD_HEADER_BUILTIN_RADIO},
    {48, "33", BOARD_HEADER_LOW_VOLTAGE},
    {53, "35", BOARD_HEADER_ONBOARD_PART},
    {46, "36", BOARD_HEADER_LOW_VOLTAGE},
    {47, "37", BOARD_HEADER_LOW_VOLTAGE},
    {27, "38", BOARD_HEADER_USB},
    {45, "40", BOARD_HEADER_LOW_VOLTAGE},
};

/* The other four boards are not mapped yet: no pins, nothing usable. */
const board_header_t board_header_tables[] = {
    {"ESP32-P4-WIFI6-POE-ETH", true, "Waveshare schematic and header map, 2026-12-08", k_poe_eth_pins, N(k_poe_eth_pins)},
    {"ESP32-P4-WIFI6-DEV-KIT", false, "not mapped yet", NULL, 0},
    {"ESP32-P4-Module-DEV-KIT", false, "not mapped yet", NULL, 0},
    {"ESP32-P4-NANO", false, "not mapped yet", NULL, 0},
    {"ESP32-P4-NANO-WIFI6-DB", false, "not mapped yet", NULL, 0},
};

const size_t board_header_table_count = N(board_header_tables);
