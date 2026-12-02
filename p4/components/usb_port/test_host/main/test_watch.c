// The port watcher's pure part (plan docs/superpowers/plans/2026-12-02-usb-port-recovery.md, Task 2): hubs from the
// device list, a hub's status failures, and what the watcher does on each poll.
#include <string.h>

#include "unity.h"
#include "usb_port.h"

/* ---- usb_port_hubs_from_list ---- */

TEST_CASE("On a device with bDeviceClass 9 in the list: a hub is attached", "[usb_port_watch]")
{
    const usb_port_dev_t devs[] = {{.addr = 1, .dev_class = 0x09}, {.addr = 2, .dev_class = 0x02}};

    TEST_ASSERT_TRUE(usb_port_hubs_from_list(devs, 2));
}

TEST_CASE("On only class 0, 2 and 0xEF devices: no hub is attached", "[usb_port_watch]")
{
    const usb_port_dev_t devs[] = {{.addr = 1, .dev_class = 0x00}, {.addr = 2, .dev_class = 0x02},
        {.addr = 3, .dev_class = 0xEF}
    };

    TEST_ASSERT_FALSE(usb_port_hubs_from_list(devs, 3));
}

TEST_CASE("On an empty list: no hub is attached", "[usb_port_watch]")
{
    TEST_ASSERT_FALSE(usb_port_hubs_from_list(NULL, 0));
}

/* ---- usb_port_hub_fails_update ---- */

TEST_CASE("On a hub whose status failed twice in a row: its address is returned", "[usb_port_watch]")
{
    usb_port_hub_fails_t t = {0};
    const usb_port_hub_check_t fail = {.addr = 1, .ok = false};

    TEST_ASSERT_EQUAL_UINT8(0, usb_port_hub_fails_update(&t, &fail, 1));
    TEST_ASSERT_EQUAL_UINT8(1, usb_port_hub_fails_update(&t, &fail, 1));
}

TEST_CASE("On a hub whose status failed once, then answered: the failure count resets", "[usb_port_watch]")
{
    usb_port_hub_fails_t t = {0};
    const usb_port_hub_check_t fail = {.addr = 1, .ok = false};
    const usb_port_hub_check_t ok = {.addr = 1, .ok = true};

    TEST_ASSERT_EQUAL_UINT8(0, usb_port_hub_fails_update(&t, &fail, 1));
    TEST_ASSERT_EQUAL_UINT8(0, usb_port_hub_fails_update(&t, &ok, 1));
    TEST_ASSERT_EQUAL_UINT8(0, usb_port_hub_fails_update(&t, &fail, 1));
}

TEST_CASE("On a hub that left the list between two failures: the count starts again", "[usb_port_watch]")
{
    usb_port_hub_fails_t t = {0};
    const usb_port_hub_check_t fail = {.addr = 1, .ok = false};

    TEST_ASSERT_EQUAL_UINT8(0, usb_port_hub_fails_update(&t, &fail, 1));
    TEST_ASSERT_EQUAL_UINT8(0, usb_port_hub_fails_update(&t, NULL, 0));
    TEST_ASSERT_EQUAL_UINT8(0, usb_port_hub_fails_update(&t, &fail, 1));
}

/* ---- usb_port_watch_decide ---- */

static usb_port_watch_in_t base_in(void)
{
    return (usb_port_watch_in_t) {
        .speed_full = true, .bit_set = true, .owner_off = false, .n_devices = 1, .stuck_hub = 0, .now_ms = 60000,
        .last_cycle_ms = -1,
    };
}

TEST_CASE("On the port off by its owner: nothing to do", "[usb_port_watch]")
{
    usb_port_watch_in_t in = base_in();
    char why[48] = "";

    in.owner_off = true;
    in.bit_set = false;
    in.stuck_hub = 1;
    TEST_ASSERT_EQUAL(USB_PORT_WATCH_NONE, usb_port_watch_decide(&in, why, sizeof(why)));
}

TEST_CASE("On speed high with the bit cleared: nothing to do", "[usb_port_watch]")
{
    usb_port_watch_in_t in = base_in();
    char why[48] = "";

    in.speed_full = false;
    in.bit_set = false;
    TEST_ASSERT_EQUAL(USB_PORT_WATCH_NONE, usb_port_watch_decide(&in, why, sizeof(why)));
    in.n_devices = 0;
    TEST_ASSERT_EQUAL(USB_PORT_WATCH_NONE, usb_port_watch_decide(&in, why, sizeof(why)));
}

TEST_CASE("On speed full, bit set, no stuck hub: nothing to do", "[usb_port_watch]")
{
    usb_port_watch_in_t in = base_in();
    char why[48] = "";

    TEST_ASSERT_EQUAL(USB_PORT_WATCH_NONE, usb_port_watch_decide(&in, why, sizeof(why)));
}

TEST_CASE("On speed full, bit cleared, no device listed: the bit is set", "[usb_port_watch]")
{
    usb_port_watch_in_t in = base_in();
    char why[48] = "";

    in.bit_set = false;
    in.n_devices = 0;
    TEST_ASSERT_EQUAL(USB_PORT_WATCH_SET_BIT, usb_port_watch_decide(&in, why, sizeof(why)));
}

TEST_CASE("On speed full, bit cleared, no device listed, a cycle just ran: the bit is still set", "[usb_port_watch]")
{
    usb_port_watch_in_t in = base_in();
    char why[48] = "";

    in.bit_set = false;
    in.n_devices = 0;
    in.last_cycle_ms = in.now_ms - 1000;
    TEST_ASSERT_EQUAL(USB_PORT_WATCH_SET_BIT, usb_port_watch_decide(&in, why, sizeof(why)));
}

TEST_CASE("On speed full, bit cleared, a device listed: a cycle, Full-Speed lost", "[usb_port_watch]")
{
    usb_port_watch_in_t in = base_in();
    char why[48] = "";

    in.bit_set = false;
    TEST_ASSERT_EQUAL(USB_PORT_WATCH_CYCLE, usb_port_watch_decide(&in, why, sizeof(why)));
    TEST_ASSERT_EQUAL_STRING("Full-Speed lost after a recovery", why);
}

TEST_CASE("On a stuck hub: a cycle naming the hub", "[usb_port_watch]")
{
    usb_port_watch_in_t in = base_in();
    char why[48] = "";

    in.stuck_hub = 3;
    TEST_ASSERT_EQUAL(USB_PORT_WATCH_CYCLE, usb_port_watch_decide(&in, why, sizeof(why)));
    TEST_ASSERT_EQUAL_STRING("hub 3 stuck", why);
}

TEST_CASE("On a stuck hub at speed high: a cycle naming the hub", "[usb_port_watch]")
{
    usb_port_watch_in_t in = base_in();
    char why[48] = "";

    in.speed_full = false;
    in.bit_set = false;
    in.stuck_hub = 1;
    TEST_ASSERT_EQUAL(USB_PORT_WATCH_CYCLE, usb_port_watch_decide(&in, why, sizeof(why)));
    TEST_ASSERT_EQUAL_STRING("hub 1 stuck", why);
}

TEST_CASE("On a cycle wanted less than 10 s after the last one: nothing to do", "[usb_port_watch]")
{
    usb_port_watch_in_t in = base_in();
    char why[48] = "";

    in.stuck_hub = 1;
    in.last_cycle_ms = in.now_ms - (USB_PORT_WATCH_CYCLE_MIN_GAP_MS - 1);
    TEST_ASSERT_EQUAL(USB_PORT_WATCH_NONE, usb_port_watch_decide(&in, why, sizeof(why)));
}

TEST_CASE("On a cycle wanted 10 s after the last one: a cycle", "[usb_port_watch]")
{
    usb_port_watch_in_t in = base_in();
    char why[48] = "";

    in.stuck_hub = 1;
    in.last_cycle_ms = in.now_ms - USB_PORT_WATCH_CYCLE_MIN_GAP_MS;
    TEST_ASSERT_EQUAL(USB_PORT_WATCH_CYCLE, usb_port_watch_decide(&in, why, sizeof(why)));
}
