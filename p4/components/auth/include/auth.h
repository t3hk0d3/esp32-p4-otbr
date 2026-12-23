#pragma once

#include <stdbool.h>
#include "esp_err.h"

#ifdef __cplusplus
extern "C" {
#endif

/** What a request needs, and what a credential holds (never NONE for a token or a session). */
typedef enum {
    AUTH_SCOPE_NONE,   /**< public: no credential is looked at */
    AUTH_SCOPE_READ,   /**< GET /metrics and the read-only GET routes of /device/ */
    AUTH_SCOPE_THREAD, /**< the Thread REST API */
    AUTH_SCOPE_ZIGBEE, /**< the Ziggurat WebSocket /zigbee */
    AUTH_SCOPE_ADMIN,  /**< everything */
} auth_scope_t;

/**
 * The scope a request needs. `uri` is httpd_req_t's: as received, not decoded, with its query. `method` is
 * httpd_req_t's (http_parser.h). Never fails: what no rule names, NULL included, needs ADMIN.
 */
auth_scope_t auth_classify(const char *uri, int method);

/** Whether a credential of scope `have` may do what needs `need`. */
bool auth_scope_allows(auth_scope_t have, auth_scope_t need);

/** "none", "read", "thread", "zigbee" or "admin"; "unknown" for a value outside the enum. */
const char *auth_scope_name(auth_scope_t scope);

/** The scope a token can have, by name. ESP_ERR_INVALID_ARG, `out` untouched, for any other text ("none" too). */
esp_err_t auth_scope_parse(const char *name, auth_scope_t *out);

#ifdef __cplusplus
}
#endif
