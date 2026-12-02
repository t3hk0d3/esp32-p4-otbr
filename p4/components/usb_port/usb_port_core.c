// The pure part of the port speed setting (what a stored value selects) and of the port watcher. Host tested.
#include "usb_port.h"

#include <stdio.h>
#include <string.h>

#include "esp_log.h"
#include "nvs.h"

static const char *TAG = "usb_port";

usb_port_speed_t usb_port_speed_resolve(const char *stored, bool board_full_speed)
{
    const usb_port_speed_t board_default = board_full_speed ? USB_PORT_SPEED_FULL : USB_PORT_SPEED_HIGH;

    if (stored == NULL) {
        return board_default;
    }
    if (strcmp(stored, USB_PORT_SPEED_NAME_FULL) == 0) {
        return USB_PORT_SPEED_FULL;
    }
    if (strcmp(stored, USB_PORT_SPEED_NAME_HIGH) == 0) {
        return USB_PORT_SPEED_HIGH;
    }
    ESP_LOGW(TAG, "stored speed \"%s\" is neither %s nor %s, using the board default (%s)", stored,
             USB_PORT_SPEED_NAME_FULL, USB_PORT_SPEED_NAME_HIGH,
             board_full_speed ? USB_PORT_SPEED_NAME_FULL : USB_PORT_SPEED_NAME_HIGH);
    return board_default;
}

esp_err_t usb_port_speed_from_nvs(esp_err_t err, const char *stored, bool board_full_speed, usb_port_speed_t *speed)
{
    *speed = usb_port_speed_resolve(NULL, board_full_speed);
    switch (err) {
    case ESP_OK:
        *speed = usb_port_speed_resolve(stored, board_full_speed);
        return ESP_OK;
    case ESP_ERR_NVS_NOT_FOUND:
        return ESP_OK;
    case ESP_ERR_NVS_INVALID_LENGTH: // longer than any valid value
    case ESP_ERR_NVS_TYPE_MISMATCH:  // not a string: whatever wrote it, the setting can be written over it
        ESP_LOGW(TAG, "stored speed is not a usable string (%s), using the board default", esp_err_to_name(err));
        return ESP_OK;
    default:
        return err;
    }
}

bool usb_port_hubs_from_list(const usb_port_dev_t *devs, size_t n)
{
    for (size_t i = 0; i < n; i++) {
        if (devs[i].dev_class == USB_PORT_CLASS_HUB) {
            return true;
        }
    }
    return false;
}

// The failures so far of `addr` (0 when it is not tracked).
static uint8_t fails_of(const usb_port_hub_fails_t *t, uint8_t addr)
{
    for (size_t i = 0; i < t->count; i++) {
        if (t->addr[i] == addr) {
            return t->fails[i];
        }
    }
    return 0;
}

uint8_t usb_port_hub_fails_update(usb_port_hub_fails_t *t, const usb_port_hub_check_t *checks, size_t n)
{
    usb_port_hub_fails_t next = {0};
    uint8_t stuck = 0;

    for (size_t i = 0; i < n && next.count < USB_PORT_HUBS_MAX; i++) {
        const uint8_t fails = checks[i].ok ? 0 : (uint8_t)(fails_of(t, checks[i].addr) + 1);

        next.addr[next.count] = checks[i].addr;
        next.fails[next.count] = fails;
        next.count++;
        if (stuck == 0 && fails >= USB_PORT_HUB_STUCK_FAILS) {
            stuck = checks[i].addr;
        }
    }
    *t = next; // a hub not checked this poll is forgotten
    return stuck;
}

usb_port_watch_act_t usb_port_watch_decide(const usb_port_watch_in_t *in, char *why, size_t cap)
{
    const bool bit_lost = in->speed_full && !in->bit_set;

    why[0] = '\0';
    if (in->owner_off) {
        return USB_PORT_WATCH_NONE;
    }
    if (in->stuck_hub != 0) {
        snprintf(why, cap, "hub %u stuck", (unsigned)in->stuck_hub);
    } else if (bit_lost && in->n_devices == 0) {
        return USB_PORT_WATCH_SET_BIT; // nothing negotiated a speed since the recovery: no cycle needed
    } else if (bit_lost) {
        snprintf(why, cap, "Full-Speed lost after a recovery");
    } else {
        return USB_PORT_WATCH_NONE;
    }
    if (in->last_cycle_ms >= 0 && in->now_ms - in->last_cycle_ms < USB_PORT_WATCH_CYCLE_MIN_GAP_MS) {
        why[0] = '\0';
        return USB_PORT_WATCH_NONE;
    }
    return USB_PORT_WATCH_CYCLE;
}
