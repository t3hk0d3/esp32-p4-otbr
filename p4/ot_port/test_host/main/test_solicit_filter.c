#include <stdbool.h>
#include <stdint.h>
#include <string.h>
#include "unity.h"
#include "unity_test_runner.h"
#include "ot_port_solicit_filter.h"

static const uint8_t s_ext_address[8] = {0x12, 0x34, 0x56, 0x78, 0x9a, 0xbc, 0xde, 0xf0};

typedef struct {
    bool answer;
    int calls;
    uint8_t seen[8];
} fake_filter_t;

static void *s_seen_context;

static bool fake_filter(void *context, const uint8_t ext_address[8])
{
    fake_filter_t *fake = context;

    s_seen_context = context;
    fake->calls++;
    memcpy(fake->seen, ext_address, sizeof(fake->seen));
    return fake->answer;
}

TEST_CASE("No filter registered: returns false", "[ot_port]")
{
    ot_port_set_address_solicit_filter(NULL, NULL);
    TEST_ASSERT_FALSE(ot_port_address_solicit_refused(s_ext_address));
}

TEST_CASE("A filter that refuses: returns true; the filter saw the registered context and the same 8 bytes",
          "[ot_port]")
{
    fake_filter_t fake = {.answer = true};

    ot_port_set_address_solicit_filter(fake_filter, &fake);
    TEST_ASSERT_TRUE(ot_port_address_solicit_refused(s_ext_address));
    ot_port_set_address_solicit_filter(NULL, NULL);

    TEST_ASSERT_EQUAL(1, fake.calls);
    TEST_ASSERT_EQUAL_PTR(&fake, s_seen_context);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(s_ext_address, fake.seen, sizeof(s_ext_address));
}

TEST_CASE("A filter that allows: returns false", "[ot_port]")
{
    fake_filter_t fake = {.answer = false};

    ot_port_set_address_solicit_filter(fake_filter, &fake);
    TEST_ASSERT_FALSE(ot_port_address_solicit_refused(s_ext_address));
    ot_port_set_address_solicit_filter(NULL, NULL);
}

TEST_CASE("NULL after a filter was registered: ot_port_address_solicit_refused returns false; the old filter is not "
          "called", "[ot_port]")
{
    fake_filter_t fake = {.answer = true};

    ot_port_set_address_solicit_filter(fake_filter, &fake);
    ot_port_set_address_solicit_filter(NULL, NULL);

    TEST_ASSERT_FALSE(ot_port_address_solicit_refused(s_ext_address));
    TEST_ASSERT_EQUAL(0, fake.calls);
}
