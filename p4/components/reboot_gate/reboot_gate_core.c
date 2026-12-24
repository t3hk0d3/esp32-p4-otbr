#include "reboot_gate_core.h"

#include <stddef.h>

reboot_gate_request_t reboot_gate_merge(reboot_gate_request_t now, reboot_gate_request_t next)
{
    return next > now ? next : now;
}

const char *reboot_gate_waits_for(reboot_gate_request_t request, bool busy, bool unconfirmed)
{
    if (busy) {
        return "a long operation is running";
    }
    if (request == REBOOT_GATE_WHEN_CONFIRMED && unconfirmed) {
        return "the new firmware is not confirmed yet, and a reboot now would undo the update";
    }
    return NULL;
}
