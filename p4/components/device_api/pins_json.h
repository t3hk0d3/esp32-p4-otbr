#pragma once

// GET /device/pins: this board's header table (spec docs/superpowers/specs/2026-12-08-wired-uart-radios-design.md 5.7).
// Pure: host-tested in test_host/.

#include <stdbool.h>
#include <stddef.h>
#include "esp_err.h"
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
 * mapped gives "mapped":false and no pins. `jumper_reserved`: the maintenance jumper is on now or after the restart
 * (spec 5.12), so GPIO 4, 5 and 22 (BOARD_HEADER_JUMPER) are not usable with the reason "maintenance jumper"; false:
 * they are usable like any header pin. Returns the length, or -1 when `cap` is too small.
 */
int device_api_pins_json(char *buf, size_t cap, const board_header_t *hdr, const radio_mux_snapshot_t *s,
                         bool jumper_reserved);

/** Parse a PUT /device/radio/jumper body: an object with a boolean "enabled" and no other key. ESP_ERR_INVALID_ARG otherwise. */
esp_err_t device_api_jumper_put_parse(const char *body, bool *enabled);

/**
 * The ids of the wired radios in snapshot `s` that have a GPIO in any role on a maintenance jumper pin of `hdr` and are
 * not locked yet (what turning the jumper on switches off and locks at the next restart; a radio already locked is not
 * listed), in channel order, at most `cap` of them. Returns how many it wrote; 0 for a NULL or unmapped `hdr`.
 */
size_t device_api_jumper_disables(const radio_mux_snapshot_t *s, const board_header_t *hdr,
                                  char ids[][RADIO_MUX_ID_MAX], size_t cap);

/** Room for the PUT /device/radio/jumper reply with every wired radio listed. */
#define DEVICE_API_JUMPER_REPLY_MAX 192

/**
 * The PUT /device/radio/jumper reply {"enabled":<bool>,"restart_required":<bool>,"disables":["uart-1",...]} with the `n`
 * ids. Returns the length, or -1 when `cap` is too small.
 */
int device_api_jumper_json(char *buf, size_t cap, bool enabled, bool restart_required, char ids[][RADIO_MUX_ID_MAX],
                           size_t n);

#ifdef __cplusplus
}
#endif
