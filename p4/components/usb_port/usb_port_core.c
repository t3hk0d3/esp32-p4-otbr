// The pure part of the port speed setting: what a stored value selects. Host tested.
#include "usb_port.h"

#include <string.h>

#include "esp_log.h"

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

void usb_port_hubs_init(usb_port_hubs_t *hubs)
{
    hubs->count = 0;
}

static void hubs_remove(usb_port_hubs_t *hubs, uint8_t addr)
{
    for (size_t i = 0; i < hubs->count; i++) {
        if (hubs->addr[i] == addr) {
            memmove(&hubs->addr[i], &hubs->addr[i + 1], (hubs->count - i - 1) * sizeof(hubs->addr[0]));
            hubs->count--;
            return;
        }
    }
}

void usb_port_hubs_note(usb_port_hubs_t *hubs, uint8_t addr, uint8_t dev_class)
{
    hubs_remove(hubs, addr);
    if (dev_class != USB_PORT_CLASS_HUB) {
        return;
    }
    if (hubs->count == USB_PORT_HUBS_MAX) {
        hubs_remove(hubs, hubs->addr[0]);
    }
    hubs->addr[hubs->count++] = addr;
}

bool usb_port_hubs_attached(const usb_port_hubs_t *hubs, const uint8_t *present, size_t n)
{
    for (size_t i = 0; i < hubs->count; i++) {
        for (size_t j = 0; j < n; j++) {
            if (present[j] == hubs->addr[i]) {
                return true;
            }
        }
    }
    return false;
}
