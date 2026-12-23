#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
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

/* ---- state and management ---- */

/*
 * Any task may call these. What NVS refuses is returned as its error and leaves the state as it was. A session id is
 * 32 characters and the NUL; an IP address is 16 bytes, IPv4 as IPv4-mapped IPv6. A password must not be NULL.
 */

#define AUTH_TOKENS_MAX 8
#define AUTH_TOKEN_NAME_MAX 32

typedef struct {
    char id[9];
    char name[AUTH_TOKEN_NAME_MAX + 1];
    auth_scope_t scope;
    int64_t created_s;   /**< Unix time, -1: not known, the clock was not set */
    int64_t last_used_s; /**< Unix time, -1: not since boot, or the clock is not set */
    bool connected;      /**< it holds an open WebSocket or capture */
} auth_token_info_t;

typedef struct {
    bool enabled;
    size_t token_count;
    auth_token_info_t tokens[AUTH_TOKENS_MAX];
    size_t sessions;
} auth_state_t;

void auth_get_state(auth_state_t *out);

/**
 * Turns the login on and logs the caller in. Connections opened without a credential that is valid now are ended.
 * ESP_ERR_INVALID_STATE when it is on already, ESP_ERR_INVALID_SIZE for a password that is not 8 to 64 bytes. On an
 * error `session` is empty.
 */
esp_err_t auth_enable(const char *password, char session[33]);

/** Turns the login off: forgets the password and the sessions, keeps the tokens and every connection. */
esp_err_t auth_disable(void);

/**
 * A new session. ESP_ERR_INVALID_RESPONSE for a wrong password, ESP_ERR_TIMEOUT when no password may be checked for
 * `retry_after_s` seconds (else 0), ESP_ERR_INVALID_STATE while the login is off. On an error `session` is empty.
 */
esp_err_t auth_login(const char *password, const uint8_t ip[16], char session[33], uint32_t *retry_after_s);

/** Ends one session and its connections. ESP_ERR_NOT_FOUND when there is none. */
esp_err_t auth_logout(const char *session);

/**
 * Changes the password, and ends every session (the caller's too) and every connection but the tokens'. Errors as
 * auth_login() for `current`; ESP_ERR_INVALID_SIZE, with nothing checked, for a `next` that is not 8 to 64 bytes.
 * When NVS refuses the password and then the sessions too, the old password stays but every session ends.
 */
esp_err_t auth_set_password(const char *current, const char *next, const uint8_t ip[16], uint32_t *retry_after_s);

/**
 * A new token, with the login on or off. `text` is the secret, given only here; the caller wipes it.
 * ESP_ERR_INVALID_ARG for a scope of NONE or a name that is not 1 to 32 bytes without control characters,
 * ESP_ERR_NO_MEM when there are AUTH_TOKENS_MAX already. On an error `text` is empty.
 */
esp_err_t auth_token_create(const char *name, auth_scope_t scope, auth_token_info_t *info, char text[49]);

/** Deletes a token and ends its connections. ESP_ERR_NOT_FOUND when there is none with this id. */
esp_err_t auth_token_delete(const char *id);

/* ---- connections ---- */

/** What a request opens. Only the long-lived kinds are remembered with their credential. */
typedef enum { AUTH_CONN_REQUEST, AUTH_CONN_WEBSOCKET, AUTH_CONN_CAPTURE } auth_conn_t;

/** Whether the WebSocket or capture on this socket may go on. False for a socket with neither. */
bool auth_conn_alive(int fd);

/** The socket was closed: forgets what it was. */
void auth_conn_closed(int fd);

#ifdef __cplusplus
}
#endif
