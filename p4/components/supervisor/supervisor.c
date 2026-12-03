#include "supervisor.h"

#include <stdatomic.h>
#include <stdbool.h>
#include <stdio.h>

#include "board_cores.h"
#include "br_core.h"
#include "esp_br_web.h"
#include "esp_http_server.h"
#include "esp_log.h"
#include "esp_openthread_lock.h"
#include "esp_system.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "lwip/tcpip.h"
#include "supervisor_core.h"

static const char *TAG = "supervisor";

#define TASK_STACK 3072
#define TASK_PRIORITY 3
#define OT_LOCK_FAILURES_TO_ABORT 2

static TaskHandle_t s_task;
// The step the supervisor task is in and when it entered it, read by the watch timer (plan 2026-12-03-supervisor-hang-
// watch): a probe that blocks (httpd_queue_work sends through lwIP) can no longer hide a hang.
static atomic_int s_step;
static _Atomic int64_t s_step_us;
static _Atomic int64_t s_tcpip_run_us; // when lwIP's thread last ran the supervisor's callback (0: never)
static int64_t s_started_us;
static esp_timer_handle_t s_watch;
static char s_abort_text[64]; // the watch timer's abort text (no log on the abort path: stdout may be the stuck lock)

static void enter(supervisor_step_t step)
{
    atomic_store(&s_step_us, esp_timer_get_time());
    atomic_store(&s_step, (int)step);
}

/* lwIP's thread: it runs callbacks, so it is not stuck. */
static void tcpip_probe(void *arg)
{
    (void)arg;
    atomic_store(&s_tcpip_run_us, esp_timer_get_time());
}

/* esp_timer task: aborts (core dump, reboot) when the supervisor task overran its step or lwIP ran no callback. */
static void watch(void *arg)
{
    (void)arg;
    const int64_t now = esp_timer_get_time();
    const supervisor_step_t step = (supervisor_step_t)atomic_load(&s_step);
    const int64_t entered = atomic_load(&s_step_us);

    if (supervisor_step_overrun(step, entered, now)) {
        snprintf(s_abort_text, sizeof(s_abort_text), "supervisor: stuck in %s for %lld s", supervisor_step_name(step),
                 (long long)((now - entered) / 1000000));
        esp_system_abort(s_abort_text);
    }
    if (supervisor_tcpip_stalled(atomic_load(&s_tcpip_run_us), s_started_us, now)) {
        esp_system_abort("supervisor: the lwIP thread is stuck");
    }
}
static atomic_bool s_httpd_pending; // a probe is queued and has not run yet
static int64_t s_httpd_sent_us;

/* HTTP server task: the probe ran, so the server task is not stuck. */
static void httpd_probe(void *arg)
{
    (void)arg;
    atomic_store(&s_httpd_pending, false);
}

static void check_httpd(void)
{
    httpd_handle_t server = esp_br_web_get_server();

    if (!server) {
        atomic_store(&s_httpd_pending, false);
        return;
    }
    const int64_t now = esp_timer_get_time();

    if (atomic_load(&s_httpd_pending)) {
        if (now - s_httpd_sent_us > (int64_t)SUPERVISOR_HTTPD_STALL_S * 1000000) {
            esp_system_abort("supervisor: the HTTP server task is stuck");
        }
        return;
    }
    atomic_store(&s_httpd_pending, true);
    s_httpd_sent_us = now;
    if (httpd_queue_work(server, httpd_probe, NULL) != ESP_OK) {
        atomic_store(&s_httpd_pending, false); // not queued (control socket busy): try again next period
    }
}

/* False only when the lock could not be taken although OpenThread is up. */
static bool check_ot_lock(void)
{
    enter(SUPERVISOR_STEP_OT_SESSION);
    if (!br_core_ot_session_begin()) {
        return true; // OpenThread is not up or a radio push is stopping it: nothing to probe
    }
    enter(SUPERVISOR_STEP_OT_LOCK);
    const bool taken = esp_openthread_lock_acquire(pdMS_TO_TICKS(SUPERVISOR_OT_LOCK_WAIT_S * 1000));

    if (taken) {
        esp_openthread_lock_release();
    }
    br_core_ot_session_end();
    return taken;
}

static void supervisor_task(void *arg)
{
    (void)arg;
    int ot_failures = 0;

    while (true) {
        enter(SUPERVISOR_STEP_SLEEP);
        vTaskDelay(pdMS_TO_TICKS(SUPERVISOR_PERIOD_S * 1000));
        enter(SUPERVISOR_STEP_HTTPD_QUEUE);
        check_httpd();
        enter(SUPERVISOR_STEP_TCPIP_QUEUE);
        (void)tcpip_try_callback(tcpip_probe, NULL); // never waits; a full mailbox runs nothing this round
        if (check_ot_lock()) {
            ot_failures = 0;
        } else if (++ot_failures >= OT_LOCK_FAILURES_TO_ABORT) {
            esp_system_abort("supervisor: the OpenThread lock is stuck");
        } else {
            ESP_LOGE(TAG, "the OpenThread lock was not free for %d s", SUPERVISOR_OT_LOCK_WAIT_S);
        }
    }
}

esp_err_t supervisor_start(void)
{
    if (s_task) {
        return ESP_ERR_INVALID_STATE;
    }
    const esp_timer_create_args_t args = {.callback = watch, .name = "supervisor_watch"};

    s_started_us = esp_timer_get_time();
    enter(SUPERVISOR_STEP_SLEEP);
    if (esp_timer_create(&args, &s_watch) != ESP_OK ||
            esp_timer_start_periodic(s_watch, (uint64_t)SUPERVISOR_WATCH_PERIOD_S * 1000000) != ESP_OK) {
        return ESP_ERR_NO_MEM;
    }
    return xTaskCreatePinnedToCore(supervisor_task, "supervisor", TASK_STACK, NULL, TASK_PRIORITY, &s_task, MGMT_CORE) ==
           pdPASS
           ? ESP_OK
           : ESP_ERR_NO_MEM;
}
