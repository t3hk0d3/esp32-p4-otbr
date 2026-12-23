// /device/usb body and PUT handling (spec docs/superpowers/specs/2026-11-15-more-p4-boards-design.md section 3.3). Pure.
#include <string.h>

#include "cJSON.h"
#include "device_api_priv.h"
#include "usb_json.h"

static const char *speed_name(usb_port_speed_t speed)
{
    return speed == USB_PORT_SPEED_FULL ? USB_PORT_SPEED_NAME_FULL : USB_PORT_SPEED_NAME_HIGH;
}

esp_err_t usb_json_status(const usb_json_status_t *st, char *buf, size_t cap, size_t *len)
{
    json_out_t w;

    json_out_init(&w, buf, cap);
    json_out_raw(&w, "{\"speed\":");
    json_out_str(&w, speed_name(st->speed));
    json_out_raw(&w, ",\"default\":");
    json_out_str(&w, speed_name(st->board_default));
    json_out_raw(&w, ",\"active\":");
    json_out_str(&w, speed_name(st->active));
    json_out_raw(&w, ",\"hub\":");
    json_out_bool(&w, st->hub);
    json_out_raw(&w, "}");
    *len = w.len;
    return w.overflow ? ESP_ERR_INVALID_SIZE : ESP_OK;
}

// Exactly one member, "speed", "full" or "high". cJSON keeps duplicate keys as separate members, so a duplicate fails
// the count.
static esp_err_t put_parse(const char *body, usb_port_speed_t *speed)
{
    esp_err_t err = ESP_ERR_INVALID_ARG;
    cJSON *root = body ? cJSON_Parse(body) : NULL;

    if (!cJSON_IsObject(root) || cJSON_GetArraySize(root) != 1) {
        cJSON_Delete(root);
        return err;
    }
    const cJSON *item = root->child;

    if (strcmp(item->string, "speed") == 0 && cJSON_IsString(item)) {
        if (strcmp(item->valuestring, USB_PORT_SPEED_NAME_FULL) == 0) {
            *speed = USB_PORT_SPEED_FULL;
            err = ESP_OK;
        } else if (strcmp(item->valuestring, USB_PORT_SPEED_NAME_HIGH) == 0) {
            *speed = USB_PORT_SPEED_HIGH;
            err = ESP_OK;
        }
    }
    cJSON_Delete(root);
    return err;
}

esp_err_t usb_json_put(const char *body, usb_port_speed_t active, usb_json_store_t store, char *buf, size_t cap,
                       size_t *len)
{
    usb_port_speed_t speed;
    json_out_t w;

    *len = 0;
    esp_err_t err = put_parse(body, &speed);

    if (err != ESP_OK) {
        return err;
    }
    err = store(speed);
    if (err != ESP_OK) {
        return err;
    }
    json_out_init(&w, buf, cap);
    json_out_raw(&w, "{\"restart_required\":");
    json_out_bool(&w, speed != active);
    json_out_raw(&w, "}");
    *len = w.len;
    return w.overflow ? ESP_ERR_INVALID_SIZE : ESP_OK;
}
