#pragma once

// The /auth/ and /device/auth bodies, headers and errors (auth_json.c). Pure: host-tested in test_host/.

#include <stdbool.h>
#include <stddef.h>
#include "auth.h"
#include "device_api_priv.h"
#include "esp_err.h"

#ifdef __cplusplus
extern "C" {
#endif

struct cJSON;

/** The route of DELETE; the token's id follows it. */
#define DEVICE_API_AUTH_TOKENS_PREFIX "/device/auth/tokens/"

#define DEVICE_API_AUTH_BODY_MAX 512       /**< the largest request body */
#define DEVICE_API_AUTH_JSON_MAX 3072      /**< GET /device/auth with 8 tokens */
#define DEVICE_API_AUTH_TOKEN_JSON_MAX 320 /**< the answer of a token's creation */
#define DEVICE_API_AUTH_COOKIE_MAX 96

/** The Set-Cookie value that removes the session's cookie. */
#define DEVICE_API_AUTH_COOKIE_CLEAR "otbr_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0"

/*
 * The parsers take the body and its length, with a NUL after it. A body is an object; unknown keys are ignored.
 * ESP_ERR_INVALID_ARG with *field = the bad key, or "body" for what is not a JSON object, is nested deeper than 4, or
 * holds a zero byte, raw or escaped (the string would end there, and a shorter password would be taken).
 *
 * Passwords are not copied: they point into `doc`, which the caller gives to device_api_auth_free(). On an error `doc`
 * is NULL and there is nothing to free.
 */

typedef enum { DEVICE_API_AUTH_ENABLE, DEVICE_API_AUTH_DISABLE, DEVICE_API_AUTH_CHANGE } device_api_auth_op_t;

typedef struct {
    device_api_auth_op_t op;
    const char *password; /**< the one to set, 8 to 64 bytes; NULL to disable */
    const char *current;  /**< the one to check, of any length; NULL but to change */
    struct cJSON *doc;
} device_api_auth_put_t;

/** PUT /device/auth: {"enabled":true,"password"}, {"enabled":false} or {"password","current_password"}. */
esp_err_t device_api_auth_parse_put(const char *body, size_t len, device_api_auth_put_t *out, const char **field);

typedef struct {
    const char *password; /**< of any length: a wrong one is for the check to say */
    struct cJSON *doc;
} device_api_auth_login_t;

/** POST /auth/login: {"password"}. */
esp_err_t device_api_auth_parse_login(const char *body, size_t len, device_api_auth_login_t *out, const char **field);

/** Overwrites every string of a parsed body and frees it. NULL does nothing. */
void device_api_auth_free(struct cJSON *doc);

typedef struct {
    char name[AUTH_TOKEN_NAME_MAX + 1];
    auth_scope_t scope;
} device_api_auth_token_req_t;

/** POST /device/auth/tokens: {"name","scope"}. */
esp_err_t device_api_auth_parse_token(const char *body, size_t len, device_api_auth_token_req_t *out,
                                      const char **field);

/* The writers return the length, or -1 when `cap` is too small. */

/** GET /device/auth. */
int device_api_auth_json(char *buf, size_t cap, const auth_state_t *state);

/** GET /auth/state; the scope is null without a valid credential. */
int device_api_auth_state_json(char *buf, size_t cap, bool enabled, auth_problem_t problem, bool authenticated,
                               auth_scope_t scope);

/** A new token, the only body that holds its secret. */
int device_api_auth_token_json(char *buf, size_t cap, const auth_token_info_t *info, const char *text);

/** Whether a Content-Type (NULL: none) is application/json, with or without parameters. */
bool device_api_auth_is_json(const char *content_type);

/** The Set-Cookie value of a session. */
void device_api_auth_cookie(char *buf, size_t cap, const char *session);

/** The id after DEVICE_API_AUTH_TOKENS_PREFIX, a query ignored. ESP_ERR_NOT_FOUND when no token can have it. */
esp_err_t device_api_auth_token_path(const char *uri, char id[AUTH_TOKEN_ID_LEN + 1]);

typedef enum {
    DEVICE_API_AUTH_CALL_LOGIN,
    DEVICE_API_AUTH_CALL_LOGOUT,
    DEVICE_API_AUTH_CALL_ENABLE,
    DEVICE_API_AUTH_CALL_DISABLE,
    DEVICE_API_AUTH_CALL_CHANGE,
    DEVICE_API_AUTH_CALL_TOKEN_CREATE,
    DEVICE_API_AUTH_CALL_TOKEN_DELETE,
} device_api_auth_call_t;

/** The answer to a management call of auth.h that did not return ESP_OK. */
device_api_error_t device_api_map_auth_error(esp_err_t err, device_api_auth_call_t call);

#ifdef __cplusplus
}
#endif
