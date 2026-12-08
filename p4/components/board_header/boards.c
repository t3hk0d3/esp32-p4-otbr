#include "board_header_priv.h"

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
 *  - GPIO 45 switches the SD card's power (gate of Q1, AO3401, R27 10 k pull-down): on-board part. It also sits on the
 *    ESP_LDO_VO4 bank below.
 *  - GPIO 46..48 sit on a VDDPST bank fed by ESP_LDO_VO4, a firmware-set rail, 1.8 V by default (Waveshare's
 *    ESP32-P4-Module page): marked 1.8 V rather than usable.
 *  - GPIO 0/1 carry the 32.768 kHz crystal Y2 (R34 10 M, C16/C22 22 pF). The schematic marks unfitted parts "NC"; these
 *    are not marked: on-board part.
 *  - GPIO 2, 3, 20, 21, 23, 32, 33: banks fed by ESP_3V3 on the schematic, no on-board connection: usable. */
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
    {1, "22", BOARD_HEADER_ONBOARD_PART},
    {0, "23", BOARD_HEADER_ONBOARD_PART},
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
    {45, "40", BOARD_HEADER_ONBOARD_PART},
};

/* ESP32-P4-WIFI6-DEV-KIT. Labels are the 40-pin header's pin numbers in Waveshare's pinout (1..40; pin 1 = 3V3,
 * pin 2 = 5V): the same layout and GPIOs as the POE-ETH's header. The schematic's P6 symbol numbers the two rows the
 * other way round (its pin 1 is 5V) and the silkscreen prints signal names only; the pinout's numbering is the one
 * docs/first-install.md uses, checked on a Module-DEV-KIT on 2026-11-30.
 * Source: docs/hardware/ESP32-P4-WIFI6-DEV-KIT-Schematic.pdf (board Rev1.2), downloaded 2026-12-08 from
 * https://files.waveshare.com/wiki/ESP32-P4-WIFI6-DEV-KIT/ESP32-P4-WIFI6-DEV-KIT.pdf (linked from
 * docs.waveshare.com/ESP32-P4-WIFI6-DEV-KIT/Resources-And-Documents). Page 1: P6 ("Interface"), the P4 (U8) and its
 * supplies, Y2, MicroSD, PA, I3C; page 2: the P6 silkscreen.
 *
 * Not usable:
 *  - GPIO 7/8 are ESP_I2C_SDA/SCL (audio codec, camera and display connectors, I2C connector J10): on-board part.
 *  - GPIO 53 drives the speaker amplifier's enable (PA_CTRL through R73): on-board part.
 *  - GPIO 45 switches the SD card's power (gate of Q1, AO3401): on-board part.
 *  - GPIO 0/1 carry the 32.768 kHz crystal Y2 through R29/R33 (0R). The schematic marks unfitted parts "NC"; these
 *    are not marked: on-board part.
 *  - GPIO 36 is a strapping pin (R46 10 k pull-up): not usable.
 *  - GPIO 24..27 are the USB PHY pads (24/25 also reach USB1P1_N/P through R105/R106): not usable.
 *  - GPIO 46..48: their supply VDD_IO_5 is ESP_LDO_VO4, a firmware-set rail, 1.8 V by default (Waveshare's
 *    ESP32-P4-Module page): marked 1.8 V.
 *  - GPIO 4/5/22 are the maintenance jumper, GPIO 6/54 the built-in radio, GPIO 37/38 the console: not usable.
 * Usable: GPIO 2, 3, 20, 21, 23, 32, 33. VDD_LP, VDD_IO_0 and VDD_IO_4 are on ESP_3V3, and none of these GPIOs
 * reaches an on-board part. GPIO 32/33 also go to the I3C connector J9 with 2.2 k pull-ups to 3V3, which a UART line
 * tolerates. */
static const board_header_pin_t k_dev_kit_pins[] = {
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
    {1, "22", BOARD_HEADER_ONBOARD_PART},
    {0, "23", BOARD_HEADER_ONBOARD_PART},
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
    {45, "40", BOARD_HEADER_ONBOARD_PART},
};

/* ESP32-P4-Module-DEV-KIT. The same 40-pin header as the WIFI6-DEV-KIT (same P6 net list, same silkscreen); labels as
 * there.
 * Source: docs/hardware/ESP32-P4-Module-DEV-KIT-Schematic.pdf, downloaded 2026-12-08 from
 * https://files.waveshare.com/wiki/ESP32-P4-Module-DEV-KIT/ESP32-P4-Module-DEV-KIT.pdf (linked from
 * docs.waveshare.com/ESP32-P4-Module-DEV-KIT/Resources-And-Documents). Page 1: P6 ("Interface"), the module U2,
 * MicroSD, PA, I3C; page 2: the P6 silkscreen. The P4 sits inside Waveshare's ESP32-P4-Module (U2), which the
 * schematic shows as a box. The module's page (docs.waveshare.com/ESP32-P4-Module, read 2026-12-08) names ESP_LDO_VO4
 * (1.8 V by default) as the IO supply of GPIO 39..48 and no other separate IO supply (ESP_3V3 feeds the module), and
 * offers GPIO 0/1 for an external 32.768 kHz crystal; no 32.768 kHz crystal appears on this carrier's schematic.
 *
 * Not usable:
 *  - GPIO 7/8 (ESP_I2C_SDA/SCL: audio codec, camera and display connectors, J10), GPIO 53 (amplifier enable PA_CTRL
 *    through R52), GPIO 45 (SD card power switch Q1): on-board part.
 *  - GPIO 0/1: no crystal on this carrier, but they are the P4's 32.768 kHz crystal pins, which every other board fills
 *    with Y2; refused the same way on every board (decided 2026-12-08): on-board part.
 *  - GPIO 36 (strapping pin), GPIO 24..27 (USB PHY pads), GPIO 46..48 (ESP_LDO_VO4, marked 1.8 V), GPIO 4/5/22
 *    (maintenance jumper), GPIO 6/54 (built-in radio), GPIO 37/38 (console): not usable.
 * Usable: GPIO 2, 3, 20, 21, 23, 32, 33, which reach no on-board part. GPIO 32/33 also go to the I3C connector J9 with
 * 2.2 k pull-ups to 3V3, which a UART line tolerates. */
static const board_header_pin_t k_module_pins[] = {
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
    {1, "22", BOARD_HEADER_ONBOARD_PART},
    {0, "23", BOARD_HEADER_ONBOARD_PART},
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
    {45, "40", BOARD_HEADER_ONBOARD_PART},
};

/* ESP32-P4-NANO. Labels are the two 2x13 headers' names and pin numbers on the schematic (P1-1..P1-26, P2-1..P2-26),
 * as docs/first-install.md uses them (jumper on P1-11/12/16, built-in radio lines on P2-12/13).
 * Source: docs/hardware/ESP32-P4-NANO-Schematic.pdf (one page, dated 2024-10-25), downloaded 2026-12-08 from
 * https://files.waveshare.com/wiki/ESP32-P4-NANO/ESP32-P4-NANO-schematic.pdf (linked from
 * docs.waveshare.com/ESP32-P4-NANO/Resources-And-Documents): "Interface" (P1, P2), the P4 (U7) and its supplies, Y2,
 * MicroSD, PA. Not checked on a board.
 *
 * Not usable:
 *  - GPIO 7/8 (P1-3/5) are ESP_I2C_SDA/SCL (audio codec, camera and display connectors): on-board part.
 *  - GPIO 53 (P2-14) is the speaker amplifier's enable PA_CTRL: on-board part.
 *  - GPIO 45 (P2-19) switches the SD card's power (gate of Q1, AO3401): on-board part.
 *  - GPIO 0/1 (P2-6/8) carry the 32.768 kHz crystal Y2 through R32/R36 (0R). The schematic marks unfitted parts "NC";
 *    these are not marked: on-board part.
 *  - GPIO 36 (P1-26) is a strapping pin (R41 10 k pull-up): not usable.
 *  - GPIO 24..27 (P1-18/19/21/22) are the USB PHY pads: not usable.
 *  - GPIO 46..48 (P2-17/15/16): their supply VDDPST_5 is ESP_LDO_VO4, a firmware-set rail, 1.8 V by default (it is also
 *    on P2-2): marked 1.8 V.
 *  - GPIO 4/5/22 are the maintenance jumper, GPIO 6/54 the built-in radio, GPIO 37/38 the console: not usable.
 * Usable: GPIO 2, 3, 20, 21, 23, 32, 33. VDDPST_1, _2 and _4 are on ESP_3V3, and none of these GPIOs reaches an
 * on-board part.
 * The headers' other pins are power, ground and the C6's UART0, IO9, IO12 and IO13 (P2-20..24). */
static const board_header_pin_t k_nano_pins[] = {
    {7, "P1-3", BOARD_HEADER_ONBOARD_PART},
    {8, "P1-5", BOARD_HEADER_ONBOARD_PART},
    {23, "P1-7", BOARD_HEADER_USABLE},
    {37, "P1-8", BOARD_HEADER_CONSOLE},
    {38, "P1-10", BOARD_HEADER_CONSOLE},
    {5, "P1-11", BOARD_HEADER_JUMPER},
    {4, "P1-12", BOARD_HEADER_JUMPER},
    {20, "P1-13", BOARD_HEADER_USABLE},
    {21, "P1-15", BOARD_HEADER_USABLE},
    {22, "P1-16", BOARD_HEADER_JUMPER},
    {24, "P1-18", BOARD_HEADER_USB},
    {25, "P1-19", BOARD_HEADER_USB},
    {26, "P1-21", BOARD_HEADER_USB},
    {27, "P1-22", BOARD_HEADER_USB},
    {32, "P1-23", BOARD_HEADER_USABLE},
    {33, "P1-24", BOARD_HEADER_USABLE},
    {36, "P1-26", BOARD_HEADER_STRAP},
    {0, "P2-6", BOARD_HEADER_ONBOARD_PART},
    {1, "P2-8", BOARD_HEADER_ONBOARD_PART},
    {3, "P2-9", BOARD_HEADER_USABLE},
    {2, "P2-11", BOARD_HEADER_USABLE},
    {6, "P2-12", BOARD_HEADER_BUILTIN_RADIO},
    {54, "P2-13", BOARD_HEADER_BUILTIN_RADIO},
    {53, "P2-14", BOARD_HEADER_ONBOARD_PART},
    {47, "P2-15", BOARD_HEADER_LOW_VOLTAGE},
    {48, "P2-16", BOARD_HEADER_LOW_VOLTAGE},
    {46, "P2-17", BOARD_HEADER_LOW_VOLTAGE},
    {45, "P2-19", BOARD_HEADER_ONBOARD_PART},
};

/* ESP32-P4-NANO-WIFI6-DB, the board with the ESP32-C5 radio. The same P1/P2 headers as the NANO, with the same P4
 * GPIOs on the same pins; labels as there. Only P2's radio side differs: P2-20/22/24 are the C5's U0RXD, U0TXD and
 * C5_BOOT (IO28), P2-21/23 the P4's USB data lines USBD_P/N; none of them is a P4 GPIO.
 * Source: docs/hardware/ESP32-P4-NANO-WIFI6-DB-Schematic.pdf, downloaded 2026-12-08 from Waveshare's GitHub
 * organisation:
 * https://raw.githubusercontent.com/waveshareteam/ESP32-P4-NANO-WIFI6-DB/main/hardware/schematics/ESP32-P4-NANO-WIFI6-DB.pdf
 * (linked as github.com/waveshareteam/ESP32-P4-NANO-WIFI6-DB/blob/main/hardware/schematics/ESP32-P4-NANO-WIFI6-DB.pdf
 * from docs.waveshare.com/ESP32-P4-NANO-WIFI6-DB/Resources-And-Documents). Page 3: "Interface" (P1, P2), the P4 (U7)
 * and its supplies, Y2, MicroSD, PA; pages 1 and 2 are board drawings.
 *
 * Not usable:
 *  - GPIO 7/8 (P1-3/5) are ESP_I2C_SDA/SCL (audio codec, camera and display connectors): on-board part.
 *  - GPIO 53 (P2-14) is the speaker amplifier's enable (PA_CTRL through R71 into U12, NS4150B): on-board part.
 *  - GPIO 45 (P2-19) switches the SD card's power (gate of Q1, AO3401, R27 10 k pull-down): on-board part.
 *  - GPIO 0/1 (P2-6/8) carry the 32.768 kHz crystal Y2 through R32/R36 (0R). The schematic marks unfitted parts "NC";
 *    these are not marked: on-board part.
 *  - GPIO 36 (P1-26) is a strapping pin (R41 10 k pull-up): not usable.
 *  - GPIO 24..27 (P1-18/19/21/22) are the USB PHY pads: not usable.
 *  - GPIO 46..48 (P2-17/15/16): their supply VDDPST_5 is ESP_LDO_VO4, a firmware-set rail, 1.8 V by default (it is also
 *    on P2-2): marked 1.8 V.
 *  - GPIO 4/5/22 are the maintenance jumper (P1-12/11/16), GPIO 6/54 the built-in radio (P2-12/13), GPIO 37/38 the
 *    console: not usable.
 * Usable: GPIO 2, 3, 20, 21, 23, 32, 33. VDDPST_1, _2 and _4 are on ESP_3V3, and none of these GPIOs reaches an
 * on-board part. */
static const board_header_pin_t k_nano_db_pins[] = {
    {7, "P1-3", BOARD_HEADER_ONBOARD_PART},
    {8, "P1-5", BOARD_HEADER_ONBOARD_PART},
    {23, "P1-7", BOARD_HEADER_USABLE},
    {37, "P1-8", BOARD_HEADER_CONSOLE},
    {38, "P1-10", BOARD_HEADER_CONSOLE},
    {5, "P1-11", BOARD_HEADER_JUMPER},
    {4, "P1-12", BOARD_HEADER_JUMPER},
    {20, "P1-13", BOARD_HEADER_USABLE},
    {21, "P1-15", BOARD_HEADER_USABLE},
    {22, "P1-16", BOARD_HEADER_JUMPER},
    {24, "P1-18", BOARD_HEADER_USB},
    {25, "P1-19", BOARD_HEADER_USB},
    {26, "P1-21", BOARD_HEADER_USB},
    {27, "P1-22", BOARD_HEADER_USB},
    {32, "P1-23", BOARD_HEADER_USABLE},
    {33, "P1-24", BOARD_HEADER_USABLE},
    {36, "P1-26", BOARD_HEADER_STRAP},
    {0, "P2-6", BOARD_HEADER_ONBOARD_PART},
    {1, "P2-8", BOARD_HEADER_ONBOARD_PART},
    {3, "P2-9", BOARD_HEADER_USABLE},
    {2, "P2-11", BOARD_HEADER_USABLE},
    {6, "P2-12", BOARD_HEADER_BUILTIN_RADIO},
    {54, "P2-13", BOARD_HEADER_BUILTIN_RADIO},
    {53, "P2-14", BOARD_HEADER_ONBOARD_PART},
    {47, "P2-15", BOARD_HEADER_LOW_VOLTAGE},
    {48, "P2-16", BOARD_HEADER_LOW_VOLTAGE},
    {46, "P2-17", BOARD_HEADER_LOW_VOLTAGE},
    {45, "P2-19", BOARD_HEADER_ONBOARD_PART},
};

const board_header_t board_header_tables[] = {
    {"ESP32-P4-WIFI6-POE-ETH", true, "Waveshare schematic and header map, 2026-12-08", k_poe_eth_pins, N(k_poe_eth_pins)},
    {"ESP32-P4-WIFI6-DEV-KIT", true, "Waveshare schematic (Rev1.2), 2026-12-08", k_dev_kit_pins, N(k_dev_kit_pins)},
    {"ESP32-P4-Module-DEV-KIT", true, "Waveshare schematic, module page, 2026-12-08", k_module_pins, N(k_module_pins)},
    {"ESP32-P4-NANO", true, "Waveshare schematic, 2026-12-08", k_nano_pins, N(k_nano_pins)},
    {"ESP32-P4-NANO-WIFI6-DB", true, "Waveshare schematic, 2026-12-08", k_nano_db_pins, N(k_nano_db_pins)},
};

const size_t board_header_table_count = N(board_header_tables);
