#pragma once

// /device/thread/router_bans bodies (router_bans_json.c). Pure: host-tested in test_host/. Includes only the host-safe
// br_core_router_ban.h.

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include "br_core_router_ban.h"
#include "esp_err.h"

#ifdef __cplusplus
extern "C" {
#endif

/** The route of DELETE; the extended address follows it. */
#define DEVICE_API_ROUTER_BANS_PREFIX "/device/thread/router_bans/"

typedef struct {
    uint8_t ext[8];
    bool release;
    int router_id; /**< 0 to 62, -1 when absent */
} device_api_router_bans_post_t;

/**
 * Parse a POST body: an object with "ext_address" (16 hex digits, either case), optional "release" (a boolean) and
 * optional "router_id" (an integer 0 to 62; 12.0 counts as 12). Checked in that order; unknown keys are ignored.
 * ESP_ERR_INVALID_ARG with *field = the bad key, or "body" when it is not a JSON object or holds the escape \u0000
 * anywhere (cJSON would end the string there, and an address would pass as its first 16 digits).
 */
esp_err_t device_api_router_bans_parse(const char *body, device_api_router_bans_post_t *out, const char **field);

/** The address after DEVICE_API_ROUTER_BANS_PREFIX in @p uri, a query string ignored. ESP_ERR_INVALID_ARG otherwise. */
esp_err_t device_api_router_bans_path(const char *uri, uint8_t ext[8]);

typedef struct {
    bool has_released; /**< write "released" */
    bool released;
    const char *detail; /**< written after "released" when not NULL and not empty */
} device_api_router_bans_reply_t;

/** The GET body, or with @p reply (NULL for GET) the POST reply. Returns its length, or -1 when `cap` is too small. */
int device_api_router_bans_json(char *buf, size_t cap, const br_core_router_ban_snapshot_t *snapshot,
                                const device_api_router_bans_reply_t *reply);

/** The `detail` text of a release that did not happen; NULL for DONE and NOT_ASKED. */
const char *device_api_router_bans_release_detail(const br_core_router_ban_add_result_t *result);

#ifdef __cplusplus
}
#endif
