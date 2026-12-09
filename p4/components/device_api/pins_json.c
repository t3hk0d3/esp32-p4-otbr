// GET /device/pins (spec docs/superpowers/specs/2026-12-08-wired-uart-radios-design.md 5.7). Pure.
#include "pins_json.h"

#include <string.h>

#include "cJSON.h"

#include "device_api_priv.h"

// The id of the wired radio that has `gpio` in any role, NULL when none.
static const char *used_by(const radio_mux_snapshot_t *s, int gpio)
{
    for (size_t i = 0; i < s->n && i < RADIO_MUX_CHANNELS_MAX; i++) {
        const radio_mux_chan_info_t *c = &s->chans[i];

        if (c->kind != RADIO_MUX_KIND_UART) {
            continue;
        }
        for (int role = 0; role < RADIO_MUX_UART_ROLES; role++) {
            if (c->uart.pins.pin[role] == gpio) {
                return c->id;
            }
        }
    }
    return NULL;
}

int device_api_pins_json(char *buf, size_t cap, const board_header_t *hdr, const radio_mux_snapshot_t *s,
                         bool jumper_reserved)
{
    json_out_t w;
    const bool mapped = hdr && hdr->mapped;

    json_out_init(&w, buf, cap);
    json_out_raw(&w, "{\"board\":");
    json_out_str(&w, hdr ? hdr->board_id : NULL);
    json_out_raw(&w, ",\"mapped\":");
    json_out_bool(&w, mapped);
    json_out_raw(&w, ",\"pins\":[");
    for (size_t i = 0; mapped && i < hdr->n; i++) {
        const board_header_pin_t *p = &hdr->pins[i];

        json_out_raw(&w, i > 0 ? ",{\"gpio\":" : "{\"gpio\":");
        json_out_uint(&w, p->gpio);
        json_out_raw(&w, ",\"header\":");
        json_out_str(&w, p->label);
        json_out_raw(&w, ",\"usable\":");
        // The jumper's pins are ordinary header pins while the jumper is off now and after the restart.
        const board_header_use_t use = p->use == BOARD_HEADER_JUMPER && !jumper_reserved ? BOARD_HEADER_USABLE : p->use;

        json_out_bool(&w, use == BOARD_HEADER_USABLE);
        json_out_raw(&w, ",\"reason\":");
        json_out_str(&w, board_header_use_reason(use)); // NULL for usable: null
        json_out_raw(&w, ",\"used_by\":");
        json_out_str(&w, used_by(s, p->gpio));
        json_out_raw(&w, "}");
    }
    json_out_raw(&w, "]}");
    return w.overflow ? -1 : (int)w.len;
}

esp_err_t device_api_jumper_put_parse(const char *body, bool *enabled)
{
    cJSON *json = cJSON_Parse(body);
    const cJSON *value = cJSON_IsObject(json) ? cJSON_GetObjectItemCaseSensitive(json, "enabled") : NULL;
    const bool ok = cJSON_IsBool(value) && cJSON_GetArraySize(json) == 1;

    if (ok) {
        *enabled = cJSON_IsTrue(value);
    }
    cJSON_Delete(json);
    return ok ? ESP_OK : ESP_ERR_INVALID_ARG;
}

size_t device_api_jumper_disables(const radio_mux_snapshot_t *s, const board_header_t *hdr,
                                  char ids[][RADIO_MUX_ID_MAX], size_t cap)
{
    size_t n = 0;

    for (size_t i = 0; i < s->n && i < RADIO_MUX_CHANNELS_MAX && n < cap; i++) {
        const radio_mux_chan_info_t *c = &s->chans[i];

        if (c->kind == RADIO_MUX_KIND_UART && !c->uart.locked && radio_mux_uart_jumper_hit(hdr, &c->uart.pins) >= 0) {
            strlcpy(ids[n++], c->id, RADIO_MUX_ID_MAX);
        }
    }
    return n;
}

int device_api_jumper_json(char *buf, size_t cap, bool enabled, bool restart_required, char ids[][RADIO_MUX_ID_MAX],
                           size_t n)
{
    json_out_t w;

    json_out_init(&w, buf, cap);
    json_out_raw(&w, "{\"enabled\":");
    json_out_bool(&w, enabled);
    json_out_raw(&w, ",\"restart_required\":");
    json_out_bool(&w, restart_required);
    json_out_raw(&w, ",\"disables\":[");
    for (size_t i = 0; i < n; i++) {
        json_out_raw(&w, i > 0 ? "," : "");
        json_out_str(&w, ids[i]);
    }
    json_out_raw(&w, "]}");
    return w.overflow ? -1 : (int)w.len;
}
