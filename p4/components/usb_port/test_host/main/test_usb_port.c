#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "esp_log.h"
#include "unity.h"
#include "unity_test_runner.h"
#include "nvs.h"
#include "usb_port.h"

/* ---- log capture ---- */

static char s_log[512];

static int capture_log(const char *fmt, va_list ap)
{
    size_t used = strlen(s_log);

    return vsnprintf(s_log + used, sizeof(s_log) - used, fmt, ap);
}

static usb_port_speed_t resolve_logged(const char *stored, bool board_full_speed)
{
    s_log[0] = '\0';
    vprintf_like_t prev = esp_log_set_vprintf(capture_log);
    usb_port_speed_t speed = usb_port_speed_resolve(stored, board_full_speed);

    esp_log_set_vprintf(prev);
    return speed;
}

/* ---- usb_port_speed_resolve ---- */

TEST_CASE("With nothing stored: returns the board default (full on the kits)", "[usb_port]")
{
    TEST_ASSERT_EQUAL(USB_PORT_SPEED_FULL, usb_port_speed_resolve(NULL, true));
}

TEST_CASE("With nothing stored: returns the board default (high elsewhere)", "[usb_port]")
{
    TEST_ASSERT_EQUAL(USB_PORT_SPEED_HIGH, usb_port_speed_resolve(NULL, false));
}

TEST_CASE("With a stored value: returns it (full on a board defaulting to high)", "[usb_port]")
{
    TEST_ASSERT_EQUAL(USB_PORT_SPEED_FULL, usb_port_speed_resolve(USB_PORT_SPEED_NAME_FULL, false));
}

TEST_CASE("With a stored value: returns it (high on a board defaulting to full)", "[usb_port]")
{
    TEST_ASSERT_EQUAL(USB_PORT_SPEED_HIGH, usb_port_speed_resolve(USB_PORT_SPEED_NAME_HIGH, true));
}

TEST_CASE("With a stored value that is neither full nor high: returns the board default", "[usb_port]")
{
    TEST_ASSERT_EQUAL(USB_PORT_SPEED_FULL, resolve_logged("fast", true));
    TEST_ASSERT_EQUAL(USB_PORT_SPEED_HIGH, resolve_logged("fast", false));
}

TEST_CASE("With a stored value that is neither full nor high: logs it", "[usb_port]")
{
    resolve_logged("fast", true);
    TEST_ASSERT_NOT_NULL(strstr(s_log, "fast"));
}

/* ---- usb_port_speed_from_nvs: the result of reading the stored value ---- */

TEST_CASE("With the stored value read: returns ok and the speed it selects", "[usb_port]")
{
    usb_port_speed_t speed = USB_PORT_SPEED_HIGH;

    TEST_ASSERT_EQUAL(ESP_OK, usb_port_speed_from_nvs(ESP_OK, USB_PORT_SPEED_NAME_FULL, false, &speed));
    TEST_ASSERT_EQUAL(USB_PORT_SPEED_FULL, speed);
}

TEST_CASE("With nothing stored: returns ok and the board default", "[usb_port]")
{
    usb_port_speed_t speed = USB_PORT_SPEED_HIGH;

    TEST_ASSERT_EQUAL(ESP_OK, usb_port_speed_from_nvs(ESP_ERR_NVS_NOT_FOUND, NULL, true, &speed));
    TEST_ASSERT_EQUAL(USB_PORT_SPEED_FULL, speed);
}

TEST_CASE("With a stored value too long: returns ok and the board default", "[usb_port]")
{
    usb_port_speed_t speed = USB_PORT_SPEED_FULL;

    TEST_ASSERT_EQUAL(ESP_OK, usb_port_speed_from_nvs(ESP_ERR_NVS_INVALID_LENGTH, NULL, false, &speed));
    TEST_ASSERT_EQUAL(USB_PORT_SPEED_HIGH, speed);
}

TEST_CASE("With a stored value of another NVS type: returns ok and the board default", "[usb_port]")
{
    usb_port_speed_t speed = USB_PORT_SPEED_FULL;

    TEST_ASSERT_EQUAL(ESP_OK, usb_port_speed_from_nvs(ESP_ERR_NVS_TYPE_MISMATCH, NULL, false, &speed));
    TEST_ASSERT_EQUAL(USB_PORT_SPEED_HIGH, speed);
}

TEST_CASE("With another read error: returns it and the board default", "[usb_port]")
{
    usb_port_speed_t speed = USB_PORT_SPEED_FULL;

    TEST_ASSERT_EQUAL(ESP_ERR_NVS_NOT_INITIALIZED, usb_port_speed_from_nvs(ESP_ERR_NVS_NOT_INITIALIZED, NULL, false, &speed));
    TEST_ASSERT_EQUAL(USB_PORT_SPEED_HIGH, speed);
}

/* ---- the hub tracker (provisional: any attached device of class 0x09) ---- */

TEST_CASE("With no device noted: no hub is attached", "[usb_port]")
{
    usb_port_hubs_t hubs;
    const uint8_t present[] = {1, 2};

    usb_port_hubs_init(&hubs);
    TEST_ASSERT_FALSE(usb_port_hubs_attached(&hubs, present, 2));
}

TEST_CASE("With a class 0x09 device noted and listed: a hub is attached", "[usb_port]")
{
    usb_port_hubs_t hubs;
    const uint8_t present[] = {1, 2};

    usb_port_hubs_init(&hubs);
    usb_port_hubs_note(&hubs, 1, 0x09);
    usb_port_hubs_note(&hubs, 2, 0x02);
    TEST_ASSERT_TRUE(usb_port_hubs_attached(&hubs, present, 2));
}

TEST_CASE("With only other classes noted: no hub is attached", "[usb_port]")
{
    usb_port_hubs_t hubs;
    const uint8_t present[] = {1, 2};

    usb_port_hubs_init(&hubs);
    usb_port_hubs_note(&hubs, 1, 0x00);
    usb_port_hubs_note(&hubs, 2, 0xEF);
    TEST_ASSERT_FALSE(usb_port_hubs_attached(&hubs, present, 2));
}

TEST_CASE("With the hub gone from the device list: no hub is attached", "[usb_port]")
{
    usb_port_hubs_t hubs;
    const uint8_t present[] = {2};

    usb_port_hubs_init(&hubs);
    usb_port_hubs_note(&hubs, 1, 0x09);
    TEST_ASSERT_FALSE(usb_port_hubs_attached(&hubs, present, 1));
}

TEST_CASE("With the hub's address taken by another class: no hub is attached", "[usb_port]")
{
    usb_port_hubs_t hubs;
    const uint8_t present[] = {1};

    usb_port_hubs_init(&hubs);
    usb_port_hubs_note(&hubs, 1, 0x09);
    usb_port_hubs_note(&hubs, 1, 0x02);
    TEST_ASSERT_FALSE(usb_port_hubs_attached(&hubs, present, 1));
}

TEST_CASE("With more hubs than the table holds: the newest are kept and found", "[usb_port]")
{
    usb_port_hubs_t hubs;
    uint8_t present[USB_PORT_HUBS_MAX + 4];

    usb_port_hubs_init(&hubs);
    for (uint8_t i = 0; i < USB_PORT_HUBS_MAX + 4; i++) {
        present[i] = (uint8_t)(i + 1);
        usb_port_hubs_note(&hubs, present[i], 0x09);
    }
    TEST_ASSERT_TRUE(usb_port_hubs_attached(&hubs, &present[USB_PORT_HUBS_MAX + 3], 1));
}

void app_main(void)
{
    UNITY_BEGIN();
    unity_run_all_tests();
    int failures = (int)UNITY_END();

    exit(failures == 0 ? 0 : 1);
}
