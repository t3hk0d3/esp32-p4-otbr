#include <stdatomic.h>
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "freertos/task.h"
#include "mdns.h"
#include "trel_gate.h"
#include "unity.h"

#define WAIT_MS 5000   // for what must happen
#define SETTLE_MS 50   // for what must not happen
#define TASK_STACK 16384

mdns_browse_t *__wrap_mdns_browse_new(const char *service, const char *proto, mdns_browse_notify_t notifier);

struct mdns_browse_s {
    int unused;
};
struct mdns_result_s {
    int unused;
};

static mdns_browse_t s_browse;
static mdns_result_t s_result;

// The library: keeps the notifier it was given and answers s_new_result.
static mdns_browse_notify_t s_registered;
static mdns_browse_t *s_new_result;

mdns_browse_t *__real_mdns_browse_new(const char *service, const char *proto, mdns_browse_notify_t notifier)
{
    s_registered = notifier;
    return s_new_result;
}

static int s_first_calls, s_second_calls;
static mdns_result_t *s_first_result;

static void first_notifier(mdns_result_t *result)
{
    s_first_calls++;
    s_first_result = result;
}

static void second_notifier(mdns_result_t *result)
{
    s_second_calls++;
}

static mdns_browse_t *browse(const char *service, const char *proto, mdns_browse_notify_t notifier)
{
    return __wrap_mdns_browse_new(service, proto, notifier);
}

static void start(void)
{
    static bool initialised;

    if (!initialised) {
        initialised = true;
        trel_gate_init();
    }
    s_first_calls = s_second_calls = 0;
    s_first_result = NULL;
    s_new_result = &s_browse;
    TEST_ASSERT_EQUAL_PTR(&s_browse, browse("_trel", "_udp", first_notifier));
}

// ---- a notifier in flight on the mDNS task ----

static SemaphoreHandle_t s_entered, s_may_end, s_mdns_done, s_close_done;
static atomic_bool s_notifier_ended, s_ended_at_close, s_closed;

static void slow_notifier(mdns_result_t *result)
{
    xSemaphoreGive(s_entered);
    xSemaphoreTake(s_may_end, portMAX_DELAY);
    atomic_store(&s_notifier_ended, true);
}

static void mdns_task(void *arg)
{
    s_registered(&s_result);
    xSemaphoreGive(s_mdns_done);
    vTaskDelete(NULL);
}

static void close_task(void *arg)
{
    atomic_store(&s_closed, trel_gate_close(WAIT_MS));
    atomic_store(&s_ended_at_close, atomic_load(&s_notifier_ended));
    xSemaphoreGive(s_close_done);
    vTaskDelete(NULL);
}

static void start_in_flight(void)
{
    start();
    s_entered = xSemaphoreCreateBinary();
    s_may_end = xSemaphoreCreateBinary();
    s_mdns_done = xSemaphoreCreateBinary();
    s_close_done = xSemaphoreCreateBinary();
    atomic_store(&s_notifier_ended, false);
    atomic_store(&s_ended_at_close, false);
    atomic_store(&s_closed, false);
    browse("_trel", "_udp", slow_notifier);
    TEST_ASSERT_EQUAL(pdPASS, xTaskCreate(mdns_task, "mdns", TASK_STACK, NULL, uxTaskPriorityGet(NULL), NULL));
    TEST_ASSERT_EQUAL(pdTRUE, xSemaphoreTake(s_entered, pdMS_TO_TICKS(WAIT_MS)));
}

static void end_in_flight(void)
{
    xSemaphoreGive(s_may_end);
    TEST_ASSERT_EQUAL(pdTRUE, xSemaphoreTake(s_mdns_done, pdMS_TO_TICKS(WAIT_MS)));
}

static void free_in_flight(void)
{
    vTaskDelay(pdMS_TO_TICKS(SETTLE_MS)); // the idle task frees the ended tasks
    vSemaphoreDelete(s_entered);
    vSemaphoreDelete(s_may_end);
    vSemaphoreDelete(s_mdns_done);
    vSemaphoreDelete(s_close_done);
}

// ---- tests ----

TEST_CASE("TREL gate open: a result reaches TREL's notifier", "[br_core]")
{
    start();
    s_registered(&s_result);
    TEST_ASSERT_EQUAL(1, s_first_calls);
    TEST_ASSERT_EQUAL_PTR(&s_result, s_first_result);
}

TEST_CASE("TREL gate closed: a notifier that the library calls late does not reach TREL", "[br_core]")
{
    start();
    TEST_ASSERT_TRUE(trel_gate_close(WAIT_MS));
    s_registered(&s_result);
    TEST_ASSERT_EQUAL(0, s_first_calls);
}

TEST_CASE("TREL gate closed already (no browse since): closing again returns true", "[br_core]")
{
    start();
    TEST_ASSERT_TRUE(trel_gate_close(WAIT_MS));
    TEST_ASSERT_TRUE(trel_gate_close(0));
}

TEST_CASE("TREL gate, closing with a notifier in flight: returns only after it ended", "[br_core]")
{
    start_in_flight();
    TEST_ASSERT_EQUAL(pdPASS, xTaskCreate(close_task, "close", TASK_STACK, NULL, uxTaskPriorityGet(NULL), NULL));
    const bool returned_early = xSemaphoreTake(s_close_done, pdMS_TO_TICKS(SETTLE_MS)) == pdTRUE;

    end_in_flight();
    if (!returned_early) {
        TEST_ASSERT_EQUAL(pdTRUE, xSemaphoreTake(s_close_done, pdMS_TO_TICKS(WAIT_MS)));
    }
    free_in_flight();
    TEST_ASSERT_FALSE(returned_early);
    TEST_ASSERT_TRUE(atomic_load(&s_closed));
    TEST_ASSERT_TRUE(atomic_load(&s_ended_at_close));
}

TEST_CASE("TREL gate, closing with a notifier that does not end: returns false after the wait", "[br_core]")
{
    start_in_flight();
    const TickType_t begin = xTaskGetTickCount();
    const bool closed = trel_gate_close(SETTLE_MS);
    const TickType_t waited = xTaskGetTickCount() - begin;

    end_in_flight();
    free_in_flight();
    TEST_ASSERT_FALSE(closed);
    TEST_ASSERT_GREATER_OR_EQUAL(pdMS_TO_TICKS(SETTLE_MS), waited);
}

TEST_CASE("TREL gate opened again after closing: a result reaches the new notifier only", "[br_core]")
{
    start();
    TEST_ASSERT_TRUE(trel_gate_close(WAIT_MS));
    const mdns_browse_notify_t late = s_registered; // of the deleted browse

    late(&s_result);
    TEST_ASSERT_EQUAL(0, s_first_calls);
    TEST_ASSERT_EQUAL_PTR(&s_browse, browse("_trel", "_udp", second_notifier));
    s_registered(&s_result);
    TEST_ASSERT_EQUAL(0, s_first_calls);
    TEST_ASSERT_EQUAL(1, s_second_calls);
}

TEST_CASE("TREL gate, a browse for another service: the library gets the caller's notifier", "[br_core]")
{
    start();
    TEST_ASSERT_TRUE(s_registered != first_notifier); // while TREL's is replaced
    browse("_meshcop", "_udp", second_notifier);
    TEST_ASSERT_TRUE(s_registered == second_notifier);
    browse("_trel", "_tcp", second_notifier);
    TEST_ASSERT_TRUE(s_registered == second_notifier);
}

TEST_CASE("TREL gate, a browse for another service: leaves a closed gate closed", "[br_core]")
{
    start();
    const mdns_browse_notify_t trel = s_registered;

    TEST_ASSERT_TRUE(trel_gate_close(WAIT_MS));
    browse("_meshcop", "_udp", second_notifier);
    trel(&s_result);
    TEST_ASSERT_EQUAL(0, s_first_calls);
    TEST_ASSERT_EQUAL(0, s_second_calls);
}

TEST_CASE("TREL gate, the library refuses the browse: passes NULL on", "[br_core]")
{
    start();
    s_new_result = NULL;
    TEST_ASSERT_NULL(browse("_trel", "_udp", first_notifier));
}

// The library answers NULL also when the browse is still there (its delete failed); it goes on calling the notifier.
TEST_CASE("TREL gate, the library refuses the browse as existing: the existing one's results pass", "[br_core]")
{
    start();
    TEST_ASSERT_TRUE(trel_gate_close(WAIT_MS));
    const mdns_browse_notify_t existing = s_registered;

    s_new_result = NULL;
    browse("_trel", "_udp", first_notifier);
    existing(&s_result);
    TEST_ASSERT_EQUAL(1, s_first_calls);
}

TEST_CASE("TREL gate, a browse without a notifier: the library gets none and refuses it", "[br_core]")
{
    start();
    browse("_trel", "_udp", NULL);
    TEST_ASSERT_NULL(s_registered);
}
