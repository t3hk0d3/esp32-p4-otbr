// The /auth/ and /device/auth bodies (spec docs/superpowers/specs/2026-12-03-auth-design.md, API). Pure.
#include <inttypes.h>
#include <stdio.h>
#include <string.h>
#include <strings.h>

#include "cJSON.h"
#include "mbedtls/platform_util.h"
#include "auth_json.h"

#define KEY_ENABLED "enabled"
#define KEY_PASSWORD "password"
#define KEY_CURRENT "current_password"
#define KEY_NAME "name"
#define KEY_SCOPE "scope"
#define FIELD_BODY "body"
#define DEPTH_MAX 4 // the bodies are flat; this leaves room for keys nobody reads
#define JSON_TYPE "application/json"

/* ---- requests ---- */

// Whether the text may be given to cJSON. Not with the escape \u0000: cJSON decodes it into a zero byte, which ends the
// C string early. A backslash only occurs inside a JSON string, where it always starts an escape. And not nested deeper
// than DEPTH_MAX: cJSON, and wipe_strings() below, recurse once per level, up to 1000 of them, which is more than the
// server task's stack holds, and POST /auth/login is open to anybody.
static bool safe_to_parse(const char *body)
{
    bool in_string = false;
    int depth = 0;

    for (const char *p = body; *p; p++) {
        if (*p == '\\') {
            if (strncmp(p + 1, "u0000", 5) == 0) {
                return false;
            }
            if (p[1]) {
                p++;
            }
        } else if (*p == '"') {
            in_string = !in_string;
        } else if (!in_string && (*p == '[' || *p == '{')) {
            if (++depth > DEPTH_MAX) {
                return false;
            }
        } else if (!in_string && (*p == ']' || *p == '}')) {
            depth--;
        }
    }
    return true;
}

static void wipe_strings(cJSON *item)
{
    for (; item; item = item->next) {
        if (item->valuestring) {
            mbedtls_platform_zeroize(item->valuestring, strlen(item->valuestring));
        }
        wipe_strings(item->child); // no deeper than DEPTH_MAX
    }
}

void device_api_auth_free(cJSON *doc)
{
    wipe_strings(doc);
    cJSON_Delete(doc);
}

// Whether only JSON's white space follows. cJSON can check this itself, but then frees its copy of the body unwiped.
static bool nothing_follows(const char *end)
{
    return end[strspn(end, " \t\r\n")] == '\0';
}

// The body as an object, or NULL with *field set.
static cJSON *parse_object(const char *body, size_t len, const char **field)
{
    const char *end = NULL;
    cJSON *doc = NULL;

    *field = NULL;
    if (body && !memchr(body, '\0', len) && safe_to_parse(body)) {
        doc = cJSON_ParseWithOpts(body, &end, false);
    }
    if (!cJSON_IsObject(doc) || !nothing_follows(end)) {
        device_api_auth_free(doc);
        *field = FIELD_BODY;
        return NULL;
    }
    return doc;
}

// The string under `key`, NULL when it is missing or something else.
static const char *string_of(const cJSON *doc, const char *key)
{
    return cJSON_GetStringValue(cJSON_GetObjectItemCaseSensitive(doc, key));
}

// The bad key of a PUT body, or NULL with `out` filled.
static const char *put_fields(const cJSON *doc, device_api_auth_put_t *out)
{
    const cJSON *enabled = cJSON_GetObjectItemCaseSensitive(doc, KEY_ENABLED);
    const bool has_password = cJSON_GetObjectItemCaseSensitive(doc, KEY_PASSWORD) != NULL;
    const bool has_current = cJSON_GetObjectItemCaseSensitive(doc, KEY_CURRENT) != NULL;

    if (enabled) {
        if (!cJSON_IsBool(enabled)) {
            return KEY_ENABLED;
        }
        out->op = cJSON_IsTrue(enabled) ? DEVICE_API_AUTH_ENABLE : DEVICE_API_AUTH_DISABLE;
        if (out->op == DEVICE_API_AUTH_DISABLE && has_password) {
            return KEY_PASSWORD;
        }
        if (has_current) {
            return KEY_CURRENT;
        }
        if (out->op == DEVICE_API_AUTH_DISABLE) {
            return NULL;
        }
    } else {
        if (!has_password && !has_current) {
            return KEY_ENABLED;
        }
        out->op = DEVICE_API_AUTH_CHANGE;
    }
    out->password = string_of(doc, KEY_PASSWORD);
    // auth checks a new password too, but only here can the answer name the field.
    if (!auth_password_valid(out->password)) {
        return KEY_PASSWORD;
    }
    if (out->op == DEVICE_API_AUTH_CHANGE && !(out->current = string_of(doc, KEY_CURRENT))) {
        return KEY_CURRENT;
    }
    return NULL;
}

esp_err_t device_api_auth_parse_put(const char *body, size_t len, device_api_auth_put_t *out, const char **field)
{
    memset(out, 0, sizeof(*out));
    cJSON *doc = parse_object(body, len, field);

    if (doc) {
        *field = put_fields(doc, out);
    }
    if (*field) {
        device_api_auth_free(doc);
        memset(out, 0, sizeof(*out));
        return ESP_ERR_INVALID_ARG;
    }
    out->doc = doc;
    return ESP_OK;
}

esp_err_t device_api_auth_parse_login(const char *body, size_t len, device_api_auth_login_t *out, const char **field)
{
    memset(out, 0, sizeof(*out));
    cJSON *doc = parse_object(body, len, field);

    if (doc && !(out->password = string_of(doc, KEY_PASSWORD))) {
        *field = KEY_PASSWORD;
    }
    if (*field) {
        device_api_auth_free(doc);
        return ESP_ERR_INVALID_ARG;
    }
    out->doc = doc;
    return ESP_OK;
}

esp_err_t device_api_auth_parse_token(const char *body, size_t len, device_api_auth_token_req_t *out,
                                      const char **field)
{
    memset(out, 0, sizeof(*out));
    cJSON *doc = parse_object(body, len, field);

    if (doc) {
        const char *name = string_of(doc, KEY_NAME);
        const char *scope = string_of(doc, KEY_SCOPE);

        if (!auth_token_name_valid(name)) {
            *field = KEY_NAME;
        } else if (!scope || auth_scope_parse(scope, &out->scope) != ESP_OK) {
            *field = KEY_SCOPE;
        } else {
            strlcpy(out->name, name, sizeof(out->name));
        }
    }
    device_api_auth_free(doc);
    return *field ? ESP_ERR_INVALID_ARG : ESP_OK;
}

/* ---- answers ---- */

static int written(const json_out_t *w)
{
    return w->overflow ? -1 : (int)w->len;
}

// A time of auth.h: -1 is not known.
static void out_time(json_out_t *w, int64_t seconds)
{
    if (seconds < 0) {
        json_out_raw(w, "null");
    } else {
        json_out_u64(w, (uint64_t)seconds);
    }
}

// {"id","name","scope","created" — what both bodies with a token start with; the object stays open.
static void out_token(json_out_t *w, const auth_token_info_t *t)
{
    json_out_raw(w, "{\"id\":");
    json_out_str(w, t->id);
    json_out_raw(w, ",\"name\":");
    json_out_str(w, t->name);
    json_out_raw(w, ",\"scope\":");
    json_out_str(w, auth_scope_name(t->scope));
    json_out_raw(w, ",\"created\":");
    out_time(w, t->created_s);
}

int device_api_auth_json(char *buf, size_t cap, const auth_state_t *state)
{
    json_out_t w;

    json_out_init(&w, buf, cap);
    json_out_raw(&w, "{\"enabled\":");
    json_out_bool(&w, state->enabled);
    json_out_raw(&w, ",\"clock_set\":");
    json_out_bool(&w, state->clock_set);
    json_out_raw(&w, ",\"tokens\":[");
    for (size_t i = 0; i < state->token_count && i < AUTH_TOKENS_MAX; i++) {
        const auth_token_info_t *t = &state->tokens[i];

        json_out_raw(&w, i ? "," : "");
        out_token(&w, t);
        json_out_raw(&w, ",\"last_used\":");
        out_time(&w, t->last_used_s);
        json_out_raw(&w, ",\"connected\":");
        json_out_bool(&w, t->connected);
        json_out_raw(&w, "}");
    }
    json_out_raw(&w, "],\"sessions\":");
    json_out_uint(&w, (uint32_t)state->sessions);
    json_out_raw(&w, "}");
    return written(&w);
}

int device_api_auth_state_json(char *buf, size_t cap, bool enabled, auth_problem_t problem, bool authenticated,
                               auth_scope_t scope)
{
    static const char *const problems[] = {
        [AUTH_PROBLEM_NONE] = NULL, [AUTH_PROBLEM_STORAGE] = "storage", [AUTH_PROBLEM_PASSWORD] = "password"
    };
    json_out_t w;

    json_out_init(&w, buf, cap);
    json_out_raw(&w, "{\"enabled\":");
    json_out_bool(&w, enabled);
    json_out_raw(&w, ",\"authenticated\":");
    json_out_bool(&w, authenticated);
    json_out_raw(&w, ",\"scope\":");
    json_out_str(&w, authenticated ? auth_scope_name(scope) : NULL);
    json_out_raw(&w, ",\"problem\":");
    json_out_str(&w, problems[problem]);
    json_out_raw(&w, "}");
    return written(&w);
}

int device_api_auth_token_json(char *buf, size_t cap, const auth_token_info_t *info, const char *text)
{
    json_out_t w;

    json_out_init(&w, buf, cap);
    out_token(&w, info);
    json_out_raw(&w, ",\"token\":");
    json_out_str(&w, text);
    json_out_raw(&w, "}");
    return written(&w);
}

/* ---- headers and paths ---- */

bool device_api_auth_is_json(const char *content_type)
{
    if (!content_type || strncasecmp(content_type, JSON_TYPE, strlen(JSON_TYPE)) != 0) {
        return false;
    }
    const char *rest = content_type + strlen(JSON_TYPE);

    rest += strspn(rest, " \t");
    return *rest == '\0' || *rest == ';';
}

void device_api_auth_cookie(char *buf, size_t cap, const char *session)
{
    // Never Secure: the board serves plain HTTP.
    snprintf(buf, cap, "otbr_session=%s; HttpOnly; SameSite=Strict; Path=/", session);
}

esp_err_t device_api_auth_token_path(const char *uri, char id[AUTH_TOKEN_ID_LEN + 1])
{
    const size_t prefix = strlen(DEVICE_API_AUTH_TOKENS_PREFIX);

    if (strncmp(uri, DEVICE_API_AUTH_TOKENS_PREFIX, prefix) != 0) {
        return ESP_ERR_NOT_FOUND;
    }
    const size_t len = strcspn(uri + prefix, "?#");

    if (len == 0 || len > AUTH_TOKEN_ID_LEN) {
        return ESP_ERR_NOT_FOUND;
    }
    memcpy(id, uri + prefix, len);
    id[len] = '\0';
    return ESP_OK;
}

/* ---- errors ---- */

device_api_error_t device_api_map_auth_error(esp_err_t err, device_api_auth_call_t call)
{
    switch (err) {
    case ESP_ERR_INVALID_RESPONSE: // a wrong password
        if (call == DEVICE_API_AUTH_CALL_CHANGE) {
            // Not 401: the caller's own credential is good, and the web UI locks itself on a 401.
            return (device_api_error_t) {
                403, "wrong_password", "the current password is wrong"
            };
        }
        return (device_api_error_t) {
            401, "unauthorized", "wrong password"
        };
    case ESP_ERR_TIMEOUT: // throttled; the caller knows for how long
        return (device_api_error_t) {
            429, "too_many_attempts", "try again later"
        };
    case ESP_ERR_INVALID_STATE:
        if (call == DEVICE_API_AUTH_CALL_ENABLE) {
            return (device_api_error_t) {
                409, "already_on", "the login is on already"
            };
        }
        return (device_api_error_t) {
            409, "auth_off", "the login is off"
        };
    case ESP_ERR_INVALID_SIZE:
        return (device_api_error_t) {
            400, "invalid_request", "password: 8 to 64 bytes, not starting with otbr_"
        };
    case ESP_ERR_INVALID_ARG:
        return (device_api_error_t) {
            400, "invalid_request", "name or scope"
        };
    case ESP_ERR_NOT_FOUND:
        return (device_api_error_t) {
            404, "not_found", "there is no such token"
        };
    case ESP_ERR_NO_MEM:
        if (call == DEVICE_API_AUTH_CALL_TOKEN_CREATE) {
            return (device_api_error_t) {
                409, "too_many_tokens", "there are 8 tokens already; delete one first"
            };
        }
        return (device_api_error_t) {
            500, "no_memory", "out of memory"
        };
    case ESP_ERR_NOT_FINISHED:
        if (call == DEVICE_API_AUTH_CALL_TOKEN_CREATE) {
            return (device_api_error_t) {
                500, "internal", "the board has no random numbers for a token; restart it"
            };
        }
        if (call == DEVICE_API_AUTH_CALL_TOKEN_DELETE) {
            return (device_api_error_t) {
                500, "storage_failed", "the token is deleted, but a restart loses the other tokens: the storage is full"
            };
        }
        // The board could not compute, which says nothing about the password.
        return (device_api_error_t) {
            500, "internal", "the password could not be processed; try again, or restart the board"
        };
    default:
        // What ends a credential has taken effect all the same (auth.h).
        if (call == DEVICE_API_AUTH_CALL_LOGOUT) {
            return (device_api_error_t) {
                500, "storage_failed", "logged out, but not stored: the login is valid again after a restart"
            };
        }
        if (call == DEVICE_API_AUTH_CALL_TOKEN_DELETE) {
            return (device_api_error_t) {
                500, "storage_failed", "deleted, but not stored: the token is valid again after a restart"
            };
        }
        return (device_api_error_t) {
            500, "storage_failed", "the change could not be stored"
        };
    }
}
