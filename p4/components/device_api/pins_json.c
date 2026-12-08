// GET /device/pins (spec docs/superpowers/specs/2026-12-08-wired-uart-radios-design.md 5.7). Pure.
#include "pins_json.h"

#include <string.h>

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

int device_api_pins_json(char *buf, size_t cap, const board_header_t *hdr, const radio_mux_snapshot_t *s)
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
        json_out_bool(&w, p->use == BOARD_HEADER_USABLE);
        json_out_raw(&w, ",\"reason\":");
        json_out_str(&w, board_header_use_reason(p->use)); // NULL for usable: null
        json_out_raw(&w, ",\"used_by\":");
        json_out_str(&w, used_by(s, p->gpio));
        json_out_raw(&w, "}");
    }
    json_out_raw(&w, "]}");
    return w.overflow ? -1 : (int)w.len;
}
