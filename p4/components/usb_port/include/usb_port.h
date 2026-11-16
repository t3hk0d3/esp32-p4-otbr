// USB port (spec docs/superpowers/specs/2026-11-15-more-p4-boards-design.md, section 3.3): installs the USB host for
// the port's owner (the radio mux or USB/IP) and holds the port speed setting. With Full-Speed set, the P4's
// High-Speed controller never negotiates High-Speed, so Full-Speed devices behind a hub work (esp-usb has no
// transaction translator). The setting applies at the next USB host start, which is the next restart.
#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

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

// The speed to use after reading the stored value: `err` is nvs_get_str's result, `stored` the string when it is ESP_OK.
// A missing key, a value of another NVS type or one too long for a speed all select the board default (the last two
// are logged) and return ESP_OK, so the setting stays writable over them. Any other `err` is returned, with `*speed`
// the board default.
esp_err_t usb_port_speed_from_nvs(esp_err_t err, const char *stored, bool board_full_speed, usb_port_speed_t *speed);

// Which attached devices are hubs (any device whose device descriptor has bDeviceClass 0x09). PROVISIONAL: how a hub
// shows up on the USB host is what the plan's on-board PoC settles; this and usb_port_hub_attached are the only places
// to change. Pure: the owner notes every new device by address, and the caller passes the addresses the USB host lists.
#define USB_PORT_HUBS_MAX 8
#define USB_PORT_CLASS_HUB 0x09

typedef struct {
    uint8_t addr[USB_PORT_HUBS_MAX]; // addresses noted as hubs, oldest first
    size_t count;
} usb_port_hubs_t;

void usb_port_hubs_init(usb_port_hubs_t *hubs);

// Records a new device: class 0x09 adds `addr` (the oldest is dropped when the table is full), any other class removes
// it (the address was reused).
void usb_port_hubs_note(usb_port_hubs_t *hubs, uint8_t addr, uint8_t dev_class);

// True when a noted hub's address is among the `n` addresses of `present`.
bool usb_port_hubs_attached(const usb_port_hubs_t *hubs, const uint8_t *present, size_t n);

#ifndef CONFIG_IDF_TARGET_LINUX

// The stored speed (or the board default when none or an unknown value is stored) and the speed the running USB host
// uses (`active`: the stored speed as resolved by usb_port_install; the stored speed when the host is not installed).
// Either pointer may be NULL. Errors only on NVS failures other than a missing namespace or key.
esp_err_t usb_port_speed_get(usb_port_speed_t *stored_or_default, usb_port_speed_t *active);

// Stores the speed; it applies at the next USB host start (the next restart). ESP_ERR_INVALID_ARG for a value that
// is not a usb_port_speed_t.
esp_err_t usb_port_speed_set(usb_port_speed_t speed);

// The port's owner calls this for every device it sees attach, with its address and bDeviceClass. Any task.
void usb_port_hub_note(uint8_t addr, uint8_t dev_class);

// Whether a hub is attached now: a noted hub that the USB host still lists. False before the USB host is installed.
bool usb_port_hub_attached(void);

// Caveat: HCFG.FSLSSupp may be lost after a root-port recovery (hub replug, end of a USB/IP session) until the
// on-board PoC (H5) settles it.
//
// Installs the USB host from a copy of `base` with the root port left unpowered, makes the High-Speed controller
// Full-Speed only when the stored speed is full, then powers the root port and records the active speed. Call from
// the task whose core should take the USB interrupt, once, in place of usb_host_install.
esp_err_t usb_port_install(const usb_host_config_t *base);

#endif // CONFIG_IDF_TARGET_LINUX

#ifdef __cplusplus
}
#endif
