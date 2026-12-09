// The maintenance jumper setting's decode (spec 5.12): on unless the stored value is exactly 0.
#include "unity.h"
#include "rcp_sync.h"

TEST_CASE("A jumper setting that was never stored decodes to on", "[rcp_sync][jumper_setting]")
{
    TEST_ASSERT_TRUE(rcp_sync_jumper_setting_decode(false, 0));
    TEST_ASSERT_TRUE(rcp_sync_jumper_setting_decode(false, 1));
}

TEST_CASE("A stored 0 decodes to off", "[rcp_sync][jumper_setting]")
{
    TEST_ASSERT_FALSE(rcp_sync_jumper_setting_decode(true, 0));
}

TEST_CASE("A stored 1 or any other value decodes to on", "[rcp_sync][jumper_setting]")
{
    TEST_ASSERT_TRUE(rcp_sync_jumper_setting_decode(true, 1));
    TEST_ASSERT_TRUE(rcp_sync_jumper_setting_decode(true, 2));
    TEST_ASSERT_TRUE(rcp_sync_jumper_setting_decode(true, 255));
}
