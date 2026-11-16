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
