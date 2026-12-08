#pragma once

// GET /device/pins: this board's header table (spec docs/superpowers/specs/2026-12-08-wired-uart-radios-design.md 5.7).
// Pure: host-tested in test_host/.

#include <stddef.h>
#include "board_header.h"
#include "radio_mux.h"

#ifdef __cplusplus
extern "C" {
#endif

// The body of the largest header table (28 pins today, each about 110 bytes at its longest: GPIO, label, usable, the
// longest reason, used_by); a host test checks every table against half of it.
#define DEVICE_API_PINS_BODY_MAX 6144

/**
 * {"board":"<id>"|null,"mapped":true|false,"pins":[{"gpio","header","usable","reason","used_by"}...]}. "pins" is the
 * table in its order; "header" is the pin's label, "usable" is whether it can be wired to a radio on this board
 * (BOARD_HEADER_USABLE), "reason" is why not (board_header_use_reason) or null, "used_by" the id of the wired radio in
 * snapshot `s` that has the GPIO in any role, or null. A NULL `hdr` (unknown board, "board" null) or a header that is not
 * mapped gives "mapped":false and no pins. Returns the length, or -1 when `cap` is too small.
 */
int device_api_pins_json(char *buf, size_t cap, const board_header_t *hdr, const radio_mux_snapshot_t *s);

#ifdef __cplusplus
}
#endif
