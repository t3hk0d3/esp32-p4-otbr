// The login's routes. Passwords, tokens and session ids are wiped after use and never logged. The handlers run on the
// server's task, so bodies are on the heap; a password check keeps that task for about 100 ms.
#include "auth_handlers.h"

#include <inttypes.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "auth.h"
#include "auth_json.h"
#include "mbedtls/platform_util.h"

// A request body that nothing read is purged by the server before the next request. Above this the connection is closed
// instead, so that a client cannot keep the server's task reading.
#define PURGE_MAX 4096
#define SESSION_SIZE 33
#define TOKEN_SIZE 49
#define OK_BODY "{\"status\":\"ok\"}"

/* ---- replies ---- */

static esp_err_t send_reply(httpd_req_t *req, int status, const char *body)
{
    const bool close_conn = req->content_len > PURGE_MAX;

    httpd_resp_set_status(req, device_api_status_line(status));
    httpd_resp_set_type(req, "application/json");
    httpd_resp_set_hdr(req, "Cache-Control", "no-store");
    if (close_conn) {
        httpd_resp_set_hdr(req, "Connection", "close");
    }
    const esp_err_t err = httpd_resp_send(req, body, body ? HTTPD_RESP_USE_STRLEN : 0);

    return close_conn ? ESP_FAIL : err;
}

static esp_err_t send_error(httpd_req_t *req, int status, const char *code, const char *detail)
{
    char body[192];

    if (device_api_error_json(body, sizeof(body), code, detail) < 0) {
        device_api_error_json(body, sizeof(body), code, "");
    }
    return send_reply(req, status, body);
}

static esp_err_t send_no_memory(httpd_req_t *req)
{
    return send_error(req, 500, "no_memory", "out of memory");
}

// What a management call of auth.h returned; `retry_after_s` counts for a 429 only.
static esp_err_t send_failure(httpd_req_t *req, esp_err_t err, device_api_auth_call_t call, uint32_t retry_after_s)
{
    const device_api_error_t e = device_api_map_auth_error(err, call);
    char seconds[11];
    char detail[32];

    if (e.http_status != 429) {
        return send_error(req, e.http_status, e.code, e.detail);
    }
    snprintf(seconds, sizeof(seconds), "%" PRIu32, retry_after_s);
    snprintf(detail, sizeof(detail), "try again in %" PRIu32 " s", retry_after_s);
    httpd_resp_set_hdr(req, "Retry-After", seconds); // sent by send_error(), while `seconds` lives
    return send_error(req, e.http_status, e.code, detail);
}

// The 400 of a parser's `field`.
static esp_err_t send_invalid(httpd_req_t *req, const char *field)
{
    static const struct {
        const char *field;
        const char *reason;
    } reasons[] = {
        {"body", "a flat JSON object, no \\u0000"},
        {"enabled", "true or false, or left out to change the password"},
        {"password", "a string, a new one of 8 to 64 bytes; none to turn the login off"},
        {"current_password", "a string, to change the password only"},
        {"name", "1 to 32 bytes without control characters"},
        {"scope", "admin, thread, zigbee or read"},
    };
    char detail[96];
    const char *reason = "not valid";

    for (size_t i = 0; i < sizeof(reasons) / sizeof(reasons[0]); i++) {
        if (strcmp(field, reasons[i].field) == 0) {
            reason = reasons[i].reason;
        }
    }
    snprintf(detail, sizeof(detail), "%s: %s", field, reason);
    return send_error(req, 400, "invalid_request", detail);
}

// 200 with the cookie of a new session.
static esp_err_t send_logged_in(httpd_req_t *req, const char *session)
{
    char cookie[DEVICE_API_AUTH_COOKIE_MAX];

    device_api_auth_cookie(cookie, sizeof(cookie), session);
    httpd_resp_set_hdr(req, "Set-Cookie", cookie);
    const esp_err_t err = send_reply(req, 200, OK_BODY);

    mbedtls_platform_zeroize(cookie, sizeof(cookie));
    return err;
}

/* ---- request bodies ---- */

static void free_body(char *body, size_t len)
{
    mbedtls_platform_zeroize(body, len);
    free(body);
}

/*
 * The JSON body, NUL-terminated, for free_body() with req->content_len. NULL when the request has none to give: the
 * answer is then sent, and *result is what the handler returns. JSON only, so that another site's page needs a CORS
 * preflight, which the board refuses.
 */
static char *read_body(httpd_req_t *req, esp_err_t *result)
{
    char type[96] = "";
    const esp_err_t type_err = httpd_req_get_hdr_value_str(req, "Content-Type", type, sizeof(type));

    if ((type_err != ESP_OK && type_err != ESP_ERR_HTTPD_RESULT_TRUNC) || !device_api_auth_is_json(type)) {
        *result = send_error(req, 415, "unsupported_type", "the body must be application/json");
        return NULL;
    }
    const int length_status = device_api_length_check(req->content_len, DEVICE_API_AUTH_BODY_MAX);

    if (length_status != 0) {
        *result = send_error(req, length_status, length_status == 413 ? "payload_too_large" : "length_required",
                             "send a JSON body of at most 512 bytes");
        return NULL;
    }
    char *body = malloc(req->content_len + 1);

    if (!body) {
        *result = send_no_memory(req);
        return NULL;
    }
    for (size_t got = 0; got < req->content_len;) {
        const int n = httpd_req_recv(req, body + got, req->content_len - got);

        if (n <= 0) {
            free_body(body, got);
            httpd_resp_set_hdr(req, "Connection", "close");
            send_error(req, 400, "invalid_request", "the body could not be read");
            *result = ESP_FAIL; // what is left of it cannot be told from a next request
            return NULL;
        }
        got += (size_t)n;
    }
    body[req->content_len] = '\0';
    return body;
}

/* ---- /auth/ ---- */

esp_err_t device_api_auth_state_handler(httpd_req_t *req)
{
    auth_state_t *state = malloc(sizeof(*state));
    auth_scope_t scope;
    char body[96];

    if (!state) {
        return send_no_memory(req);
    }
    auth_get_state(state);
    const bool enabled = state->enabled;

    free(state);
    const bool authenticated = auth_request_scope(req, &scope);

    device_api_auth_state_json(body, sizeof(body), enabled, authenticated, scope);
    return send_reply(req, 200, body);
}

esp_err_t device_api_auth_login_handler(httpd_req_t *req)
{
    esp_err_t result;
    char *body = read_body(req, &result);

    if (!body) {
        return result;
    }
    device_api_auth_login_t login;
    const char *field = NULL;
    const esp_err_t parsed = device_api_auth_parse_login(body, req->content_len, &login, &field);

    free_body(body, req->content_len);
    if (parsed != ESP_OK) {
        return send_invalid(req, field);
    }
    uint8_t ip[16];
    char session[SESSION_SIZE];
    uint32_t retry_after_s = 0;

    auth_peer_ip(req, ip); // without an address: all zero, throttled as one more client
    const esp_err_t err = auth_login(login.password, ip, session, &retry_after_s);

    device_api_auth_free(login.doc);
    result = err == ESP_OK ? send_logged_in(req, session)
             : send_failure(req, err, DEVICE_API_AUTH_CALL_LOGIN, retry_after_s);
    mbedtls_platform_zeroize(session, sizeof(session));
    auth_close_ended(); // a ninth session pushes out the oldest
    return result;
}

// No body, so no Content-Type either. A session nobody knows is as logged out as one that was just removed.
esp_err_t device_api_auth_logout_handler(httpd_req_t *req)
{
    char session[SESSION_SIZE];
    esp_err_t err = auth_request_session(req, session);
    esp_err_t result;

    if (err == ESP_OK) {
        err = auth_logout(session);
    }
    mbedtls_platform_zeroize(session, sizeof(session));
    if (err == ESP_OK || err == ESP_ERR_NOT_FOUND) {
        httpd_resp_set_hdr(req, "Set-Cookie", DEVICE_API_AUTH_COOKIE_CLEAR);
        result = send_reply(req, 204, NULL);
    } else {
        // It would be valid again after a restart, so the browser keeps its cookie and can try again.
        result = send_failure(req, err, DEVICE_API_AUTH_CALL_LOGOUT, 0);
    }
    auth_close_ended();
    return result;
}

/* ---- /device/auth ---- */

esp_err_t device_api_auth_get_handler(httpd_req_t *req)
{
    auth_state_t *state = malloc(sizeof(*state));
    char *body = malloc(DEVICE_API_AUTH_JSON_MAX);
    esp_err_t result;

    if (!state || !body) {
        result = send_no_memory(req);
    } else {
        auth_get_state(state);
        result = device_api_auth_json(body, DEVICE_API_AUTH_JSON_MAX, state) < 0
                 ? send_error(req, 500, "internal", "the reply does not fit its buffer") : send_reply(req, 200, body);
    }
    free(state);
    free(body);
    return result;
}

esp_err_t device_api_auth_put_handler(httpd_req_t *req)
{
    esp_err_t result;
    char *body = read_body(req, &result);

    if (!body) {
        return result;
    }
    device_api_auth_put_t put;
    const char *field = NULL;
    const esp_err_t parsed = device_api_auth_parse_put(body, req->content_len, &put, &field);

    free_body(body, req->content_len);
    if (parsed != ESP_OK) {
        return send_invalid(req, field);
    }
    char session[SESSION_SIZE] = "";
    uint32_t retry_after_s = 0;
    uint8_t ip[16];
    device_api_auth_call_t call;
    esp_err_t err;

    switch (put.op) {
    case DEVICE_API_AUTH_ENABLE:
        call = DEVICE_API_AUTH_CALL_ENABLE;
        err = auth_enable(put.password, session);
        break;
    case DEVICE_API_AUTH_DISABLE:
        call = DEVICE_API_AUTH_CALL_DISABLE;
        err = auth_disable();
        break;
    default:
        call = DEVICE_API_AUTH_CALL_CHANGE;
        auth_peer_ip(req, ip);
        err = auth_set_password(put.current, put.password, ip, &retry_after_s);
        break;
    }
    device_api_auth_free(put.doc);
    if (err != ESP_OK) {
        result = send_failure(req, err, call, retry_after_s);
    } else if (put.op == DEVICE_API_AUTH_ENABLE) {
        result = send_logged_in(req, session); // so that the browser that turned it on is not locked out
    } else {
        result = send_reply(req, 200, OK_BODY);
    }
    mbedtls_platform_zeroize(session, sizeof(session));
    auth_close_ended(); // on an error too: a refused password change can end every session
    return result;
}

esp_err_t device_api_auth_token_post_handler(httpd_req_t *req)
{
    esp_err_t result;
    char *body = read_body(req, &result);

    if (!body) {
        return result;
    }
    device_api_auth_token_req_t token;
    const char *field = NULL;
    const esp_err_t parsed = device_api_auth_parse_token(body, req->content_len, &token, &field);

    free_body(body, req->content_len);
    if (parsed != ESP_OK) {
        return send_invalid(req, field);
    }
    auth_token_info_t info;
    char text[TOKEN_SIZE];
    char reply[DEVICE_API_AUTH_TOKEN_JSON_MAX];
    const esp_err_t err = auth_token_create(token.name, token.scope, &info, text);

    if (err != ESP_OK) {
        result = send_failure(req, err, DEVICE_API_AUTH_CALL_TOKEN_CREATE, 0);
    } else if (device_api_auth_token_json(reply, sizeof(reply), &info, text) < 0) {
        result = send_error(req, 500, "internal", "the reply does not fit its buffer");
    } else {
        result = send_reply(req, 201, reply); // the only time the text is given out
    }
    mbedtls_platform_zeroize(text, sizeof(text));
    mbedtls_platform_zeroize(reply, sizeof(reply));
    auth_close_ended();
    return result;
}

esp_err_t device_api_auth_token_delete_handler(httpd_req_t *req)
{
    char id[9];
    esp_err_t err = device_api_auth_token_path(req->uri, id);

    if (err == ESP_OK) {
        err = auth_token_delete(id);
    }
    const esp_err_t result = err == ESP_OK ? send_reply(req, 204, NULL)
                             : send_failure(req, err, DEVICE_API_AUTH_CALL_TOKEN_DELETE, 0);

    auth_close_ended(); // after the reply: the token can be the caller's own
    return result;
}
