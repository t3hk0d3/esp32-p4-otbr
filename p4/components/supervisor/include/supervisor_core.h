#pragma once

// The supervisor's pure decisions (plan docs/superpowers/plans/2026-12-03-supervisor-hang-watch.md): whether the step
// it is in has overrun its limit, and whether lwIP's thread has stopped running callbacks. Host tested.

#include <stdbool.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

// The steps of a supervisor round, recorded with the time it entered each one.
typedef enum {
    SUPERVISOR_STEP_SLEEP,       // between rounds
    SUPERVISOR_STEP_HTTPD_QUEUE, // httpd_queue_work (a send through lwIP)
    SUPERVISOR_STEP_OT_SESSION,  // br_core_ot_session_begin
    SUPERVISOR_STEP_OT_LOCK,     // esp_openthread_lock_acquire (bounded by SUPERVISOR_OT_LOCK_WAIT_S)
    SUPERVISOR_STEP_TCPIP_QUEUE, // tcpip_try_callback
} supervisor_step_t;

#define SUPERVISOR_STEP_MARGIN_S 30 // over each step's own longest legitimate time
#define SUPERVISOR_QUICK_STEP_S 30  // the steps that should not wait at all
#define SUPERVISOR_TCPIP_STALL_S 60 // lwIP's thread ran no supervisor callback for this long
#define SUPERVISOR_WATCH_PERIOD_S 5

// The step's limit in seconds, from entering it.
int supervisor_step_limit_s(supervisor_step_t step);

// Whether `step`, entered at `entered_us`, has overrun its limit at `now_us`.
bool supervisor_step_overrun(supervisor_step_t step, int64_t entered_us, int64_t now_us);

// The step's name for the abort text: "sleep", "httpd_queue", "ot_session", "ot_lock", "tcpip_queue".
const char *supervisor_step_name(supervisor_step_t step);

// Whether lwIP's thread is stuck: no supervisor callback ran for SUPERVISOR_TCPIP_STALL_S since the last one ran
// (`last_run_us`), or since the watch started (`started_us`) when none ran yet (`last_run_us` 0).
bool supervisor_tcpip_stalled(int64_t last_run_us, int64_t started_us, int64_t now_us);

#ifdef __cplusplus
}
#endif
