// USB port (spec docs/superpowers/specs/2026-11-15-more-p4-boards-design.md, section 3.3): installs the USB host for
// the port's owner (the radio mux or USB/IP) and holds the port speed setting. With Full-Speed set, the P4's
// High-Speed controller never negotiates High-Speed, so Full-Speed devices behind a hub work (esp-usb has no
// transaction translator). The setting applies at the next USB host start, which is the next restart.
#pragma once

#include <stdbool.h>

#include "esp_err.h"
#include "sdkconfig.h"

#ifndef CONFIG_IDF_TARGET_LINUX
#include "usb/usb_host.h"
#endif

#ifdef __cplusplus
extern "C" {
#endif

typedef enum { USB_PORT_SPEED_HIGH, USB_PORT_SPEED_FULL } usb_port_speed_t;

// The stored values (NVS namespace "usb_port", key "speed").
#define USB_PORT_SPEED_NAME_HIGH "high"
#define USB_PORT_SPEED_NAME_FULL "full"

// The speed a stored value selects: "full" or "high", else the board default (`board_full_speed`, the board fact
// OTBR_USB_FULL_SPEED). `stored` is the NVS string, NULL when nothing is stored. A value that is neither is logged.
usb_port_speed_t usb_port_speed_resolve(const char *stored, bool board_full_speed);

#ifndef CONFIG_IDF_TARGET_LINUX

// The stored speed (or the board default when none or an unknown value is stored) and the speed the running USB host
// uses (`active`: the stored speed as resolved by usb_port_install; the stored speed when the host is not installed).
// Either pointer may be NULL. Errors only on NVS failures other than a missing namespace or key.
esp_err_t usb_port_speed_get(usb_port_speed_t *stored_or_default, usb_port_speed_t *active);

// Stores the speed; it applies at the next USB host start (the next restart). ESP_ERR_INVALID_ARG for a value that
// is not a usb_port_speed_t.
esp_err_t usb_port_speed_set(usb_port_speed_t speed);

// Installs the USB host from a copy of `base` with the root port left unpowered, makes the High-Speed controller
// Full-Speed only when the stored speed is full, then powers the root port and records the active speed. Call from
// the task whose core should take the USB interrupt, once, in place of usb_host_install.
esp_err_t usb_port_install(const usb_host_config_t *base);

#endif // CONFIG_IDF_TARGET_LINUX

#ifdef __cplusplus
}
#endif
