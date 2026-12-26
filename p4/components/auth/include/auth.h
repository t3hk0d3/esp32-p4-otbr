#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include "esp_err.h"
#include "sdkconfig.h"
#if !CONFIG_IDF_TARGET_LINUX
#include "esp_http_server.h"
#endif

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
 * Any task whose stack is in internal RAM may call these. What NVS refuses is returned as its error and leaves the state
 * as it was, but a logout, the deletion of a token and auth_reset() hold until a restart, and a login that cannot be
 * stored may leave the other sessions valid only until then. A session id is text;
 * an IP address is 16 bytes, IPv4 as IPv4-mapped IPv6. A password must not be NULL.
 */

#define AUTH_PASSWORD_MIN 8 /**< bytes, not characters */
#define AUTH_PASSWORD_MAX 64
#define AUTH_TOKEN_PREFIX "otbr_" /**< what every token starts with, and no password */
#define AUTH_TOKENS_MAX 8
#define AUTH_TOKEN_NAME_MAX 32 /**< bytes */
/* The length of these texts, without the NUL: a buffer has one more. */
#define AUTH_SESSION_ID_LEN 32
#define AUTH_TOKEN_LEN 48 /**< the prefix and 43 characters */
#define AUTH_TOKEN_ID_LEN 8

typedef struct {
    char id[AUTH_TOKEN_ID_LEN + 1];
    char name[AUTH_TOKEN_NAME_MAX + 1];
    auth_scope_t scope;
    int64_t created_s;   /**< Unix time, -1: not known, the clock was not set */
    int64_t last_used_s; /**< Unix time, -1: not since boot, or not known: auth_state_t.clock_set is false */
    bool connected;      /**< it holds an open WebSocket or capture */
} auth_token_info_t;

/** Why no password is right although the login is on. auth_reset() helps. */
typedef enum {
    AUTH_PROBLEM_NONE,
    AUTH_PROBLEM_STORAGE,  /**< NVS did not start, so nobody knows whether there is a password: the board stays locked */
    AUTH_PROBLEM_PASSWORD, /**< the stored password is damaged; tokens and sessions work, and an ADMIN one can turn the login off */
} auth_problem_t;

typedef struct {
    bool enabled;
    auth_problem_t problem; /**< NONE while the login is off */
    bool clock_set;         /**< false: no token's last use is known yet */
    size_t token_count;
    auth_token_info_t tokens[AUTH_TOKENS_MAX];
    size_t sessions;
} auth_state_t;

void auth_get_state(auth_state_t *out);

/** Whether this can be the admin password: 8 to 64 bytes, and not the start of an API token. NULL cannot. */
bool auth_password_valid(const char *password);

/**
 * Turns the login on and logs the caller in. Connections opened without a credential that is valid now are ended.
 * ESP_ERR_INVALID_STATE when it is on already, ESP_ERR_INVALID_SIZE for a password auth_password_valid() refuses,
 * ESP_ERR_NOT_FINISHED when its key could not be derived or there are no random bytes. On an error `session` is empty.
 */
esp_err_t auth_enable(const char *password, char session[AUTH_SESSION_ID_LEN + 1]);

/** Turns the login off: forgets the password and the sessions, keeps the tokens and every connection. */
esp_err_t auth_disable(void);

/**
 * As auth_disable(), for somebody at the board itself: the login is off afterwards whatever NVS says. After an error of
 * NVS it is on again, with its problem or its password, after a restart.
 */
esp_err_t auth_reset(void);

/**
 * A new session. ESP_ERR_INVALID_RESPONSE for a wrong password, ESP_ERR_TIMEOUT when no password may be checked for
 * `retry_after_s` seconds (else 0), ESP_ERR_INVALID_STATE while the login is off, ESP_ERR_NOT_FINISHED when the
 * password could not be checked or there are no random bytes (errors of the board's, not counted as a wrong one). A
 * password that no board can have is wrong without being counted. On an error `session` is empty.
 */
esp_err_t auth_login(const char *password, const uint8_t ip[16], char session[AUTH_SESSION_ID_LEN + 1],
                     uint32_t *retry_after_s);

/**
 * Ends one session and its connections. ESP_ERR_NOT_FOUND when there is none. After an error of NVS it has ended too,
 * but is valid again after a restart. ESP_OK also when it ended for good but a restart loses the other sessions.
 */
esp_err_t auth_logout(const char *session);

/**
 * Changes the password, and ends every session (the caller's too) and every connection but the tokens'. Errors as
 * auth_login() for `current`; ESP_ERR_INVALID_SIZE, with nothing checked, for a `next` auth_password_valid() refuses;
 * ESP_ERR_NOT_FINISHED also when the key of `next` could not be derived.
 * When NVS refuses the password and then the sessions too, the old password stays but every session ends.
 */
esp_err_t auth_set_password(const char *current, const char *next, const uint8_t ip[16], uint32_t *retry_after_s);

/**
 * A new token, with the login on or off. `text` is the secret, given only here; the caller wipes it.
 * ESP_ERR_INVALID_ARG for a scope of NONE or a name auth_token_name_valid() refuses, ESP_ERR_NO_MEM when there are
 * AUTH_TOKENS_MAX already, ESP_ERR_NOT_FINISHED without random bytes. On an error `text` is empty.
 */
esp_err_t auth_token_create(const char *name, auth_scope_t scope, auth_token_info_t *info,
                            char text[AUTH_TOKEN_LEN + 1]);

/**
 * Whether a new token may have this name: 1 to AUTH_TOKEN_NAME_MAX bytes of UTF-8 without control characters (C0, DEL
 * and C1). NULL may not.
 */
bool auth_token_name_valid(const char *name);

/** The name for a terminal: every byte that auth_token_name_valid() would refuse is '?'. A stored one can be older. */
void auth_token_name_printable(const char *name, char out[AUTH_TOKEN_NAME_MAX + 1]);

/**
 * Deletes a token and ends its connections. ESP_ERR_NOT_FOUND when there is none with this id. After an error of NVS it
 * is deleted too, but valid again after a restart. ESP_ERR_NOT_FINISHED: it is deleted for good, but NVS did not take
 * the other tokens again, so a restart loses them.
 */
esp_err_t auth_token_delete(const char *id);

/* ---- connections ---- */

/** What a request opens. Only the long-lived kinds are remembered with their credential. */
typedef enum { AUTH_CONN_REQUEST, AUTH_CONN_WEBSOCKET, AUTH_CONN_CAPTURE } auth_conn_t;

/** Whether the WebSocket or capture on this socket may go on. False for a socket with neither. */
bool auth_conn_alive(int fd);

/**
 * Forgets what the socket was. The web server calls it for every socket it closes, before the number is free again; a
 * capture that ends on a socket that stays open calls it itself.
 */
void auth_conn_closed(int fd);

/* ---- the web server (not in host tests) ---- */

#if !CONFIG_IDF_TARGET_LINUX

/**
 * Takes the seed for tokens, session ids and salts from the hardware's noise source, the SAR ADC. Call it first in
 * app_main: nothing else may use the ADC or the temperature sensor, which shares its hardware, while it runs. Without a
 * seed no token, login or password can be made; those that exist go on working.
 */
esp_err_t auth_seed_random(void);

/**
 * Loads the login's state from NVS. Call once, after NVS was started and before the web server is. When NVS did not
 * start, the login is on with AUTH_PROBLEM_STORAGE. Without this call auth_gate() refuses all but the public routes.
 */
void auth_init(void);

/** The server whose WebSockets are closed when their credential ends. Call when it has started. */
void auth_bind_server(httpd_handle_t server);

/**
 * Whether the request may go on: ESP_OK, or ESP_FAIL with the answer sent and `Connection: close`; the handler then
 * returns ESP_FAIL, so that the server closes the connection. Call it first in every handler, after the role check, on
 * the server's task: for a WebSocket before the handshake, with AUTH_CONN_WEBSOCKET. Can take as long as a password
 * check, and before a refusal up to 500 ms more to read an unread body of at most 4 KB. It also sets the reply's
 * `Cache-Control: no-store`, for all but the UI's files: a handler sets no Cache-Control of its own.
 */
esp_err_t auth_gate(httpd_req_t *req, auth_conn_t conn);

/**
 * Closes the WebSockets whose credential ended. Any task may call it, after each of the management calls above that
 * ends connections: on the server's task they are queued for closing on return, from any other a moment later. Never
 * waits for the network. A capture ends itself, see auth_conn_alive().
 */
void auth_close_ended(void);

/** The client's address, IPv4 as IPv4-mapped IPv6; all zero on an error. */
esp_err_t auth_peer_ip(httpd_req_t *req, uint8_t ip[16]);

/**
 * Whether the request carries a valid token or session, and its scope (NONE when not). Never checks a password: false
 * for one, even when it is right.
 */
bool auth_request_scope(httpd_req_t *req, auth_scope_t *scope);

/** The id of the live session in the request's cookies. ESP_ERR_NOT_FOUND, and an empty `id`, without one. */
esp_err_t auth_request_session(httpd_req_t *req, char id[AUTH_SESSION_ID_LEN + 1]);

/**
 * Reads `len` bytes of the request's body into `buf`, or drops them when `buf` is NULL, with one deadline for all of
 * them however slowly they arrive: false when it passed or the connection failed. For the server's task, which nothing
 * else may hold. It leaves the socket's receive timeout changed.
 */
bool auth_recv_body(httpd_req_t *req, char *buf, size_t len, uint32_t timeout_ms);

/**
 * For a reply to a request whose body nothing has read: reads and drops a body of at most 4 KB, within 500 ms, so that
 * closing the connection does not reset it and lose the reply. The handler then returns ESP_FAIL, so that the server
 * closes the connection instead of reading the rest itself.
 */
void auth_discard_body(httpd_req_t *req);

/**
 * ESP_OK for a request from the board's own pages or without an Origin header, ESP_ERR_NOT_ALLOWED for another site's.
 * For a public route that changes state: auth_gate() checks the rest.
 */
esp_err_t auth_check_origin(httpd_req_t *req);

/** Registers the console command `auth`: `auth show`, `auth reset`. */
esp_err_t auth_console_register(void);

#endif

#ifdef __cplusplus
}
#endif
