#pragma once

// GET and PUT /device/usb bodies (usb_json.c): the USB port speed (spec 2026-11-15-more-p4-boards-design.md, section
// 3.3). Pure: host-tested in test_host/.

#include <stdbool.h>
#include <stddef.h>
#include "esp_err.h"
#include "usb_port.h"

#ifdef __cplusplus
extern "C" {
#endif

/** A buffer that holds either body. */
#define USB_JSON_MAX 128

/** The largest PUT body the handler reads. */
#define USB_JSON_PUT_MAX 64

typedef struct {
    usb_port_speed_t speed;         // stored, or the board default when nothing is stored
    usb_port_speed_t board_default; // the board fact (OTBR_USB_FULL_SPEED)
    usb_port_speed_t active;        // what the running USB host uses
    bool hub;                       // a hub is attached (provisional source: usb_port_hub_attached)
} usb_json_status_t;

/**
 * The /device/usb body: {"speed": "full"|"high", "default": ..., "active": ..., "hub": bool}.
 * ESP_ERR_INVALID_SIZE when it does not fit `cap`; `buf` then holds a truncated, NUL-terminated prefix.
 * `*len` is the length written.
 */
esp_err_t usb_json_status(const usb_json_status_t *st, char *buf, size_t cap, size_t *len);

/** Stores a speed; usb_port_speed_set on the board, a fake in the host test. */
typedef esp_err_t (*usb_json_store_t)(usb_port_speed_t speed);

/**
 * PUT /device/usb: parses exactly {"speed": "full"|"high"}, stores it through `store`, and writes
 * {"restart_required": bool} to `buf` (true when the speed differs from `active`). ESP_ERR_INVALID_ARG for any
 * other body (not an object, extra or missing keys, another value, duplicate keys): nothing is stored. When `store`
 * fails its error is returned and `*len` is 0.
 */
esp_err_t usb_json_put(const char *body, usb_port_speed_t active, usb_json_store_t store, char *buf, size_t cap,
                       size_t *len);

#ifdef __cplusplus
}
#endif
