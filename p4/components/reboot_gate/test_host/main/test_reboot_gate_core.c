// The reboot gate's pure decisions.
#include <stdlib.h>

#include "reboot_gate_core.h"
#include "unity.h"
#include "unity_test_runner.h"

TEST_CASE("On nothing to wait for: either reboot may happen", "[reboot_gate]")
{
    TEST_ASSERT_NULL(reboot_gate_waits_for(REBOOT_GATE_SOON, false, false));
    TEST_ASSERT_NULL(reboot_gate_waits_for(REBOOT_GATE_WHEN_CONFIRMED, false, false));
}

TEST_CASE("On an image that is not confirmed: only the reboot that waits for it waits", "[reboot_gate]")
{
    TEST_ASSERT_NULL(reboot_gate_waits_for(REBOOT_GATE_SOON, false, true));
    TEST_ASSERT_NOT_NULL(reboot_gate_waits_for(REBOOT_GATE_WHEN_CONFIRMED, false, true));
}

TEST_CASE("On a long operation: both reboots wait, whatever the image", "[reboot_gate]")
{
    for (int unconfirmed = 0; unconfirmed < 2; unconfirmed++) {
        TEST_ASSERT_NOT_NULL(reboot_gate_waits_for(REBOOT_GATE_SOON, true, unconfirmed));
        TEST_ASSERT_NOT_NULL(reboot_gate_waits_for(REBOOT_GATE_WHEN_CONFIRMED, true, unconfirmed));
    }
}

TEST_CASE("On a second request: an admin's reboot does not wait behind a client's, nor the other way round",
          "[reboot_gate]")
{
    TEST_ASSERT_EQUAL(REBOOT_GATE_SOON, reboot_gate_merge(REBOOT_GATE_WHEN_CONFIRMED, REBOOT_GATE_SOON));
    TEST_ASSERT_EQUAL(REBOOT_GATE_SOON, reboot_gate_merge(REBOOT_GATE_SOON, REBOOT_GATE_WHEN_CONFIRMED));
    TEST_ASSERT_EQUAL(REBOOT_GATE_WHEN_CONFIRMED, reboot_gate_merge(REBOOT_GATE_NONE, REBOOT_GATE_WHEN_CONFIRMED));
}

void app_main(void)
{
    UNITY_BEGIN();
    unity_run_all_tests();
    int failures = (int)UNITY_END();

    exit(failures == 0 ? 0 : 1);
}
