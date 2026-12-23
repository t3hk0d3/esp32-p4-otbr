#include <string.h>
#include "unity.h"
#include "unity_test_runner.h"
#include "usb_json.h"

static usb_port_speed_t s_stored;
static int s_stores;
static esp_err_t s_store_result;

static esp_err_t fake_store(usb_port_speed_t speed)
{
    s_stores++;
    if (s_store_result == ESP_OK) {
        s_stored = speed;
    }
    return s_store_result;
}

static void reset_store(void)
{
    s_stores = 0;
    s_stored = USB_PORT_SPEED_HIGH;
    s_store_result = ESP_OK;
}

/* ---- usb_json_status ---- */

TEST_CASE("GET with the kit defaults and a hub attached: gives speed, default, active and hub", "[usb_json]")
{
    const usb_json_status_t st = {.speed = USB_PORT_SPEED_FULL, .board_default = USB_PORT_SPEED_FULL,
                                  .active = USB_PORT_SPEED_HIGH, .hub = true
                                 };
    char buf[USB_JSON_MAX];
    size_t len = 0;

    TEST_ASSERT_EQUAL(ESP_OK, usb_json_status(&st, buf, sizeof(buf), &len));
    TEST_ASSERT_EQUAL_STRING("{\"speed\":\"full\",\"default\":\"full\",\"active\":\"high\",\"hub\":true}", buf);
    TEST_ASSERT_EQUAL(strlen(buf), len);
}

TEST_CASE("GET on a board defaulting to high with nothing attached: speed high, hub false", "[usb_json]")
{
    const usb_json_status_t st = {.speed = USB_PORT_SPEED_HIGH, .board_default = USB_PORT_SPEED_HIGH,
                                  .active = USB_PORT_SPEED_HIGH, .hub = false
                                 };
    char buf[USB_JSON_MAX];
    size_t len = 0;

    TEST_ASSERT_EQUAL(ESP_OK, usb_json_status(&st, buf, sizeof(buf), &len));
    TEST_ASSERT_EQUAL_STRING("{\"speed\":\"high\",\"default\":\"high\",\"active\":\"high\",\"hub\":false}", buf);
}

TEST_CASE("GET with a buffer that is too small: returns ESP_ERR_INVALID_SIZE", "[usb_json]")
{
    const usb_json_status_t st = {0};
    char buf[16];
    size_t len = 0;

    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_SIZE, usb_json_status(&st, buf, sizeof(buf), &len));
}

/* ---- usb_json_put ---- */

TEST_CASE("PUT full while active is high: stores it and answers restart_required true", "[usb_json]")
{
    char buf[USB_JSON_MAX];
    size_t len = 0;

    reset_store();
    TEST_ASSERT_EQUAL(ESP_OK, usb_json_put("{\"speed\":\"full\"}", USB_PORT_SPEED_HIGH, fake_store, buf, sizeof(buf), &len));
    TEST_ASSERT_EQUAL(1, s_stores);
    TEST_ASSERT_EQUAL(USB_PORT_SPEED_FULL, s_stored);
    TEST_ASSERT_EQUAL_STRING("{\"restart_required\":true}", buf);
    TEST_ASSERT_EQUAL(strlen(buf), len);
}

TEST_CASE("PUT the active value: answers restart_required false", "[usb_json]")
{
    char buf[USB_JSON_MAX];
    size_t len = 0;

    reset_store();
    TEST_ASSERT_EQUAL(ESP_OK, usb_json_put("{\"speed\":\"high\"}", USB_PORT_SPEED_HIGH, fake_store, buf, sizeof(buf), &len));
    TEST_ASSERT_EQUAL_STRING("{\"restart_required\":false}", buf);
}

TEST_CASE("PUT the active value: stores it (it clears a pending change)", "[usb_json]")
{
    char buf[USB_JSON_MAX];
    size_t len = 0;

    reset_store();
    usb_json_put("{\"speed\":\"high\"}", USB_PORT_SPEED_HIGH, fake_store, buf, sizeof(buf), &len);
    TEST_ASSERT_EQUAL(1, s_stores);
    TEST_ASSERT_EQUAL(USB_PORT_SPEED_HIGH, s_stored);
}

TEST_CASE("PUT high while active is full: answers restart_required true", "[usb_json]")
{
    char buf[USB_JSON_MAX];
    size_t len = 0;

    reset_store();
    TEST_ASSERT_EQUAL(ESP_OK, usb_json_put("{\"speed\":\"high\"}", USB_PORT_SPEED_FULL, fake_store, buf, sizeof(buf), &len));
    TEST_ASSERT_EQUAL_STRING("{\"restart_required\":true}", buf);
}

TEST_CASE("PUT another value: returns ESP_ERR_INVALID_ARG and stores nothing", "[usb_json]")
{
    static const char *const bad[] = {"{\"speed\":\"fast\"}", "{\"speed\":\"FULL\"}", "{\"speed\":\"\"}", "{\"speed\":1}",
                                      "{\"speed\":null}", "{}", "{\"speed\":\"full\",\"x\":1}", "{\"x\":\"full\"}",
                                      "[\"full\"]", "\"full\"", "not json", "{\"speed\":\"full\",\"speed\":\"high\"}"
                                     };
    char buf[USB_JSON_MAX];
    size_t len = 0;

    reset_store();
    for (size_t i = 0; i < sizeof(bad) / sizeof(bad[0]); i++) {
        TEST_ASSERT_EQUAL_MESSAGE(ESP_ERR_INVALID_ARG,
                                  usb_json_put(bad[i], USB_PORT_SPEED_HIGH, fake_store, buf, sizeof(buf), &len), bad[i]);
    }
    TEST_ASSERT_EQUAL(0, s_stores);
}

TEST_CASE("PUT without a body: returns ESP_ERR_INVALID_ARG and stores nothing", "[usb_json]")
{
    char buf[USB_JSON_MAX];
    size_t len = 0;

    reset_store();
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, usb_json_put(NULL, USB_PORT_SPEED_HIGH, fake_store, buf, sizeof(buf), &len));
    TEST_ASSERT_EQUAL(0, s_stores);
}

TEST_CASE("PUT when the store fails: returns the store's error and no body", "[usb_json]")
{
    char buf[USB_JSON_MAX] = "";
    size_t len = 0;

    reset_store();
    s_store_result = ESP_FAIL;
    TEST_ASSERT_EQUAL(ESP_FAIL, usb_json_put("{\"speed\":\"full\"}", USB_PORT_SPEED_HIGH, fake_store, buf, sizeof(buf), &len));
    TEST_ASSERT_EQUAL(0, len);
}
