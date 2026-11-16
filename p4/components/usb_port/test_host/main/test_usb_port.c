#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "esp_log.h"
#include "unity.h"
#include "unity_test_runner.h"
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

void app_main(void)
{
    UNITY_BEGIN();
    unity_run_all_tests();
    int failures = (int)UNITY_END();

    exit(failures == 0 ? 0 : 1);
}
