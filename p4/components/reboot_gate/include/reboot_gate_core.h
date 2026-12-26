#pragma once

// The reboot gate's decisions, pure (reboot_gate.h has the rest).

#include <stdbool.h>

#ifdef __cplusplus
extern "C" {
#endif

/** The reboots asked for; a later one never makes an earlier one wait longer. */
typedef enum {
    REBOOT_GATE_NONE,
    REBOOT_GATE_WHEN_CONFIRMED, /**< waits for the running image to be marked valid too */
    REBOOT_GATE_SOON,           /**< waits for a long operation only */
} reboot_gate_request_t;

/** What holds when `next` is asked for while `now` waits. */
reboot_gate_request_t reboot_gate_merge(reboot_gate_request_t now, reboot_gate_request_t next);

/** What the reboot waits for, as a text for the log; NULL when it may happen now. */
const char *reboot_gate_waits_for(reboot_gate_request_t request, bool busy, bool unconfirmed);

#ifdef __cplusplus
}
#endif
