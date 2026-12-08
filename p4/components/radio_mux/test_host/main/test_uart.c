// Wired UART radios (spec 5.1-5.6): ids, the pins check and its reasons, the NVS index key. Fixture header tables only:
// no test depends on a real board's pins.
#include <stdio.h>
#include <string.h>

#include "board_header.h"
#include "radio_mux_core.h"
#include "radio_mux_orch_core.h"
#include "unity.h"

#define R_TX RADIO_MUX_UART_ROLE_TX
#define R_RX RADIO_MUX_UART_ROLE_RX
#define R_RTS RADIO_MUX_UART_ROLE_RTS
#define R_CTS RADIO_MUX_UART_ROLE_CTS
#define R_RESET RADIO_MUX_UART_ROLE_RESET

// Usable: 20, 21, 23, 24, 26, 27. One of each other use: 30..37.
static const board_header_pin_t k_pins[] = {
    {20, "IO20", BOARD_HEADER_USABLE},       {21, "IO21", BOARD_HEADER_USABLE},
    {23, "IO23", BOARD_HEADER_USABLE},       {24, "IO24", BOARD_HEADER_USABLE},
    {26, "IO26", BOARD_HEADER_USABLE},       {27, "IO27", BOARD_HEADER_USABLE},
    {30, "IO30", BOARD_HEADER_ETHERNET},     {31, "IO31", BOARD_HEADER_BUILTIN_RADIO},
    {32, "IO32", BOARD_HEADER_CONSOLE},      {33, "IO33", BOARD_HEADER_JUMPER},
    {34, "IO34", BOARD_HEADER_STRAP},        {35, "IO35", BOARD_HEADER_USB},
    {36, "IO36", BOARD_HEADER_LOW_VOLTAGE},  {37, "IO37", BOARD_HEADER_ONBOARD_PART},
};
static const board_header_t k_hdr = {
    .board_id = "fixture", .mapped = true, .source = "test", .pins = k_pins, .n = sizeof(k_pins) / sizeof(k_pins[0]),
};
static const board_header_t k_unmapped = {
    .board_id = "fixture-unmapped", .mapped = false, .source = "test", .pins = k_pins,
    .n = sizeof(k_pins) / sizeof(k_pins[0]),
};

static radio_mux_uart_pins_t pins(int tx, int rx, int rts, int cts, int reset)
{
    return (radio_mux_uart_pins_t) {
        .pin = {tx, rx, rts, cts, reset}
    };
}

/* ---- radio_mux_uart_id / radio_mux_uart_index ---- */

TEST_CASE("Index 0 or 1: gives uart-1 or uart-2", "[radio_mux]")
{
    char id[RADIO_MUX_ID_MAX];

    radio_mux_uart_id(0, id);
    TEST_ASSERT_EQUAL_STRING("uart-1", id);
    radio_mux_uart_id(1, id);
    TEST_ASSERT_EQUAL_STRING("uart-2", id);
}

TEST_CASE("uart-1 or uart-2: gives 0 or 1", "[radio_mux]")
{
    TEST_ASSERT_EQUAL_INT(0, radio_mux_uart_index("uart-1"));
    TEST_ASSERT_EQUAL_INT(1, radio_mux_uart_index("uart-2"));
}

TEST_CASE("Any other id: gives -1", "[radio_mux]")
{
    const char *other[] = {"uart-0", "uart-3", "uart-", "uart-11", "uart-1x", "usb-303a-4001", RADIO_MUX_BUILTIN_ID, ""};

    for (size_t i = 0; i < sizeof(other) / sizeof(other[0]); i++) {
        TEST_ASSERT_EQUAL_INT_MESSAGE(-1, radio_mux_uart_index(other[i]), other[i]);
    }
    TEST_ASSERT_EQUAL_INT(-1, radio_mux_uart_index(NULL));
}

/* ---- radio_mux_uart_free_index ---- */

TEST_CASE("Some index free: returns the lowest free one", "[radio_mux]")
{
    bool none[RADIO_MUX_UART_MAX] = {false, false};
    bool first[RADIO_MUX_UART_MAX] = {true, false};
    bool second[RADIO_MUX_UART_MAX] = {false, true};

    TEST_ASSERT_EQUAL_UINT32(0, radio_mux_uart_free_index(none));
    TEST_ASSERT_EQUAL_UINT32(1, radio_mux_uart_free_index(first));
    TEST_ASSERT_EQUAL_UINT32(0, radio_mux_uart_free_index(second));
}

TEST_CASE("Both used: returns RADIO_MUX_UART_MAX", "[radio_mux]")
{
    bool both[RADIO_MUX_UART_MAX] = {true, true};

    TEST_ASSERT_EQUAL_UINT32(RADIO_MUX_UART_MAX, radio_mux_uart_free_index(both));
}

/* ---- radio_mux_uart_pins_check ---- */

TEST_CASE("TX and RX on usable pins, nothing else: returns OK", "[radio_mux]")
{
    radio_mux_uart_pins_t p = pins(20, 21, -1, -1, -1);
    radio_mux_uart_role_t bad = R_RESET;

    TEST_ASSERT_EQUAL(RADIO_MUX_UART_PINS_OK, radio_mux_uart_pins_check(&k_hdr, &p, NULL, true, &bad));
}

TEST_CASE("All five roles on usable, distinct pins: returns OK", "[radio_mux]")
{
    radio_mux_uart_pins_t p = pins(20, 21, 23, 24, 26);

    TEST_ASSERT_EQUAL(RADIO_MUX_UART_PINS_OK, radio_mux_uart_pins_check(&k_hdr, &p, NULL, true, NULL));
}

TEST_CASE("TX or RX not given: returns MISSING with that role", "[radio_mux]")
{
    radio_mux_uart_role_t bad;
    radio_mux_uart_pins_t no_tx = pins(-1, 21, -1, -1, -1);
    radio_mux_uart_pins_t no_rx = pins(20, -1, -1, -1, -1);

    TEST_ASSERT_EQUAL(RADIO_MUX_UART_PINS_MISSING, radio_mux_uart_pins_check(&k_hdr, &no_tx, NULL, true, &bad));
    TEST_ASSERT_EQUAL(R_TX, bad);
    TEST_ASSERT_EQUAL(RADIO_MUX_UART_PINS_MISSING, radio_mux_uart_pins_check(&k_hdr, &no_rx, NULL, true, &bad));
    TEST_ASSERT_EQUAL(R_RX, bad);
}

TEST_CASE("RTS without CTS, or CTS without RTS: returns HALF_FLOW with the given one's role", "[radio_mux]")
{
    radio_mux_uart_role_t bad;
    radio_mux_uart_pins_t rts_only = pins(20, 21, 23, -1, -1);
    radio_mux_uart_pins_t cts_only = pins(20, 21, -1, 24, -1);

    TEST_ASSERT_EQUAL(RADIO_MUX_UART_PINS_HALF_FLOW, radio_mux_uart_pins_check(&k_hdr, &rts_only, NULL, true, &bad));
    TEST_ASSERT_EQUAL(R_RTS, bad);
    TEST_ASSERT_EQUAL(RADIO_MUX_UART_PINS_HALF_FLOW, radio_mux_uart_pins_check(&k_hdr, &cts_only, NULL, true, &bad));
    TEST_ASSERT_EQUAL(R_CTS, bad);
}

TEST_CASE("One GPIO in two roles: returns TWICE with the later role", "[radio_mux]")
{
    radio_mux_uart_role_t bad;
    radio_mux_uart_pins_t p = pins(20, 21, -1, -1, 20);

    TEST_ASSERT_EQUAL(RADIO_MUX_UART_PINS_TWICE, radio_mux_uart_pins_check(&k_hdr, &p, NULL, true, &bad));
    TEST_ASSERT_EQUAL(R_RESET, bad);
    p = pins(20, 20, -1, -1, -1);
    TEST_ASSERT_EQUAL(RADIO_MUX_UART_PINS_TWICE, radio_mux_uart_pins_check(&k_hdr, &p, NULL, true, &bad));
    TEST_ASSERT_EQUAL(R_RX, bad);
}

TEST_CASE("A GPIO not on the header: returns UNAVAILABLE with its role", "[radio_mux]")
{
    radio_mux_uart_role_t bad;
    radio_mux_uart_pins_t p = pins(20, 21, -1, -1, 40);
    radio_mux_uart_pins_t out_of_range = pins(20, 99, -1, -1, -1);

    TEST_ASSERT_EQUAL(RADIO_MUX_UART_PINS_UNAVAILABLE, radio_mux_uart_pins_check(&k_hdr, &p, NULL, true, &bad));
    TEST_ASSERT_EQUAL(R_RESET, bad);
    TEST_ASSERT_EQUAL(RADIO_MUX_UART_PINS_UNAVAILABLE,
                      radio_mux_uart_pins_check(&k_hdr, &out_of_range, NULL, true, &bad));
    TEST_ASSERT_EQUAL(R_RX, bad);
}

TEST_CASE("A GPIO the board uses: returns UNAVAILABLE with its role", "[radio_mux]")
{
    for (int gpio = 30; gpio <= 37; gpio++) {
        radio_mux_uart_role_t bad = R_TX;
        radio_mux_uart_pins_t p = pins(20, gpio, -1, -1, -1);
        char msg[16];

        snprintf(msg, sizeof(msg), "GPIO %d", gpio);
        TEST_ASSERT_EQUAL_MESSAGE(RADIO_MUX_UART_PINS_UNAVAILABLE, radio_mux_uart_pins_check(&k_hdr, &p, NULL, true, &bad),
                                  msg);
        TEST_ASSERT_EQUAL_MESSAGE(R_RX, bad, msg);
    }
}

TEST_CASE("Pin no longer usable: returns UNAVAILABLE with its role", "[radio_mux]")
{
    // Stored pins checked against a table that changed under them: 24 was usable, now it is a boot strap.
    static const board_header_pin_t changed[] = {
        {20, "IO20", BOARD_HEADER_USABLE}, {21, "IO21", BOARD_HEADER_USABLE}, {24, "IO24", BOARD_HEADER_STRAP},
    };
    const board_header_t hdr = {.board_id = "fixture", .mapped = true, .source = "test", .pins = changed, .n = 3};
    radio_mux_uart_pins_t stored = pins(20, 21, -1, -1, 24);
    radio_mux_uart_role_t bad;

    TEST_ASSERT_EQUAL(RADIO_MUX_UART_PINS_UNAVAILABLE, radio_mux_uart_pins_check(&hdr, &stored, NULL, true, &bad));
    TEST_ASSERT_EQUAL(R_RESET, bad);
}

TEST_CASE("Unmapped board: returns UNAVAILABLE for TX", "[radio_mux]")
{
    radio_mux_uart_pins_t p = pins(20, 21, -1, -1, -1);
    radio_mux_uart_role_t bad = R_RESET;

    TEST_ASSERT_EQUAL(RADIO_MUX_UART_PINS_UNAVAILABLE, radio_mux_uart_pins_check(&k_unmapped, &p, NULL, true, &bad));
    TEST_ASSERT_EQUAL(R_TX, bad);
    bad = R_RESET;
    TEST_ASSERT_EQUAL(RADIO_MUX_UART_PINS_UNAVAILABLE, radio_mux_uart_pins_check(NULL, &p, NULL, true, &bad));
    TEST_ASSERT_EQUAL(R_TX, bad);
}

TEST_CASE("A GPIO the other wired radio uses: returns TAKEN with its role", "[radio_mux]")
{
    radio_mux_uart_pins_t p = pins(20, 21, -1, -1, 26);
    radio_mux_uart_pins_t other = pins(23, 21, -1, -1, -1);
    radio_mux_uart_role_t bad;

    TEST_ASSERT_EQUAL(RADIO_MUX_UART_PINS_TAKEN, radio_mux_uart_pins_check(&k_hdr, &p, &other, true, &bad));
    TEST_ASSERT_EQUAL(R_RX, bad);
}

TEST_CASE("No other wired radio (NULL): applies the header rules only", "[radio_mux]")
{
    radio_mux_uart_pins_t p = pins(20, 21, -1, -1, -1);
    radio_mux_uart_pins_t none = pins(-1, -1, -1, -1, -1);

    TEST_ASSERT_EQUAL(RADIO_MUX_UART_PINS_OK, radio_mux_uart_pins_check(&k_hdr, &p, NULL, true, NULL));
    TEST_ASSERT_EQUAL(RADIO_MUX_UART_PINS_OK, radio_mux_uart_pins_check(&k_hdr, &p, &none, true, NULL));
}

/* ---- radio_mux_uart_pins_check: the maintenance jumper setting (spec 5.12) ---- */

TEST_CASE("A jumper pin, jumper_on false, everything else usable: returns OK", "[radio_mux]")
{
    radio_mux_uart_pins_t rx = pins(20, 33, -1, -1, -1);
    radio_mux_uart_pins_t reset = pins(20, 21, 23, 24, 33);

    TEST_ASSERT_EQUAL(RADIO_MUX_UART_PINS_OK, radio_mux_uart_pins_check(&k_hdr, &rx, NULL, false, NULL));
    TEST_ASSERT_EQUAL(RADIO_MUX_UART_PINS_OK, radio_mux_uart_pins_check(&k_hdr, &reset, NULL, false, NULL));
}

TEST_CASE("A jumper pin, jumper_on true: returns UNAVAILABLE with its role", "[radio_mux]")
{
    radio_mux_uart_pins_t p = pins(20, 21, -1, -1, 33);
    radio_mux_uart_role_t bad = R_TX;

    TEST_ASSERT_EQUAL(RADIO_MUX_UART_PINS_UNAVAILABLE, radio_mux_uart_pins_check(&k_hdr, &p, NULL, true, &bad));
    TEST_ASSERT_EQUAL(R_RESET, bad);
}

TEST_CASE("jumper_on false, any other board use: returns UNAVAILABLE with its role", "[radio_mux]")
{
    for (int gpio = 30; gpio <= 37; gpio++) {
        radio_mux_uart_role_t bad = R_TX;
        radio_mux_uart_pins_t p = pins(20, gpio, -1, -1, -1);
        char msg[16];

        if (gpio == 33) { // the fixture's jumper pin
            continue;
        }
        snprintf(msg, sizeof(msg), "GPIO %d", gpio);
        TEST_ASSERT_EQUAL_MESSAGE(RADIO_MUX_UART_PINS_UNAVAILABLE,
                                  radio_mux_uart_pins_check(&k_hdr, &p, NULL, false, &bad), msg);
        TEST_ASSERT_EQUAL_MESSAGE(R_RX, bad, msg);
    }
}

TEST_CASE("jumper_on false, a jumper pin the other wired radio uses: returns TAKEN with its role", "[radio_mux]")
{
    radio_mux_uart_pins_t p = pins(20, 33, -1, -1, -1);
    radio_mux_uart_pins_t other = pins(23, 24, -1, -1, 33);
    radio_mux_uart_role_t bad = R_TX;

    TEST_ASSERT_EQUAL(RADIO_MUX_UART_PINS_TAKEN, radio_mux_uart_pins_check(&k_hdr, &p, &other, false, &bad));
    TEST_ASSERT_EQUAL(R_RX, bad);
}

/* ---- radio_mux_uart_jumper_on ---- */

TEST_CASE("New pins (add, rewire): the jumper counts when on now or after the restart", "[radio_mux]")
{
    TEST_ASSERT_TRUE(radio_mux_uart_jumper_on(true, true, true));
    TEST_ASSERT_TRUE(radio_mux_uart_jumper_on(true, false, true));
    TEST_ASSERT_TRUE(radio_mux_uart_jumper_on(false, true, true));
    TEST_ASSERT_FALSE(radio_mux_uart_jumper_on(false, false, true));
}

TEST_CASE("Stored pins (boot, reopen, reset, a mode change): only the running state counts", "[radio_mux]")
{
    TEST_ASSERT_TRUE(radio_mux_uart_jumper_on(true, true, false));
    TEST_ASSERT_TRUE(radio_mux_uart_jumper_on(true, false, false));
    TEST_ASSERT_FALSE(radio_mux_uart_jumper_on(false, true, false)); // turned on before the restart: keeps running
    TEST_ASSERT_FALSE(radio_mux_uart_jumper_on(false, false, false));
}

/* ---- radio_mux_uart_jumper_hit ---- */

// The real boards' jumper pins (4, 5, 22) with two usable ones.
static const board_header_pin_t k_jumper_pins[] = {
    {4, "IO4", BOARD_HEADER_JUMPER},    {5, "IO5", BOARD_HEADER_JUMPER},    {20, "IO20", BOARD_HEADER_USABLE},
    {21, "IO21", BOARD_HEADER_USABLE},  {22, "IO22", BOARD_HEADER_JUMPER},  {34, "IO34", BOARD_HEADER_STRAP},
};
static const board_header_t k_jumper_hdr = {
    .board_id = "fixture-jumper", .mapped = true, .source = "test", .pins = k_jumper_pins,
    .n = sizeof(k_jumper_pins) / sizeof(k_jumper_pins[0]),
};

TEST_CASE("Pins using a jumper pin: returns the first such role", "[radio_mux]")
{
    radio_mux_uart_pins_t both = pins(5, 4, -1, -1, -1);
    radio_mux_uart_pins_t rx = pins(20, 4, -1, -1, 22);
    radio_mux_uart_pins_t reset = pins(20, 21, -1, -1, 22);

    TEST_ASSERT_EQUAL_INT(R_TX, radio_mux_uart_jumper_hit(&k_jumper_hdr, &both));
    TEST_ASSERT_EQUAL_INT(R_RX, radio_mux_uart_jumper_hit(&k_jumper_hdr, &rx));
    TEST_ASSERT_EQUAL_INT(R_RESET, radio_mux_uart_jumper_hit(&k_jumper_hdr, &reset));
}

TEST_CASE("Pins clear of them, NULL or unmapped header: returns -1", "[radio_mux]")
{
    const board_header_t unmapped = {
        .board_id = "fixture-jumper-unmapped", .mapped = false, .source = "test", .pins = k_jumper_pins,
        .n = sizeof(k_jumper_pins) / sizeof(k_jumper_pins[0]),
    };
    radio_mux_uart_pins_t clear = pins(20, 21, -1, -1, -1);
    radio_mux_uart_pins_t other_uses = pins(20, 34, -1, -1, 40); // a boot strap and a GPIO off the header
    radio_mux_uart_pins_t on_jumper = pins(20, 4, -1, -1, -1);

    TEST_ASSERT_EQUAL_INT(-1, radio_mux_uart_jumper_hit(&k_jumper_hdr, &clear));
    TEST_ASSERT_EQUAL_INT(-1, radio_mux_uart_jumper_hit(&k_jumper_hdr, &other_uses));
    TEST_ASSERT_EQUAL_INT(-1, radio_mux_uart_jumper_hit(NULL, &on_jumper));
    TEST_ASSERT_EQUAL_INT(-1, radio_mux_uart_jumper_hit(&unmapped, &on_jumper));
    TEST_ASSERT_EQUAL_INT(-1, radio_mux_uart_jumper_hit(&k_jumper_hdr, NULL));
}

/* ---- radio_mux_uart_lock_verdict (a locked wired radio in radio_mux_set) ---- */

TEST_CASE("Locked, a mode other than off without a rewire: PIN_UNAVAILABLE, stays locked", "[radio_mux]")
{
    static const radio_mux_mode_t modes[] = {RADIO_MUX_MODE_OTBR, RADIO_MUX_MODE_ZIGGURAT, RADIO_MUX_MODE_RCP_PROXY};

    for (size_t i = 0; i < sizeof(modes) / sizeof(modes[0]); i++) {
        bool unlock = true;

        TEST_ASSERT_EQUAL(RADIO_MUX_REFUSE_PIN_UNAVAILABLE,
                          radio_mux_uart_lock_verdict(true, false, true, modes[i], &unlock));
        TEST_ASSERT_FALSE(unlock);
    }
    // No unlock asked for (NULL).
    TEST_ASSERT_EQUAL(RADIO_MUX_REFUSE_PIN_UNAVAILABLE,
                      radio_mux_uart_lock_verdict(true, false, true, RADIO_MUX_MODE_OTBR, NULL));
}

TEST_CASE("Locked, mode off or no mode (a label): APPLY, stays locked", "[radio_mux]")
{
    bool unlock = true;

    TEST_ASSERT_EQUAL(RADIO_MUX_APPLY, radio_mux_uart_lock_verdict(true, false, true, RADIO_MUX_MODE_OFF, &unlock));
    TEST_ASSERT_FALSE(unlock);
    unlock = true;
    TEST_ASSERT_EQUAL(RADIO_MUX_APPLY, radio_mux_uart_lock_verdict(true, false, false, RADIO_MUX_MODE_OTBR, &unlock));
    TEST_ASSERT_FALSE(unlock);
}

TEST_CASE("Locked, a rewire onto accepted pins, with or without a mode: APPLY, unlocks", "[radio_mux]")
{
    bool unlock = false;

    TEST_ASSERT_EQUAL(RADIO_MUX_APPLY,
                      radio_mux_uart_lock_verdict(true, true, true, RADIO_MUX_MODE_RCP_PROXY, &unlock));
    TEST_ASSERT_TRUE(unlock);
    unlock = false;
    TEST_ASSERT_EQUAL(RADIO_MUX_APPLY, radio_mux_uart_lock_verdict(true, true, false, RADIO_MUX_MODE_OFF, &unlock));
    TEST_ASSERT_TRUE(unlock);
}

TEST_CASE("Not locked: APPLY, nothing to unlock", "[radio_mux]")
{
    bool unlock = true;

    TEST_ASSERT_EQUAL(RADIO_MUX_APPLY, radio_mux_uart_lock_verdict(false, false, true, RADIO_MUX_MODE_OTBR, &unlock));
    TEST_ASSERT_FALSE(unlock);
    unlock = true;
    TEST_ASSERT_EQUAL(RADIO_MUX_APPLY,
                      radio_mux_uart_lock_verdict(false, true, true, RADIO_MUX_MODE_RCP_PROXY, &unlock));
    TEST_ASSERT_FALSE(unlock);
}

/* ---- radio_mux_uart_pins_reason ---- */

static void reason(radio_mux_uart_pins_check_t c, radio_mux_uart_role_t role, const radio_mux_uart_pins_t *p,
                   const board_header_t *hdr, const char *other_id, char out[RADIO_MUX_REASON_MAX])
{
    memset(out, 'x', RADIO_MUX_REASON_MAX);
    radio_mux_uart_pins_reason(c, role, p, hdr, other_id, out, RADIO_MUX_REASON_MAX);
    TEST_ASSERT_LESS_THAN_UINT32(RADIO_MUX_REASON_MAX, strlen(out));
}

TEST_CASE("TAKEN: writes the role, the GPIO and the other radio's id", "[radio_mux]")
{
    char out[RADIO_MUX_REASON_MAX];
    radio_mux_uart_pins_t p = pins(23, 20, -1, -1, -1);

    reason(RADIO_MUX_UART_PINS_TAKEN, R_RX, &p, &k_hdr, "uart-2", out);
    TEST_ASSERT_EQUAL_STRING("pins.rx: GPIO 20 is used by uart-2", out);
}

TEST_CASE("Unmapped UNAVAILABLE: writes the header is not mapped yet", "[radio_mux]")
{
    char out[RADIO_MUX_REASON_MAX];
    radio_mux_uart_pins_t p = pins(20, 21, -1, -1, -1);

    reason(RADIO_MUX_UART_PINS_UNAVAILABLE, R_TX, &p, &k_unmapped, NULL, out);
    TEST_ASSERT_EQUAL_STRING("this board's header is not mapped yet", out);
    reason(RADIO_MUX_UART_PINS_UNAVAILABLE, R_TX, &p, NULL, NULL, out);
    TEST_ASSERT_EQUAL_STRING("this board's header is not mapped yet", out);
}

TEST_CASE("UNAVAILABLE off the header: writes the role, the GPIO and that it is not on the header", "[radio_mux]")
{
    char out[RADIO_MUX_REASON_MAX];
    radio_mux_uart_pins_t p = pins(20, 21, -1, -1, 40);

    reason(RADIO_MUX_UART_PINS_UNAVAILABLE, R_RESET, &p, &k_hdr, NULL, out);
    TEST_ASSERT_NOT_NULL(strstr(out, "pins.reset"));
    TEST_ASSERT_NOT_NULL(strstr(out, "GPIO 40"));
    TEST_ASSERT_NOT_NULL(strstr(out, "is not on this board's header"));
}

TEST_CASE("UNAVAILABLE for a board use: writes the role, the GPIO and the use's reason", "[radio_mux]")
{
    char out[RADIO_MUX_REASON_MAX];
    radio_mux_uart_pins_t p = pins(20, 34, -1, -1, -1);

    reason(RADIO_MUX_UART_PINS_UNAVAILABLE, R_RX, &p, &k_hdr, NULL, out);
    TEST_ASSERT_NOT_NULL(strstr(out, "pins.rx"));
    TEST_ASSERT_NOT_NULL(strstr(out, "GPIO 34"));
    TEST_ASSERT_NOT_NULL(strstr(out, board_header_use_reason(BOARD_HEADER_STRAP)));
}

TEST_CASE("UNAVAILABLE on a jumper pin: writes that the maintenance jumper uses it, on in settings", "[radio_mux]")
{
    char out[RADIO_MUX_REASON_MAX];
    radio_mux_uart_pins_t p = pins(20, 21, -1, -1, 33);
    radio_mux_uart_pins_t rx = pins(20, 33, -1, -1, -1);

    // The longest role name and a two-digit GPIO: the whole text fits RADIO_MUX_REASON_MAX (reason() checks it).
    reason(RADIO_MUX_UART_PINS_UNAVAILABLE, R_RESET, &p, &k_hdr, NULL, out);
    TEST_ASSERT_EQUAL_STRING("pins.reset: GPIO 33 is used by the maintenance jumper (on in settings)", out);
    reason(RADIO_MUX_UART_PINS_UNAVAILABLE, R_RX, &rx, &k_hdr, NULL, out);
    TEST_ASSERT_EQUAL_STRING("pins.rx: GPIO 33 is used by the maintenance jumper (on in settings)", out);
}

TEST_CASE("TWICE: writes the role, the GPIO and that it is given twice", "[radio_mux]")
{
    char out[RADIO_MUX_REASON_MAX];
    radio_mux_uart_pins_t p = pins(20, 20, -1, -1, -1);

    reason(RADIO_MUX_UART_PINS_TWICE, R_RX, &p, &k_hdr, NULL, out);
    TEST_ASSERT_EQUAL_STRING("pins.rx: GPIO 20 is given twice", out);
}

TEST_CASE("MISSING: writes that tx and rx are required", "[radio_mux]")
{
    char out[RADIO_MUX_REASON_MAX];
    radio_mux_uart_pins_t p = pins(-1, 21, -1, -1, -1);

    reason(RADIO_MUX_UART_PINS_MISSING, R_TX, &p, &k_hdr, NULL, out);
    TEST_ASSERT_EQUAL_STRING("pins.tx and pins.rx are required", out);
}

TEST_CASE("HALF_FLOW: writes that rts and cts go together", "[radio_mux]")
{
    char out[RADIO_MUX_REASON_MAX];
    radio_mux_uart_pins_t p = pins(20, 21, 23, -1, -1);

    reason(RADIO_MUX_UART_PINS_HALF_FLOW, R_RTS, &p, &k_hdr, NULL, out);
    TEST_ASSERT_EQUAL_STRING("pins.rts and pins.cts go together", out);
}

TEST_CASE("Role names: tx, rx, rts, cts, reset", "[radio_mux]")
{
    TEST_ASSERT_EQUAL_STRING("tx", radio_mux_uart_role_name(R_TX));
    TEST_ASSERT_EQUAL_STRING("rx", radio_mux_uart_role_name(R_RX));
    TEST_ASSERT_EQUAL_STRING("rts", radio_mux_uart_role_name(R_RTS));
    TEST_ASSERT_EQUAL_STRING("cts", radio_mux_uart_role_name(R_CTS));
    TEST_ASSERT_EQUAL_STRING("reset", radio_mux_uart_role_name(R_RESET));
}

TEST_CASE("Detection found nothing on a wired radio: the reason names the crossing and the baud", "[radio_mux]")
{
    TEST_ASSERT_LESS_THAN_UINT32(RADIO_MUX_REASON_MAX, strlen(RADIO_MUX_UART_NO_ANSWER_REASON));
    TEST_ASSERT_NOT_NULL(strstr(RADIO_MUX_UART_NO_ANSWER_REASON, "TX"));
    TEST_ASSERT_NOT_NULL(strstr(RADIO_MUX_UART_NO_ANSWER_REASON, "RX"));
    TEST_ASSERT_NOT_NULL(strstr(RADIO_MUX_UART_NO_ANSWER_REASON, "baud"));
}

/* ---- radio_mux_detect_failed_reason ---- */

TEST_CASE("Detection found nothing on a wired radio that does not run: the no-answer reason", "[radio_mux]")
{
    static const radio_mux_state_t states[] = {RADIO_MUX_STATE_IDLE, RADIO_MUX_STATE_FAULT, RADIO_MUX_STATE_BUSY};

    for (size_t i = 0; i < sizeof(states) / sizeof(states[0]); i++) {
        TEST_ASSERT_EQUAL_STRING(RADIO_MUX_UART_NO_ANSWER_REASON,
                                 radio_mux_detect_failed_reason(RADIO_MUX_KIND_UART, true, states[i]));
    }
}

TEST_CASE("Detection found nothing on a wired radio that runs (rcp-proxy needs no firmware): no reason",
          "[radio_mux]")
{
    TEST_ASSERT_NULL(radio_mux_detect_failed_reason(RADIO_MUX_KIND_UART, true, RADIO_MUX_STATE_RUNNING));
}

TEST_CASE("Detection found nothing on a dongle with an earlier record: the record-kept reason, running or not",
          "[radio_mux]")
{
    TEST_ASSERT_EQUAL_STRING(RADIO_MUX_DETECT_FAILED_REASON,
                             radio_mux_detect_failed_reason(RADIO_MUX_KIND_USB, true, RADIO_MUX_STATE_IDLE));
    TEST_ASSERT_EQUAL_STRING(RADIO_MUX_DETECT_FAILED_REASON,
                             radio_mux_detect_failed_reason(RADIO_MUX_KIND_USB, true, RADIO_MUX_STATE_RUNNING));
}

TEST_CASE("Detection running (starting), or the last one did not fail: no reason, any kind", "[radio_mux]")
{
    static const radio_mux_kind_t kinds[] = {RADIO_MUX_KIND_UART, RADIO_MUX_KIND_USB};

    for (size_t i = 0; i < sizeof(kinds) / sizeof(kinds[0]); i++) {
        TEST_ASSERT_NULL(radio_mux_detect_failed_reason(kinds[i], true, RADIO_MUX_STATE_STARTING));
        TEST_ASSERT_NULL(radio_mux_detect_failed_reason(kinds[i], false, RADIO_MUX_STATE_IDLE));
        TEST_ASSERT_NULL(radio_mux_detect_failed_reason(kinds[i], false, RADIO_MUX_STATE_RUNNING));
    }
}

/* ---- radio_mux_uart_flow_ok ---- */

TEST_CASE("Flow on with RTS and CTS wired, or flow off: true", "[radio_mux]")
{
    radio_mux_uart_pins_t wired = pins(20, 21, 23, 24, -1);
    radio_mux_uart_pins_t bare = pins(20, 21, -1, -1, -1);

    TEST_ASSERT_TRUE(radio_mux_uart_flow_ok(true, &wired));
    TEST_ASSERT_TRUE(radio_mux_uart_flow_ok(false, &wired));
    TEST_ASSERT_TRUE(radio_mux_uart_flow_ok(false, &bare));
}

TEST_CASE("Flow on without RTS/CTS: false", "[radio_mux]")
{
    radio_mux_uart_pins_t bare = pins(20, 21, -1, -1, -1);
    radio_mux_uart_pins_t rts_only = pins(20, 21, 23, -1, -1);

    TEST_ASSERT_FALSE(radio_mux_uart_flow_ok(true, &bare));
    TEST_ASSERT_FALSE(radio_mux_uart_flow_ok(true, &rts_only));
}

/* ---- radio_mux_nvs_index_of ---- */

TEST_CASE("Kind UART: the wired index key, never chans", "[radio_mux]")
{
    TEST_ASSERT_EQUAL_STRING(RADIO_MUX_NVS_INDEX_WIRED, radio_mux_nvs_index_of(RADIO_MUX_KIND_UART));
    TEST_ASSERT_NOT_EQUAL(0, strcmp(RADIO_MUX_NVS_INDEX_CHANS, radio_mux_nvs_index_of(RADIO_MUX_KIND_UART)));
}

TEST_CASE("Kind BUILTIN or USB: chans", "[radio_mux]")
{
    TEST_ASSERT_EQUAL_STRING("chans", radio_mux_nvs_index_of(RADIO_MUX_KIND_BUILTIN));
    TEST_ASSERT_EQUAL_STRING("chans", radio_mux_nvs_index_of(RADIO_MUX_KIND_USB));
}

/* ---- radio_mux_uart_pins_verdict ---- */

TEST_CASE("Pins check OK: APPLY", "[radio_mux]")
{
    TEST_ASSERT_EQUAL(RADIO_MUX_APPLY, radio_mux_uart_pins_verdict(RADIO_MUX_UART_PINS_OK));
}

TEST_CASE("Pin not usable on this board: PIN_UNAVAILABLE", "[radio_mux]")
{
    TEST_ASSERT_EQUAL(RADIO_MUX_REFUSE_PIN_UNAVAILABLE, radio_mux_uart_pins_verdict(RADIO_MUX_UART_PINS_UNAVAILABLE));
}

TEST_CASE("Pin used by the other wired radio: PIN_TAKEN", "[radio_mux]")
{
    TEST_ASSERT_EQUAL(RADIO_MUX_REFUSE_PIN_TAKEN, radio_mux_uart_pins_verdict(RADIO_MUX_UART_PINS_TAKEN));
}

TEST_CASE("Malformed definition (missing, half flow, twice): BAD_VALUE", "[radio_mux]")
{
    TEST_ASSERT_EQUAL(RADIO_MUX_REFUSE_BAD_VALUE, radio_mux_uart_pins_verdict(RADIO_MUX_UART_PINS_MISSING));
    TEST_ASSERT_EQUAL(RADIO_MUX_REFUSE_BAD_VALUE, radio_mux_uart_pins_verdict(RADIO_MUX_UART_PINS_HALF_FLOW));
    TEST_ASSERT_EQUAL(RADIO_MUX_REFUSE_BAD_VALUE, radio_mux_uart_pins_verdict(RADIO_MUX_UART_PINS_TWICE));
}

TEST_CASE("The dead wired radio's reason: fits a reason and hints at the wiring", "[radio_mux]")
{
    TEST_ASSERT_LESS_THAN_UINT32(RADIO_MUX_REASON_MAX, strlen(RADIO_MUX_UART_DEAD_REASON));
    TEST_ASSERT_NOT_NULL(strstr(RADIO_MUX_UART_DEAD_REASON, RADIO_MUX_USB_DEAD_REASON));
    TEST_ASSERT_NOT_NULL(strstr(RADIO_MUX_UART_DEAD_REASON, "TX"));
}

/* ---- the orchestrator: a wired radio is never a USB channel (spec 5.3) ---- */

#define N_WIRED 4
#define OPEN_MAX_1 1 // RADIO_MUX_USB_OPEN_MAX today

static radio_mux_chan_view_t view(const char *id, radio_mux_mode_t mode, bool open, bool wired)
{
    return (radio_mux_chan_view_t) {
        .id = id, .mode = mode, .present = true, .supported = true, .open = open, .fw = RADIO_MUX_FW_SPINEL,
        .wired = wired,
    };
}

// [0] the built-in (otbr), [1] uart-1 (off, open), [2] the open dongle (rcp-proxy), [3] a standby dongle (off).
static void wired_and_usb(radio_mux_chan_view_t c[N_WIRED])
{
    c[0] = view(RADIO_MUX_BUILTIN_ID, RADIO_MUX_MODE_OTBR, true, false);
    c[1] = view("uart-1", RADIO_MUX_MODE_OFF, true, true);
    c[2] = view("usb-303a-1001", RADIO_MUX_MODE_RCP_PROXY, true, false);
    c[3] = view("usb-10c4-ea60", RADIO_MUX_MODE_OFF, false, false);
}

TEST_CASE("Standby USB target: the switch takes the open dongle's slot, never a wired radio's", "[radio_mux]")
{
    const radio_mux_rules_t none = {.n = 0};
    radio_mux_chan_view_t c[N_WIRED];
    size_t from = N_WIRED;

    wired_and_usb(c);
    TEST_ASSERT_EQUAL(RADIO_MUX_APPLY_SWITCH,
                      radio_mux_orch_check_bind(&none, c, N_WIRED, 3, RADIO_MUX_MODE_RCP_PROXY, false, &from));
    TEST_ASSERT_EQUAL(2, from);
}

TEST_CASE("Wired radio not open: no standby switch; the mode applies on it alone", "[radio_mux]")
{
    const radio_mux_rules_t none = {.n = 0};
    radio_mux_chan_view_t c[N_WIRED];
    radio_mux_mode_t out[N_WIRED];
    size_t from = 0;

    wired_and_usb(c);
    c[1].open = false; // its UART failed to open, or its pins are refused
    TEST_ASSERT_EQUAL(RADIO_MUX_APPLY,
                      radio_mux_orch_check_bind(&none, c, N_WIRED, 1, RADIO_MUX_MODE_RCP_PROXY, false, &from));
    TEST_ASSERT_EQUAL(N_WIRED, from);
    radio_mux_orch_modes_after(c, N_WIRED, 1, RADIO_MUX_MODE_RCP_PROXY, from, OPEN_MAX_1, out);
    TEST_ASSERT_EQUAL(RADIO_MUX_MODE_RCP_PROXY, out[1]);
    TEST_ASSERT_EQUAL(RADIO_MUX_MODE_RCP_PROXY, out[2]); // the open dongle keeps its mode
}

TEST_CASE("Wired radio given a mode: other USB channels keep theirs (no one-USB-mode rule)", "[radio_mux]")
{
    radio_mux_chan_view_t c[N_WIRED];
    radio_mux_mode_t out[N_WIRED];

    wired_and_usb(c);
    radio_mux_orch_modes_after(c, N_WIRED, 1, RADIO_MUX_MODE_RCP_PROXY, N_WIRED, OPEN_MAX_1, out);
    TEST_ASSERT_EQUAL(RADIO_MUX_MODE_OTBR, out[0]);
    TEST_ASSERT_EQUAL(RADIO_MUX_MODE_RCP_PROXY, out[1]);
    TEST_ASSERT_EQUAL(RADIO_MUX_MODE_RCP_PROXY, out[2]);
    TEST_ASSERT_EQUAL(RADIO_MUX_MODE_OFF, out[3]);
}

TEST_CASE("USB channel given a mode: a wired radio's mode is kept and not counted", "[radio_mux]")
{
    radio_mux_chan_view_t c[N_WIRED];
    radio_mux_mode_t out[N_WIRED];

    wired_and_usb(c);
    c[1].mode = RADIO_MUX_MODE_RCP_PROXY; // uart-1 in a mode, below the dongle in slot order
    c[2].mode = RADIO_MUX_MODE_OFF;
    radio_mux_orch_modes_after(c, N_WIRED, 2, RADIO_MUX_MODE_RCP_PROXY, N_WIRED, OPEN_MAX_1, out);
    TEST_ASSERT_EQUAL(RADIO_MUX_MODE_RCP_PROXY, out[1]);
    TEST_ASSERT_EQUAL(RADIO_MUX_MODE_RCP_PROXY, out[2]);
}

TEST_CASE("USB channel given a mode: another USB channel in a mode is still turned off", "[radio_mux]")
{
    radio_mux_chan_view_t c[N_WIRED];
    radio_mux_mode_t out[N_WIRED];

    wired_and_usb(c);
    c[1].mode = RADIO_MUX_MODE_RCP_PROXY;
    c[3].open = true; // a second open dongle (two open slots), stored off
    radio_mux_orch_modes_after(c, N_WIRED, 3, RADIO_MUX_MODE_RCP_PROXY, N_WIRED, OPEN_MAX_1, out);
    TEST_ASSERT_EQUAL(RADIO_MUX_MODE_RCP_PROXY, out[1]); // the wired radio keeps its mode
    TEST_ASSERT_EQUAL(RADIO_MUX_MODE_OFF, out[2]);       // the rule still holds between the dongles
    TEST_ASSERT_EQUAL(RADIO_MUX_MODE_RCP_PROXY, out[3]);
}

/* ---- radio_mux_uart_is_rewire ---- */

TEST_CASE("Identical pins: no rewire", "[radio_mux]")
{
    const radio_mux_uart_pins_t stored = pins(20, 21, 23, 24, 26);
    const radio_mux_uart_pins_t same = pins(20, 21, 23, 24, 26);
    const radio_mux_uart_pins_t bare = pins(20, 21, -1, -1, -1);

    TEST_ASSERT_FALSE(radio_mux_uart_is_rewire(&stored, true, &same));
    TEST_ASSERT_FALSE(radio_mux_uart_is_rewire(&bare, true, &bare));
}

TEST_CASE("One role differs: rewire", "[radio_mux]")
{
    const radio_mux_uart_pins_t stored = pins(20, 21, 23, 24, 26);
    const radio_mux_uart_pins_t moved[] = {
        pins(27, 21, 23, 24, 26), pins(20, 27, 23, 24, 26), pins(20, 21, 27, 24, 26), pins(20, 21, 23, 27, 26),
        pins(20, 21, 23, 24, 27), pins(21, 20, 23, 24, 26), // TX and RX swapped
    };

    for (size_t i = 0; i < sizeof(moved) / sizeof(moved[0]); i++) {
        TEST_ASSERT_TRUE(radio_mux_uart_is_rewire(&stored, true, &moved[i]));
    }
}

TEST_CASE("-1 vs a pin: rewire", "[radio_mux]")
{
    const radio_mux_uart_pins_t no_reset = pins(20, 21, -1, -1, -1);
    const radio_mux_uart_pins_t with_reset = pins(20, 21, -1, -1, 26);

    TEST_ASSERT_TRUE(radio_mux_uart_is_rewire(&no_reset, true, &with_reset));
    TEST_ASSERT_TRUE(radio_mux_uart_is_rewire(&with_reset, true, &no_reset));
}

TEST_CASE("Any negative pin: counts as not wired, no rewire against -1", "[radio_mux]")
{
    const radio_mux_uart_pins_t stored = pins(20, 21, -1, -1, -1);
    const radio_mux_uart_pins_t odd = pins(20, 21, -5, -128, -2);

    TEST_ASSERT_FALSE(radio_mux_uart_is_rewire(&stored, true, &odd));
}

TEST_CASE("No pins given: no rewire", "[radio_mux]")
{
    const radio_mux_uart_pins_t stored = pins(20, 21, -1, -1, -1);
    const radio_mux_uart_pins_t other = pins(23, 24, -1, -1, -1);

    TEST_ASSERT_FALSE(radio_mux_uart_is_rewire(&stored, false, &other));
}
