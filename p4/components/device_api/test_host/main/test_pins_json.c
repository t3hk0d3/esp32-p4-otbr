#include <stdio.h>
#include <string.h>
#include "unity.h"
#include "unity_test_runner.h"
#include "cJSON.h"
#include "board_header.h"
#include "board_header_priv.h"
#include "pins_json.h"

static char body[DEVICE_API_PINS_BODY_MAX];

static radio_mux_snapshot_t s_snap;

static void wired(size_t slot, const char *id, int8_t index, const int8_t pins[RADIO_MUX_UART_ROLES])
{
    radio_mux_chan_info_t *c = &s_snap.chans[slot];

    memset(c, 0, sizeof(*c));
    c->kind = RADIO_MUX_KIND_UART;
    strcpy(c->id, id);
    c->uart.index = index;
    memcpy(c->uart.pins.pin, pins, RADIO_MUX_UART_ROLES);
    if (s_snap.n < slot + 1) {
        s_snap.n = slot + 1;
    }
}

static const cJSON *pin_entry(const cJSON *root, int gpio)
{
    const cJSON *p;

    cJSON_ArrayForEach(p, cJSON_GetObjectItem(root, "pins")) {
        if (cJSON_GetObjectItem(p, "gpio")->valueint == gpio) {
            return p;
        }
    }
    return NULL;
}

static const board_header_t *mapped_board(void)
{
    for (size_t i = 0; i < board_header_table_count; i++) {
        if (board_header_tables[i].mapped) {
            return &board_header_tables[i];
        }
    }
    TEST_FAIL_MESSAGE("no mapped board in the tables");
    return NULL;
}

TEST_CASE("Mapped board: \"board\", \"mapped\": true and every header GPIO with its fields", "[device_api]")
{
    const board_header_t *h = mapped_board();

    memset(&s_snap, 0, sizeof(s_snap));
    TEST_ASSERT_GREATER_THAN(0, device_api_pins_json(body, sizeof(body), h, &s_snap, true));
    cJSON *root = cJSON_Parse(body);

    TEST_ASSERT_NOT_NULL(root);
    TEST_ASSERT_EQUAL_STRING(h->board_id, cJSON_GetObjectItem(root, "board")->valuestring);
    TEST_ASSERT_TRUE(cJSON_IsTrue(cJSON_GetObjectItem(root, "mapped")));
    TEST_ASSERT_EQUAL((int)h->n, cJSON_GetArraySize(cJSON_GetObjectItem(root, "pins")));
    for (size_t i = 0; i < h->n; i++) {
        const cJSON *p = pin_entry(root, h->pins[i].gpio);

        TEST_ASSERT_NOT_NULL(p);
        TEST_ASSERT_EQUAL_STRING(h->pins[i].label, cJSON_GetObjectItem(p, "header")->valuestring);
        TEST_ASSERT_EQUAL(h->pins[i].use == BOARD_HEADER_USABLE, cJSON_IsTrue(cJSON_GetObjectItem(p, "usable")));
        TEST_ASSERT_EQUAL(5, cJSON_GetArraySize(p));
        TEST_ASSERT_TRUE(cJSON_IsNull(cJSON_GetObjectItem(p, "used_by")));
    }
    cJSON_Delete(root);
}

TEST_CASE("A usable pin: \"usable\": true and \"reason\" null; any other: the use's reason text", "[device_api]")
{
    const board_header_t *h = mapped_board();
    bool saw_usable = false;
    bool saw_blocked = false;

    memset(&s_snap, 0, sizeof(s_snap));
    TEST_ASSERT_GREATER_THAN(0, device_api_pins_json(body, sizeof(body), h, &s_snap, true));
    cJSON *root = cJSON_Parse(body);

    for (size_t i = 0; i < h->n; i++) {
        const cJSON *p = pin_entry(root, h->pins[i].gpio);
        const cJSON *reason = cJSON_GetObjectItem(p, "reason");

        if (h->pins[i].use == BOARD_HEADER_USABLE) {
            TEST_ASSERT_TRUE(cJSON_IsNull(reason));
            saw_usable = true;
        } else {
            TEST_ASSERT_EQUAL_STRING(board_header_use_reason(h->pins[i].use), reason->valuestring);
            TEST_ASSERT_FALSE(cJSON_IsTrue(cJSON_GetObjectItem(p, "usable")));
            saw_blocked = true;
        }
    }
    TEST_ASSERT_TRUE(saw_usable);
    TEST_ASSERT_TRUE(saw_blocked);
    cJSON_Delete(root);
}

TEST_CASE("A pin a wired radio uses (any role): \"used_by\" is its id; the others stay null", "[device_api]")
{
    const board_header_t *h = mapped_board();
    int usable[6];
    size_t n = 0;

    for (size_t i = 0; i < h->n && n < 6; i++) {
        if (h->pins[i].use == BOARD_HEADER_USABLE) {
            usable[n++] = h->pins[i].gpio;
        }
    }
    TEST_ASSERT_EQUAL(6, n);
    memset(&s_snap, 0, sizeof(s_snap));
    wired(1, "uart-1", 0, (int8_t[]) {
        (int8_t)usable[0], (int8_t)usable[1], -1, -1, (int8_t)usable[2]
    });
    wired(2, "uart-2", 1, (int8_t[]) {
        (int8_t)usable[3], (int8_t)usable[4], (int8_t)usable[5], -1, -1
    });
    TEST_ASSERT_GREATER_THAN(0, device_api_pins_json(body, sizeof(body), h, &s_snap, true));
    cJSON *root = cJSON_Parse(body);

    TEST_ASSERT_EQUAL_STRING("uart-1", cJSON_GetObjectItem(pin_entry(root, usable[0]), "used_by")->valuestring);
    TEST_ASSERT_EQUAL_STRING("uart-1", cJSON_GetObjectItem(pin_entry(root, usable[1]), "used_by")->valuestring);
    TEST_ASSERT_EQUAL_STRING("uart-1", cJSON_GetObjectItem(pin_entry(root, usable[2]), "used_by")->valuestring);
    TEST_ASSERT_EQUAL_STRING("uart-2", cJSON_GetObjectItem(pin_entry(root, usable[3]), "used_by")->valuestring);
    TEST_ASSERT_EQUAL_STRING("uart-2", cJSON_GetObjectItem(pin_entry(root, usable[4]), "used_by")->valuestring);
    TEST_ASSERT_EQUAL_STRING("uart-2", cJSON_GetObjectItem(pin_entry(root, usable[5]), "used_by")->valuestring);
    int used = 0;
    const cJSON *p;

    cJSON_ArrayForEach(p, cJSON_GetObjectItem(root, "pins")) {
        used += cJSON_IsString(cJSON_GetObjectItem(p, "used_by")) ? 1 : 0;
    }
    TEST_ASSERT_EQUAL(6, used);
    cJSON_Delete(root);
}

TEST_CASE("A USB or built-in channel with stray uart pins in the snapshot: never \"used_by\"", "[device_api]")
{
    const board_header_t *h = mapped_board();

    memset(&s_snap, 0, sizeof(s_snap));
    wired(0, "builtin-c6", -1, (int8_t[]) {
        h->pins[0].gpio, -1, -1, -1, -1
    });
    s_snap.chans[0].kind = RADIO_MUX_KIND_BUILTIN;
    TEST_ASSERT_GREATER_THAN(0, device_api_pins_json(body, sizeof(body), h, &s_snap, true));
    cJSON *root = cJSON_Parse(body);

    TEST_ASSERT_TRUE(cJSON_IsNull(cJSON_GetObjectItem(pin_entry(root, h->pins[0].gpio), "used_by")));
    cJSON_Delete(root);
}

TEST_CASE("Unmapped board: \"mapped\": false and no pins", "[device_api]")
{
    const board_header_t *h = NULL;

    for (size_t i = 0; i < board_header_table_count; i++) {
        if (!board_header_tables[i].mapped) {
            h = &board_header_tables[i];
        }
    }
    if (!h) { // every table is mapped now: an unmapped one of the test's own
        static const board_header_t unmapped = {.board_id = "Unmapped-Board", .mapped = false, .source = "none"};
        h = &unmapped;
    }
    memset(&s_snap, 0, sizeof(s_snap));
    TEST_ASSERT_GREATER_THAN(0, device_api_pins_json(body, sizeof(body), h, &s_snap, true));
    cJSON *root = cJSON_Parse(body);

    TEST_ASSERT_NOT_NULL(root);
    TEST_ASSERT_EQUAL_STRING(h->board_id, cJSON_GetObjectItem(root, "board")->valuestring);
    TEST_ASSERT_TRUE(cJSON_IsFalse(cJSON_GetObjectItem(root, "mapped")));
    TEST_ASSERT_EQUAL(0, cJSON_GetArraySize(cJSON_GetObjectItem(root, "pins")));
    cJSON_Delete(root);
}

TEST_CASE("Unknown board (no table): \"mapped\": false and no pins", "[device_api]")
{
    memset(&s_snap, 0, sizeof(s_snap));
    TEST_ASSERT_GREATER_THAN(0, device_api_pins_json(body, sizeof(body), NULL, &s_snap, true));
    cJSON *root = cJSON_Parse(body);

    TEST_ASSERT_NOT_NULL(root);
    TEST_ASSERT_TRUE(cJSON_IsFalse(cJSON_GetObjectItem(root, "mapped")));
    TEST_ASSERT_EQUAL(0, cJSON_GetArraySize(cJSON_GetObjectItem(root, "pins")));
    cJSON_Delete(root);
}

TEST_CASE("The largest table with every pin used: fits DEVICE_API_PINS_BODY_MAX with room to spare", "[device_api]")
{
    size_t largest = 0;

    for (size_t t = 0; t < board_header_table_count; t++) {
        const board_header_t *h = &board_header_tables[t];
        int8_t first[RADIO_MUX_UART_ROLES];
        int8_t second[RADIO_MUX_UART_ROLES];

        for (size_t r = 0; r < RADIO_MUX_UART_ROLES; r++) { // the ten pins two radios can hold
            first[r] = (int8_t)h->pins[r % h->n].gpio;
            second[r] = (int8_t)h->pins[(r + RADIO_MUX_UART_ROLES) % h->n].gpio;
        }
        memset(&s_snap, 0, sizeof(s_snap));
        wired(0, "uart-1", 0, first);
        wired(1, "uart-2", 1, second);
        const int len = device_api_pins_json(body, sizeof(body), h, &s_snap, true);

        TEST_ASSERT_GREATER_THAN(0, len);
        // The rest of the pins used as well and every reason at its longest ("maintenance jumper"): 20 bytes a pin
        // more than the body shows (a reason is 16 bytes longer than null, "uart-2" 4).
        const size_t worst = (size_t)len + h->n * 20;

        TEST_ASSERT_LESS_THAN(DEVICE_API_PINS_BODY_MAX, worst);
        if (worst > largest) {
            largest = worst;
        }
    }
    TEST_ASSERT_LESS_THAN(DEVICE_API_PINS_BODY_MAX / 2, largest);
}

TEST_CASE("A buffer too small: returns -1", "[device_api]")
{
    char tiny[32];

    memset(&s_snap, 0, sizeof(s_snap));
    TEST_ASSERT_EQUAL(-1, device_api_pins_json(tiny, sizeof(tiny), mapped_board(), &s_snap, true));
}

/* ---- jumper_reserved ---- */

static const int JUMPER_GPIOS[] = {4, 5, 22};

TEST_CASE("jumper_reserved true: GPIO 4, 5, 22 are not usable, reason \"maintenance jumper\"", "[device_api]")
{
    memset(&s_snap, 0, sizeof(s_snap));
    TEST_ASSERT_GREATER_THAN(0, device_api_pins_json(body, sizeof(body), mapped_board(), &s_snap, true));
    cJSON *root = cJSON_Parse(body);

    for (size_t i = 0; i < sizeof(JUMPER_GPIOS) / sizeof(JUMPER_GPIOS[0]); i++) {
        const cJSON *p = pin_entry(root, JUMPER_GPIOS[i]);

        TEST_ASSERT_NOT_NULL(p);
        TEST_ASSERT_FALSE(cJSON_IsTrue(cJSON_GetObjectItem(p, "usable")));
        TEST_ASSERT_EQUAL_STRING("maintenance jumper", cJSON_GetObjectItem(p, "reason")->valuestring);
    }
    cJSON_Delete(root);
}

TEST_CASE("jumper_reserved false: GPIO 4, 5, 22 are usable with a null reason; the other blocked pins stay", "[device_api]")
{
    const board_header_t *h = mapped_board();

    memset(&s_snap, 0, sizeof(s_snap));
    TEST_ASSERT_GREATER_THAN(0, device_api_pins_json(body, sizeof(body), h, &s_snap, false));
    cJSON *root = cJSON_Parse(body);

    for (size_t i = 0; i < sizeof(JUMPER_GPIOS) / sizeof(JUMPER_GPIOS[0]); i++) {
        const cJSON *p = pin_entry(root, JUMPER_GPIOS[i]);

        TEST_ASSERT_NOT_NULL(p);
        TEST_ASSERT_TRUE(cJSON_IsTrue(cJSON_GetObjectItem(p, "usable")));
        TEST_ASSERT_TRUE(cJSON_IsNull(cJSON_GetObjectItem(p, "reason")));
    }
    for (size_t i = 0; i < h->n; i++) {
        if (h->pins[i].use != BOARD_HEADER_USABLE && h->pins[i].use != BOARD_HEADER_JUMPER) {
            const cJSON *p = pin_entry(root, h->pins[i].gpio);

            TEST_ASSERT_FALSE(cJSON_IsTrue(cJSON_GetObjectItem(p, "usable")));
            TEST_ASSERT_TRUE(cJSON_IsString(cJSON_GetObjectItem(p, "reason")));
        }
    }
    cJSON_Delete(root);
}

/* ---- device_api_jumper_put_parse ---- */

TEST_CASE("Jumper PUT body {\"enabled\": true|false}: ok with the value", "[device_api]")
{
    bool enabled = false;

    TEST_ASSERT_EQUAL(ESP_OK, device_api_jumper_put_parse("{\"enabled\":true}", &enabled));
    TEST_ASSERT_TRUE(enabled);
    TEST_ASSERT_EQUAL(ESP_OK, device_api_jumper_put_parse("{\"enabled\": false}", &enabled));
    TEST_ASSERT_FALSE(enabled);
}

TEST_CASE("Jumper PUT body: enabled missing, not a boolean, other keys, not JSON: invalid", "[device_api]")
{
    static const char *const bad[] = {
        "{}", "{\"enabled\":1}", "{\"enabled\":\"true\"}", "{\"enabled\":null}", "{\"enabled\":true,\"x\":1}",
        "{\"x\":true}", "[true]", "true", "not json", "",
    };

    for (size_t i = 0; i < sizeof(bad) / sizeof(bad[0]); i++) {
        bool enabled = true;

        TEST_ASSERT_EQUAL_MESSAGE(ESP_ERR_INVALID_ARG, device_api_jumper_put_parse(bad[i], &enabled), bad[i]);
    }
}

/* ---- device_api_jumper_disables ---- */

TEST_CASE("Jumper disables: wired radios on a jumper pin, in channel order", "[device_api]")
{
    const board_header_t *h = mapped_board();
    char ids[RADIO_MUX_UART_MAX][RADIO_MUX_ID_MAX];

    memset(&s_snap, 0, sizeof(s_snap));
    wired(1, "uart-1", 0, (int8_t[]) {
        4, 40, -1, -1, -1
    });
    wired(2, "uart-2", 1, (int8_t[]) {
        41, 42, -1, -1, 22
    });
    TEST_ASSERT_EQUAL(2, device_api_jumper_disables(&s_snap, h, ids, RADIO_MUX_UART_MAX));
    TEST_ASSERT_EQUAL_STRING("uart-1", ids[0]);
    TEST_ASSERT_EQUAL_STRING("uart-2", ids[1]);
}

TEST_CASE("Jumper disables: none on a jumper pin, or a USB channel with stray pins: empty", "[device_api]")
{
    const board_header_t *h = mapped_board();
    char ids[RADIO_MUX_UART_MAX][RADIO_MUX_ID_MAX];

    memset(&s_snap, 0, sizeof(s_snap));
    wired(1, "uart-1", 0, (int8_t[]) {
        40, 41, -1, -1, -1
    });
    TEST_ASSERT_EQUAL(0, device_api_jumper_disables(&s_snap, h, ids, RADIO_MUX_UART_MAX));
    wired(2, "uart-2", 1, (int8_t[]) {
        4, 5, -1, -1, -1
    });
    s_snap.chans[2].kind = RADIO_MUX_KIND_USB;
    TEST_ASSERT_EQUAL(0, device_api_jumper_disables(&s_snap, h, ids, RADIO_MUX_UART_MAX));
}

TEST_CASE("Jumper disables: a radio already locked is not listed", "[device_api]")
{
    const board_header_t *h = mapped_board();
    char ids[RADIO_MUX_UART_MAX][RADIO_MUX_ID_MAX];

    memset(&s_snap, 0, sizeof(s_snap));
    wired(1, "uart-1", 0, (int8_t[]) {
        4, 40, -1, -1, -1
    });
    wired(2, "uart-2", 1, (int8_t[]) {
        41, 5, -1, -1, -1
    });
    s_snap.chans[1].uart.locked = true;
    TEST_ASSERT_EQUAL(1, device_api_jumper_disables(&s_snap, h, ids, RADIO_MUX_UART_MAX));
    TEST_ASSERT_EQUAL_STRING("uart-2", ids[0]);
}

TEST_CASE("Jumper disables: the capacity bounds the list", "[device_api]")
{
    const board_header_t *h = mapped_board();
    char ids[1][RADIO_MUX_ID_MAX];

    memset(&s_snap, 0, sizeof(s_snap));
    wired(1, "uart-1", 0, (int8_t[]) {
        4, 40, -1, -1, -1
    });
    wired(2, "uart-2", 1, (int8_t[]) {
        41, 5, -1, -1, -1
    });
    TEST_ASSERT_EQUAL(1, device_api_jumper_disables(&s_snap, h, ids, 1));
    TEST_ASSERT_EQUAL_STRING("uart-1", ids[0]);
}

/* ---- device_api_jumper_json ---- */

TEST_CASE("Jumper PUT reply: enabled, restart_required and the disabled radios", "[device_api]")
{
    char reply[DEVICE_API_JUMPER_REPLY_MAX];
    char ids[2][RADIO_MUX_ID_MAX] = {"uart-1", "uart-2"};

    TEST_ASSERT_GREATER_THAN(0, device_api_jumper_json(reply, sizeof(reply), true, true, ids, 2));
    TEST_ASSERT_EQUAL_STRING("{\"enabled\":true,\"restart_required\":true,\"disables\":[\"uart-1\",\"uart-2\"]}", reply);
    TEST_ASSERT_GREATER_THAN(0, device_api_jumper_json(reply, sizeof(reply), false, true, ids, 0));
    TEST_ASSERT_EQUAL_STRING("{\"enabled\":false,\"restart_required\":true,\"disables\":[]}", reply);
    TEST_ASSERT_GREATER_THAN(0, device_api_jumper_json(reply, sizeof(reply), true, false, ids, 0));
    TEST_ASSERT_EQUAL_STRING("{\"enabled\":true,\"restart_required\":false,\"disables\":[]}", reply);
}

TEST_CASE("Jumper PUT reply: a buffer too small gives -1", "[device_api]")
{
    char tiny[16];
    char ids[1][RADIO_MUX_ID_MAX] = {"uart-1"};

    TEST_ASSERT_EQUAL(-1, device_api_jumper_json(tiny, sizeof(tiny), true, true, ids, 1));
}

TEST_CASE("Jumper PUT reply: the largest reply fits DEVICE_API_JUMPER_REPLY_MAX", "[device_api]")
{
    char reply[DEVICE_API_JUMPER_REPLY_MAX];
    char ids[RADIO_MUX_UART_MAX][RADIO_MUX_ID_MAX];

    for (int i = 0; i < RADIO_MUX_UART_MAX; i++) {
        snprintf(ids[i], sizeof(ids[i]), "uart-%d", i + 1);
    }
    TEST_ASSERT_GREATER_THAN(0, device_api_jumper_json(reply, sizeof(reply), false, true, ids, RADIO_MUX_UART_MAX));
}
