#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "board_header.h"
#include "unity.h"
#include "unity_test_runner.h"

#define POE_ETH "ESP32-P4-WIFI6-POE-ETH"
#define MAX_PINS 128

/** Every board in p4/targets/targets.json. */
static const char *const k_boards[] = {
    "ESP32-P4-WIFI6-POE-ETH", "ESP32-P4-WIFI6-DEV-KIT", "ESP32-P4-Module-DEV-KIT", "ESP32-P4-NANO", "ESP32-P4-NANO-WIFI6-DB",
};
#define N_BOARDS (sizeof(k_boards) / sizeof(k_boards[0]))

/* ---- board_header_for ---- */

TEST_CASE("Known board id: returns that board's table", "[board_header]")
{
    const board_header_t *h = board_header_for(POE_ETH);

    TEST_ASSERT_NOT_NULL(h);
    TEST_ASSERT_EQUAL_STRING(POE_ETH, h->board_id);
    TEST_ASSERT_TRUE(h->mapped);
    TEST_ASSERT_NOT_NULL(h->source);
    TEST_ASSERT_NOT_NULL(h->pins);
    TEST_ASSERT_GREATER_THAN(0, (int)h->n);
}

TEST_CASE("Unknown board id or NULL: returns NULL", "[board_header]")
{
    TEST_ASSERT_NULL(board_header_for("ESP32-P4-NOPE"));
    TEST_ASSERT_NULL(board_header_for(""));
    TEST_ASSERT_NULL(board_header_for(NULL));
}

/* ---- board_header_find ---- */

TEST_CASE("GPIO on the header: returns its entry", "[board_header]")
{
    const board_header_t *h = board_header_for(POE_ETH);
    const board_header_pin_t *p = board_header_find(h, 23);

    TEST_ASSERT_NOT_NULL(p);
    TEST_ASSERT_EQUAL_UINT8(23, p->gpio);
    TEST_ASSERT_EQUAL_STRING("7", p->label);
    TEST_ASSERT_EQUAL(BOARD_HEADER_USABLE, p->use);
    TEST_ASSERT_EQUAL(BOARD_HEADER_STRAP, board_header_find(h, 36)->use);
    TEST_ASSERT_EQUAL(BOARD_HEADER_ONBOARD_PART, board_header_find(h, 53)->use);
}

TEST_CASE("GPIO not on the header: returns NULL", "[board_header]")
{
    const board_header_t *h = board_header_for(POE_ETH);

    TEST_ASSERT_NULL(board_header_find(h, 31)); /* Ethernet MDC */
    TEST_ASSERT_NULL(board_header_find(h, -1));
    TEST_ASSERT_NULL(board_header_find(h, 55));
    TEST_ASSERT_NULL(board_header_find(NULL, 23));
}

/* ---- per-board tables (read from each board's schematic) ---- */

/** The entry of `gpio` on `board_id`'s header; fails the test when the board is unknown, unmapped or lacks the GPIO. */
static const board_header_pin_t *pin_of(const char *board_id, int gpio)
{
    const board_header_t *h = board_header_for(board_id);

    TEST_ASSERT_NOT_NULL_MESSAGE(h, board_id);
    TEST_ASSERT_TRUE_MESSAGE(h->mapped, board_id);
    const board_header_pin_t *p = board_header_find(h, gpio);
    TEST_ASSERT_NOT_NULL_MESSAGE(p, board_id);
    return p;
}

TEST_CASE("WIFI6-POE-ETH header: refuses GPIO 0, 1 and 45 as on-board parts", "[board_header]")
{
    TEST_ASSERT_EQUAL(BOARD_HEADER_ONBOARD_PART, pin_of(POE_ETH, 0)->use);  /* 32.768 kHz crystal */
    TEST_ASSERT_EQUAL(BOARD_HEADER_ONBOARD_PART, pin_of(POE_ETH, 1)->use);
    TEST_ASSERT_EQUAL(BOARD_HEADER_ONBOARD_PART, pin_of(POE_ETH, 45)->use); /* SD card power */
}

TEST_CASE("WIFI6-DEV-KIT header: refuses GPIO 22, 53 and 0, allows GPIO 20 on pin 13", "[board_header]")
{
    TEST_ASSERT_EQUAL(BOARD_HEADER_JUMPER, pin_of("ESP32-P4-WIFI6-DEV-KIT", 22)->use);
    TEST_ASSERT_EQUAL(BOARD_HEADER_ONBOARD_PART, pin_of("ESP32-P4-WIFI6-DEV-KIT", 53)->use); /* amplifier enable */
    TEST_ASSERT_EQUAL(BOARD_HEADER_ONBOARD_PART, pin_of("ESP32-P4-WIFI6-DEV-KIT", 0)->use);  /* 32.768 kHz crystal */
    TEST_ASSERT_EQUAL(BOARD_HEADER_USABLE, pin_of("ESP32-P4-WIFI6-DEV-KIT", 20)->use);
    TEST_ASSERT_EQUAL_STRING("13", pin_of("ESP32-P4-WIFI6-DEV-KIT", 20)->label);
}

TEST_CASE("Module-DEV-KIT header: refuses GPIO 6, 45 and 0, allows GPIO 2 on pin 21", "[board_header]")
{
    TEST_ASSERT_EQUAL(BOARD_HEADER_BUILTIN_RADIO, pin_of("ESP32-P4-Module-DEV-KIT", 6)->use);
    TEST_ASSERT_EQUAL(BOARD_HEADER_ONBOARD_PART, pin_of("ESP32-P4-Module-DEV-KIT", 45)->use); /* SD card power */
    TEST_ASSERT_EQUAL(BOARD_HEADER_ONBOARD_PART, pin_of("ESP32-P4-Module-DEV-KIT", 0)->use);  /* crystal pins */
    TEST_ASSERT_EQUAL(BOARD_HEADER_USABLE, pin_of("ESP32-P4-Module-DEV-KIT", 2)->use);
    TEST_ASSERT_EQUAL_STRING("21", pin_of("ESP32-P4-Module-DEV-KIT", 2)->label);
}

TEST_CASE("NANO header: refuses GPIO 54 and 53, allows GPIO 32 on P1-23", "[board_header]")
{
    TEST_ASSERT_EQUAL(BOARD_HEADER_BUILTIN_RADIO, pin_of("ESP32-P4-NANO", 54)->use);
    TEST_ASSERT_EQUAL_STRING("P2-13", pin_of("ESP32-P4-NANO", 54)->label);
    TEST_ASSERT_EQUAL(BOARD_HEADER_ONBOARD_PART, pin_of("ESP32-P4-NANO", 53)->use); /* amplifier enable */
    TEST_ASSERT_EQUAL(BOARD_HEADER_USABLE, pin_of("ESP32-P4-NANO", 32)->use);
    TEST_ASSERT_EQUAL_STRING("P1-23", pin_of("ESP32-P4-NANO", 32)->label);
}

TEST_CASE("NANO-WIFI6-DB header: refuses GPIO 6 and 0, allows GPIO 21 on P1-15", "[board_header]")
{
    TEST_ASSERT_EQUAL(BOARD_HEADER_BUILTIN_RADIO, pin_of("ESP32-P4-NANO-WIFI6-DB", 6)->use);
    TEST_ASSERT_EQUAL_STRING("P2-12", pin_of("ESP32-P4-NANO-WIFI6-DB", 6)->label);
    TEST_ASSERT_EQUAL(BOARD_HEADER_ONBOARD_PART, pin_of("ESP32-P4-NANO-WIFI6-DB", 0)->use); /* 32.768 kHz crystal */
    TEST_ASSERT_EQUAL(BOARD_HEADER_USABLE, pin_of("ESP32-P4-NANO-WIFI6-DB", 21)->use);
    TEST_ASSERT_EQUAL_STRING("P1-15", pin_of("ESP32-P4-NANO-WIFI6-DB", 21)->label);
}

/* ---- board_header_use_reason ---- */

TEST_CASE("USABLE: use_reason returns NULL", "[board_header]")
{
    TEST_ASSERT_NULL(board_header_use_reason(BOARD_HEADER_USABLE));
}

TEST_CASE("Any other use: use_reason returns its fixed text", "[board_header]")
{
    TEST_ASSERT_EQUAL_STRING("Ethernet", board_header_use_reason(BOARD_HEADER_ETHERNET));
    TEST_ASSERT_EQUAL_STRING("built-in radio", board_header_use_reason(BOARD_HEADER_BUILTIN_RADIO));
    TEST_ASSERT_EQUAL_STRING("console", board_header_use_reason(BOARD_HEADER_CONSOLE));
    TEST_ASSERT_EQUAL_STRING("maintenance jumper", board_header_use_reason(BOARD_HEADER_JUMPER));
    TEST_ASSERT_EQUAL_STRING("boot strap", board_header_use_reason(BOARD_HEADER_STRAP));
    TEST_ASSERT_EQUAL_STRING("USB", board_header_use_reason(BOARD_HEADER_USB));
    TEST_ASSERT_EQUAL_STRING("1.8 V", board_header_use_reason(BOARD_HEADER_LOW_VOLTAGE));
    TEST_ASSERT_EQUAL_STRING("on-board part", board_header_use_reason(BOARD_HEADER_ONBOARD_PART));
}

/* ---- invariants over every table ---- */

TEST_CASE("Any table: lists no GPIO twice and no header label twice", "[board_header]")
{
    for (size_t b = 0; b < N_BOARDS; b++) {
        const board_header_t *h = board_header_for(k_boards[b]);

        TEST_ASSERT_NOT_NULL_MESSAGE(h, k_boards[b]);
        for (size_t i = 0; i < h->n; i++) {
            TEST_ASSERT_LESS_OR_EQUAL_UINT8(54, h->pins[i].gpio);
            TEST_ASSERT_NOT_NULL(h->pins[i].label);
            for (size_t j = i + 1; j < h->n; j++) {
                TEST_ASSERT_NOT_EQUAL_MESSAGE(h->pins[i].gpio, h->pins[j].gpio, k_boards[b]);
                TEST_ASSERT_NOT_EQUAL_MESSAGE(0, strcmp(h->pins[i].label, h->pins[j].label), k_boards[b]);
            }
        }
    }
}

static bool not_usable(const board_header_t *h, int gpio)
{
    const board_header_pin_t *p = board_header_find(h, gpio);

    return p == NULL || p->use != BOARD_HEADER_USABLE;
}

/**
 * The GPIO of every `#define P4_PIN_<name> <number>` line of the firmware's board.h; jumper[i] whether it is one of the
 * maintenance jumper's (`P4_PIN_JUMPER_*`).
 */
static size_t board_h_pins(int *out, bool *jumper, size_t max)
{
    FILE *f = fopen(BOARD_H_PATH, "r");
    char line[160];
    size_t n = 0;

    TEST_ASSERT_NOT_NULL_MESSAGE(f, BOARD_H_PATH);
    while (fgets(line, sizeof(line), f) != NULL && n < max) {
        char name[64];
        int gpio;

        if (sscanf(line, "#define P4_PIN_%63s %d", name, &gpio) == 2) {
            jumper[n] = strncmp(name, "JUMPER_", strlen("JUMPER_")) == 0;
            out[n++] = gpio;
        }
    }
    fclose(f);
    return n;
}

TEST_CASE("Any table: marks every GPIO board.h names as not usable, the jumper's as BOARD_HEADER_JUMPER",
          "[board_header]")
{
    /* The RMII data pins and the console UART0 are named in board.h's comments, not as P4_PIN_* macros. */
    static const int k_extra[] = {28, 29, 30, 34, 35, 49, 37, 38};
    int pins[MAX_PINS];
    bool jumper[MAX_PINS];
    size_t n = board_h_pins(pins, jumper, MAX_PINS);
    size_t n_jumper = 0;

    TEST_ASSERT_GREATER_OR_EQUAL(20, (int)n);
    for (size_t i = 0; i < n; i++) {
        n_jumper += jumper[i];
    }
    TEST_ASSERT_EQUAL_UINT32(3, n_jumper); /* RX, TX, BOOT */
    for (size_t b = 0; b < N_BOARDS; b++) {
        const board_header_t *h = board_header_for(k_boards[b]);

        for (size_t i = 0; i < n; i++) {
            TEST_ASSERT_TRUE_MESSAGE(not_usable(h, pins[i]), k_boards[b]);
            if (jumper[i]) {
                /* Usable while the maintenance jumper is off in settings: radio_mux tells by this use. */
                const board_header_pin_t *p = board_header_find(h, pins[i]);

                TEST_ASSERT_NOT_NULL_MESSAGE(p, k_boards[b]);
                TEST_ASSERT_EQUAL_MESSAGE(BOARD_HEADER_JUMPER, p->use, k_boards[b]);
            }
        }
        for (size_t i = 0; i < sizeof(k_extra) / sizeof(k_extra[0]); i++) {
            TEST_ASSERT_TRUE_MESSAGE(not_usable(h, k_extra[i]), k_boards[b]);
        }
    }
}

void app_main(void)
{
    UNITY_BEGIN();
    unity_run_all_tests();
    int failures = (int)UNITY_END();
    exit(failures == 0 ? 0 : 1);
}
