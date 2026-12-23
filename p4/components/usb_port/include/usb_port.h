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

/* ---- The port watcher's pure part (plan docs/superpowers/plans/2026-12-02-usb-port-recovery.md) ----
 * A hub never reaches the USB host's clients as NEW_DEV (espressif/usb keeps it for its hub driver), but it is in the
 * device list: the watcher reads every listed device's class once a second, asks each hub for its status, and checks
 * the Full-Speed-only bit, which a root port recovery (a soft reset of the controller) clears.
 */
#define USB_PORT_HUBS_MAX 8
#define USB_PORT_CLASS_HUB 0x09
#define USB_PORT_WATCH_POLL_MS 1000
#define USB_PORT_HUB_STATUS_TIMEOUT_MS 500
#define USB_PORT_HUB_STUCK_FAILS 2              // status failures in a row of one hub before it counts as stuck
#define USB_PORT_WATCH_CYCLE_MIN_GAP_MS 10000   // at most one watcher power cycle per 10 s
#define USB_PORT_POWER_OFF_MIN_MS 200           // a power cycle keeps the port off at least this long
#define USB_PORT_POWER_FREE_WAIT_MS 5000        // and until no device is listed, logged and retried after this

// A listed device: its address, bDeviceClass, and whether it sits on the root port itself (no parent hub).
typedef struct {
    uint8_t addr;
    uint8_t dev_class;
    bool root_child;
} usb_port_dev_t;

// True when one of the `n` devices is a hub (bDeviceClass 0x09). `devs` may be NULL when `n` is 0.
bool usb_port_hubs_from_list(const usb_port_dev_t *devs, size_t n);

// One hub's status request this poll.
typedef struct {
    uint8_t addr;
    bool ok;
} usb_port_hub_check_t;

// Each hub's status failures in a row, by address.
typedef struct {
    uint8_t addr[USB_PORT_HUBS_MAX];
    uint8_t fails[USB_PORT_HUBS_MAX];
    size_t count;
} usb_port_hub_fails_t;

// Takes this poll's `n` checks (NULL when none): a hub that answered starts again at 0, a hub not checked this poll is
// forgotten. Returns the address of the first hub that failed USB_PORT_HUB_STUCK_FAILS times in a row, else 0. Hubs
// beyond USB_PORT_HUBS_MAX are not tracked.
uint8_t usb_port_hub_fails_update(usb_port_hub_fails_t *t, const usb_port_hub_check_t *checks, size_t n);

typedef enum {
    USB_PORT_WATCH_NONE,
    USB_PORT_WATCH_SET_BIT, // set the Full-Speed-only bit, no power change
    USB_PORT_WATCH_CYCLE,   // power the root port off and on (the bit set before the power-on)
} usb_port_watch_act_t;

typedef struct {
    bool speed_full;       // the active speed is full
    bool bit_set;          // HCFG.FSLSSupp reads 1
    bool connected;        // the root port sees a device connected (HPRT.PrtConnSts), listed yet or not
    bool port_high_speed;  // the root port is enabled at High-Speed (HPRT.PrtSpd of an enabled port)
    bool owner_off;        // the root port is held off (USB/IP's reset, or a watcher cycle not finished)
    size_t n_devices;      // devices the USB host knows (usb_host_lib_info: also gone ones not freed yet)
    uint8_t stuck_addr;    // usb_port_hub_fails_update's answer: a probed device that stopped answering, else 0
    bool stuck_is_hub;     // that device is a hub (else the root port's direct child)
    int64_t now_ms;
    int64_t last_cycle_ms; // the last watcher cycle's start, -1 for none
} usb_port_watch_in_t;

// What the watcher does this poll. Nothing while the port is held off. A stuck device cycles (at either speed); at
// speed full a port that negotiated High-Speed cycles, and a cleared bit is set directly only with nothing connected
// and no device known (a device that connected may be enumerating, not listed yet); a cleared bit under a Full-Speed
// device waits (it changes nothing until the next power-on, which sets it). A cycle less than
// USB_PORT_WATCH_CYCLE_MIN_GAP_MS after the last one waits. `why` gets "hub <addr> stuck", "device <addr> on the root
// port stuck" or "Full-Speed lost after a recovery" for a cycle, "" otherwise.
usb_port_watch_act_t usb_port_watch_decide(const usb_port_watch_in_t *in, char *why, size_t cap);

// Who holds the root port off: the port's owner (USB/IP's device reset) and the watcher's cycle, each on its own. The
// port is powered off by the first holder and on again when the last one lets go.
#define USB_PORT_HOLDER_OWNER 0x01
#define USB_PORT_HOLDER_WATCH 0x02

typedef enum { USB_PORT_POWER_NONE, USB_PORT_POWER_OFF, USB_PORT_POWER_ON } usb_port_power_act_t;

// Records `holder` taking the port off (`on` false) or letting go (`on` true) in `*holders` and says what to do to the
// port: OFF when the first holder takes it, ON when the last one lets go, NONE otherwise (also for a let-go by a holder
// that held nothing). A failed power change is undone by the caller (the holder bit restored on a failed ON, cleared
// on a failed OFF).
usb_port_power_act_t usb_port_power_change(uint8_t *holders, uint8_t holder, bool on);

#ifndef CONFIG_IDF_TARGET_LINUX

// The stored speed (or the board default when none or an unknown value is stored) and the speed the running USB host
// uses (`active`: the stored speed as resolved by usb_port_install; the stored speed when the host is not installed).
// Either pointer may be NULL. Errors only on NVS failures other than a missing namespace or key.
esp_err_t usb_port_speed_get(usb_port_speed_t *stored_or_default, usb_port_speed_t *active);

// Stores the speed; it applies at the next USB host start (the next restart). ESP_ERR_INVALID_ARG for a value that
// is not a usb_port_speed_t.
esp_err_t usb_port_speed_set(usb_port_speed_t speed);

// Whether a hub is listed now, at either speed (the watcher's last poll). False before the USB host is installed.
bool usb_port_hub_attached(void);

// The port owner's root port power (USB/IP's device reset): off marks the port off by its owner, so the watcher
// leaves it alone; on sets the Full-Speed-only bit first when the active speed is full (a recovery while the port was
// off cleared it), then powers the port. usb_host_lib_set_root_port_power's errors.
esp_err_t usb_port_root_port_power(bool on);

// Installs the USB host from a copy of `base` with the root port left unpowered, makes the High-Speed controller
// Full-Speed only when the stored speed is full, then powers the root port, records the active speed and starts the
// port watcher (its own USB host client, on the calling task's core). Call from the task whose core should take the
// USB interrupt, once, in place of usb_host_install.
esp_err_t usb_port_install(const usb_host_config_t *base);

#endif // CONFIG_IDF_TARGET_LINUX

#ifdef __cplusplus
}
#endif
