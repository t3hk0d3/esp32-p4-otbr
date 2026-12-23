// The supervisor's pure decisions (plan docs/superpowers/plans/2026-12-03-supervisor-hang-watch.md).
#include <stdlib.h>

#include "supervisor.h"
#include "supervisor_core.h"
#include "unity.h"
#include "unity_test_runner.h"

#define S(x) ((int64_t)(x) * 1000000)

TEST_CASE("On a step within its limit: no overrun", "[supervisor]")
{
    TEST_ASSERT_FALSE(supervisor_step_overrun(SUPERVISOR_STEP_SLEEP, S(100), S(100 + SUPERVISOR_PERIOD_S + 29)));
    TEST_ASSERT_FALSE(supervisor_step_overrun(SUPERVISOR_STEP_OT_LOCK, S(100), S(100 + SUPERVISOR_OT_LOCK_WAIT_S + 29)));
    TEST_ASSERT_FALSE(supervisor_step_overrun(SUPERVISOR_STEP_HTTPD_QUEUE, S(100), S(129)));
}

TEST_CASE("On SLEEP past SUPERVISOR_PERIOD_S + 30 s: overrun", "[supervisor]")
{
    TEST_ASSERT_TRUE(supervisor_step_overrun(SUPERVISOR_STEP_SLEEP, S(100), S(100 + SUPERVISOR_PERIOD_S + 31)));
}

TEST_CASE("On OT_LOCK past SUPERVISOR_OT_LOCK_WAIT_S + 30 s: overrun", "[supervisor]")
{
    TEST_ASSERT_TRUE(supervisor_step_overrun(SUPERVISOR_STEP_OT_LOCK, S(100), S(100 + SUPERVISOR_OT_LOCK_WAIT_S + 31)));
}

TEST_CASE("On HTTPD_QUEUE, OT_SESSION or TCPIP_QUEUE past 30 s: overrun", "[supervisor]")
{
    TEST_ASSERT_TRUE(supervisor_step_overrun(SUPERVISOR_STEP_HTTPD_QUEUE, S(100), S(131)));
    TEST_ASSERT_TRUE(supervisor_step_overrun(SUPERVISOR_STEP_OT_SESSION, S(100), S(131)));
    TEST_ASSERT_TRUE(supervisor_step_overrun(SUPERVISOR_STEP_TCPIP_QUEUE, S(100), S(131)));
}

TEST_CASE("On each step: its name for the abort text", "[supervisor]")
{
    TEST_ASSERT_EQUAL_STRING("sleep", supervisor_step_name(SUPERVISOR_STEP_SLEEP));
    TEST_ASSERT_EQUAL_STRING("httpd_queue", supervisor_step_name(SUPERVISOR_STEP_HTTPD_QUEUE));
    TEST_ASSERT_EQUAL_STRING("ot_session", supervisor_step_name(SUPERVISOR_STEP_OT_SESSION));
    TEST_ASSERT_EQUAL_STRING("ot_lock", supervisor_step_name(SUPERVISOR_STEP_OT_LOCK));
    TEST_ASSERT_EQUAL_STRING("tcpip_queue", supervisor_step_name(SUPERVISOR_STEP_TCPIP_QUEUE));
}

TEST_CASE("On a lwIP callback run within 60 s: not stalled", "[supervisor]")
{
    TEST_ASSERT_FALSE(supervisor_tcpip_stalled(S(100), S(10), S(159)));
}

TEST_CASE("On no lwIP callback run for 60 s since the last one: stalled", "[supervisor]")
{
    TEST_ASSERT_TRUE(supervisor_tcpip_stalled(S(100), S(10), S(161)));
}

TEST_CASE("On no lwIP callback run at all for 60 s since the start: stalled", "[supervisor]")
{
    TEST_ASSERT_FALSE(supervisor_tcpip_stalled(0, S(10), S(69)));
    TEST_ASSERT_TRUE(supervisor_tcpip_stalled(0, S(10), S(71)));
}

void app_main(void)
{
    UNITY_BEGIN();
    unity_run_all_tests();
    int failures = (int)UNITY_END();

    exit(failures == 0 ? 0 : 1);
}
