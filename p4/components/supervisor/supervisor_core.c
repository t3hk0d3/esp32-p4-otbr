// The supervisor's pure decisions: step limits and lwIP's liveness. Host tested.
#include "supervisor_core.h"

#include "supervisor.h"

#define US_PER_S 1000000LL

int supervisor_step_limit_s(supervisor_step_t step)
{
    switch (step) {
    case SUPERVISOR_STEP_SLEEP:
        return SUPERVISOR_PERIOD_S + SUPERVISOR_STEP_MARGIN_S;
    case SUPERVISOR_STEP_OT_LOCK:
        return SUPERVISOR_OT_LOCK_WAIT_S + SUPERVISOR_STEP_MARGIN_S;
    case SUPERVISOR_STEP_HTTPD_QUEUE:
    case SUPERVISOR_STEP_OT_SESSION:
    case SUPERVISOR_STEP_TCPIP_QUEUE:
    default:
        return SUPERVISOR_QUICK_STEP_S;
    }
}

bool supervisor_step_overrun(supervisor_step_t step, int64_t entered_us, int64_t now_us)
{
    return now_us - entered_us > (int64_t)supervisor_step_limit_s(step) * US_PER_S;
}

const char *supervisor_step_name(supervisor_step_t step)
{
    switch (step) {
    case SUPERVISOR_STEP_SLEEP:
        return "sleep";
    case SUPERVISOR_STEP_HTTPD_QUEUE:
        return "httpd_queue";
    case SUPERVISOR_STEP_OT_SESSION:
        return "ot_session";
    case SUPERVISOR_STEP_OT_LOCK:
        return "ot_lock";
    case SUPERVISOR_STEP_TCPIP_QUEUE:
        return "tcpip_queue";
    }
    return "?";
}

bool supervisor_tcpip_stalled(int64_t last_run_us, int64_t started_us, int64_t now_us)
{
    const int64_t since = last_run_us != 0 ? last_run_us : started_us;

    return now_us - since > (int64_t)SUPERVISOR_TCPIP_STALL_S * US_PER_S;
}
