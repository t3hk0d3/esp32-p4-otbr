// /device/thread/router_bans bodies (spec docs/superpowers/specs/2026-12-11-router-ban-design.md, section 5). Pure.
#include <string.h>

#include "cJSON.h"
#include "device_api_priv.h"
#include "router_bans_json.h"

#define KEY_EXT "ext_address"
#define KEY_RELEASE "release"
#define KEY_ID "router_id"
#define ROUTER_ID_MAX 62

// Whether the JSON text holds the escape \u0000. cJSON decodes it into a zero byte, which ends the C string early: an
// address followed by it would pass as its first 16 digits. A backslash only occurs inside a JSON string, where it
// always starts an escape, so skipping the character after each one keeps an escaped backslash from pairing with a `u`.
static bool has_escaped_zero(const char *body)
{
    for (const char *p = body; *p; p++) {
        if (*p != '\\') {
            continue;
        }
        if (strncmp(p + 1, "u0000", 5) == 0) {
            return true;
        }
        if (p[1]) {
            p++;
        }
    }
    return false;
}

esp_err_t device_api_router_bans_parse(const char *body, device_api_router_bans_post_t *out, const char **field)
{
    cJSON *json = (!body || has_escaped_zero(body)) ? NULL : cJSON_Parse(body);
    device_api_router_bans_post_t post = {.router_id = -1};

    *field = NULL;
    if (!cJSON_IsObject(json)) {
        *field = "body";
    } else {
        const cJSON *ext = cJSON_GetObjectItemCaseSensitive(json, KEY_EXT);
        const cJSON *release = cJSON_GetObjectItemCaseSensitive(json, KEY_RELEASE);
        const cJSON *id = cJSON_GetObjectItemCaseSensitive(json, KEY_ID);

        if (!cJSON_IsString(ext) || !ext->valuestring ||
                br_core_router_ban_parse(ext->valuestring, strlen(ext->valuestring), post.ext) != ESP_OK) {
            *field = KEY_EXT;
        } else if (release && !cJSON_IsBool(release)) {
            *field = KEY_RELEASE;
        } else {
            post.release = cJSON_IsTrue(release);
            if (id) {
                // One number type: accept any whole value, so 12.0 is 12 and 12.5 is not. The range comes first on the
                // double, so the cast to int is safe.
                if (!cJSON_IsNumber(id) || !(id->valuedouble >= 0 && id->valuedouble <= ROUTER_ID_MAX) ||
                        (double)(int)id->valuedouble != id->valuedouble) {
                    *field = KEY_ID;
                } else {
                    post.router_id = (int)id->valuedouble;
                }
            }
        }
    }
    cJSON_Delete(json);
    if (*field) {
        return ESP_ERR_INVALID_ARG;
    }
    *out = post;
    return ESP_OK;
}

esp_err_t device_api_router_bans_path(const char *uri, uint8_t ext[8])
{
    const size_t prefix = strlen(DEVICE_API_ROUTER_BANS_PREFIX);

    if (!uri || strncmp(uri, DEVICE_API_ROUTER_BANS_PREFIX, prefix) != 0) {
        return ESP_ERR_INVALID_ARG;
    }
    const char *text = uri + prefix;
    const size_t len = strcspn(text, "?");

    // br_core_router_ban_parse takes exactly 16 hex digits, so an extra segment or an empty address fails there.
    return br_core_router_ban_parse(text, len, ext);
}

static const char *reason_text(br_core_router_ban_state_t state)
{
    switch (state) {
    case BR_CORE_ROUTER_BAN_NOT_LEADER:
        return "not_leader";
    case BR_CORE_ROUTER_BAN_NOT_ATTACHED:
        return "not_attached";
    case BR_CORE_ROUTER_BAN_ACTIVE: // never passed here
    case BR_CORE_ROUTER_BAN_NOT_RUNNING:
    default:
        return "not_running";
    }
}

int device_api_router_bans_json(char *buf, size_t cap, const br_core_router_ban_snapshot_t *snapshot,
                                const device_api_router_bans_reply_t *reply)
{
    json_out_t w;
    const bool known = snapshot->state_known && !snapshot->partial;
    const bool active = known && snapshot->state == BR_CORE_ROUTER_BAN_ACTIVE;
    char text[BR_CORE_ROUTER_BAN_TEXT_LEN + 1];

    json_out_init(&w, buf, cap);
    json_out_raw(&w, "{");
    if (known) {
        json_out_raw(&w, "\"active\":");
        json_out_bool(&w, active);
        if (!active) {
            json_out_raw(&w, ",\"reason\":");
            json_out_str(&w, reason_text(snapshot->state));
        }
        json_out_raw(&w, ",");
    }
    json_out_raw(&w, "\"capacity\":");
    json_out_uint(&w, BR_CORE_ROUTER_BAN_MAX);
    json_out_raw(&w, ",\"bans\":[");
    for (size_t i = 0; i < snapshot->list.count && i < BR_CORE_ROUTER_BAN_MAX; i++) {
        const br_core_router_ban_entry_t *e = &snapshot->list.entries[i];

        br_core_router_ban_format(e->ext, text);
        json_out_raw(&w, i ? ",{\"ext_address\":" : "{\"ext_address\":");
        json_out_str(&w, text);
        if (active && snapshot->router_id[i] >= 0) {
            json_out_raw(&w, ",\"router_id\":");
            json_out_int(&w, snapshot->router_id[i]);
        }
        json_out_raw(&w, ",\"refused\":");
        json_out_uint(&w, e->refused);
        if (e->last_refused_us != 0) {
            const int64_t since = snapshot->now_us - e->last_refused_us;

            json_out_raw(&w, ",\"last_refused_s\":");
            json_out_u64(&w, since > 0 ? (uint64_t)since / 1000000 : 0);
        }
        json_out_raw(&w, "}");
    }
    json_out_raw(&w, "]");
    if (snapshot->partial) {
        json_out_raw(&w, ",\"partial\":true");
    }
    if (reply && reply->has_released) {
        json_out_raw(&w, ",\"released\":");
        json_out_bool(&w, reply->released);
        if (reply->detail && reply->detail[0]) {
            json_out_raw(&w, ",\"detail\":");
            json_out_str(&w, reply->detail);
        }
    }
    json_out_raw(&w, "}");
    return w.overflow ? -1 : (int)w.len;
}

const char *device_api_router_bans_release_detail(const br_core_router_ban_add_result_t *result)
{
    switch (result->release) {
    case BR_CORE_ROUTER_BAN_RELEASE_NOT_LEADER:
        return "not leader";
    case BR_CORE_ROUTER_BAN_RELEASE_ID_UNKNOWN:
        return "router id not known";
    case BR_CORE_ROUTER_BAN_RELEASE_ID_NOT_IN_USE:
        return "router id not in use";
    case BR_CORE_ROUTER_BAN_RELEASE_ID_OTHER_DEVICE:
        return "router id belongs to another device";
    case BR_CORE_ROUTER_BAN_RELEASE_BUSY:
        return "busy";
    case BR_CORE_ROUTER_BAN_RELEASE_FAILED:
        return result->release_error;
    case BR_CORE_ROUTER_BAN_RELEASE_DONE:
    case BR_CORE_ROUTER_BAN_RELEASE_NOT_ASKED:
    default:
        return NULL;
    }
}
