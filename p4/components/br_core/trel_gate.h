// The gate in front of ESP-IDF's TREL browse notifier (PATCHES.md, patch 63). mdns calls it on its own task without its
// service lock, so mdns_browse_delete can return while the notifier runs or is about to; it then takes the OpenThread
// lock, which esp_openthread_deinit deletes. The gate outlives OpenThread: closed, it lets no result through.
//
// Lock order: the gate, then the OpenThread task switching lock. Never take the gate (trel_gate_close, or a browse for
// _trel._udp) while holding the task switching lock; ESP-IDF's otPlatTrelEnable gives it back before it browses.
#pragma once

#include <stdbool.h>
#include <stdint.h>

// Once, before OpenThread first starts. The gate is closed until TREL starts its browse.
void trel_gate_init(void);

// Closes the gate and waits for a notifier in flight: after true none runs and none will until TREL browses again.
// False when one has not ended within `wait_ms`: the gate is still open and OpenThread must not be deinitialised.
bool trel_gate_close(uint32_t wait_ms);
